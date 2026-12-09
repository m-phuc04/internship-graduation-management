import crypto from "crypto";
import mongoose from "mongoose";
import User from "../models/User.js";
import Student from "../models/Student.js";
import StudentImportJob from "../models/StudentImportJob.js";
import AppError from "../utils/AppError.js";
import { generateSecurePassword } from "../utils/passwordGenerator.js";
import { hashPasswordsInParallel } from "../workers/bcryptWorker.js";
import emailService from "./emailService.js";
import emailSettingService from "./emailSettingService.js";
import { logActivity } from "./logService.js";

const ACTIVE_JOB_STATUSES = ["QUEUED", "CREATING_ACCOUNTS", "SENDING_EMAILS"];
const ACCOUNT_BATCH_SIZE = 20;
const EMAIL_CONCURRENCY = Math.max(1, Math.min(5, Number.parseInt(process.env.SMTP_MAX_CONNECTIONS, 10) || 3));
const COMPLETED_JOB_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 ngày (chỉ áp dụng khi COMPLETED & không còn email lỗi/chưa xác định)
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MSSV_RE = /^\d{8}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Khóa đồng bộ trong tiến trình để chặn 2 request đồng thời ngay trước mọi thao tác await (tránh TOCTOU)
const activeMssvLocks = new Set();
const activeEmailLocks = new Set();

const acquireInFlightLocks = (mssvs, emails) => {
  const conflictingMssvs = [];
  const conflictingEmails = [];

  for (const code of mssvs) {
    if (activeMssvLocks.has(code)) conflictingMssvs.push(code);
  }
  for (const mail of emails) {
    if (activeEmailLocks.has(mail)) conflictingEmails.push(mail);
  }

  if (conflictingMssvs.length > 0 || conflictingEmails.length > 0) {
    return {
      ok: false,
      conflictingMssvs,
      conflictingEmails,
      release: () => {},
    };
  }

  for (const code of mssvs) activeMssvLocks.add(code);
  for (const mail of emails) activeEmailLocks.add(mail);

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    for (const code of mssvs) activeMssvLocks.delete(code);
    for (const mail of emails) activeEmailLocks.delete(mail);
  };

  return { ok: true, conflictingMssvs: [], conflictingEmails: [], release };
};

/**
 * Chuẩn hóa thông tin người dùng thao tác (req.user)
 */
const resolveActor = (adminUser) => {
  const userId = adminUser?._id || adminUser?.userId || null;
  const role = adminUser?.role || "ADMIN";
  return { userId, role };
};

/**
 * Xây dựng dữ liệu trả về chuẩn từ bản ghi StudentImportJob (tương thích cấu trúc Frontend hiện tại)
 * Tuyệt đối không chứa mật khẩu plaintext.
 */
const formatJobResponse = (jobDoc) => {
  const job = jobDoc?.toObject ? jobDoc.toObject() : jobDoc;
  if (!job) return null;

  const items = Array.isArray(job.items) ? job.items : [];

  const createdStudents = [];
  const failedEmails = [];
  const unknownEmails = [];
  const errors = [];

  for (const item of items) {
    if (item.accountStatus === "CREATED") {
      const base = {
        mssv: item.mssv,
        fullName: item.fullName,
        email: item.email,
        className: item.className,
        emailStatus: item.emailStatus,
        emailSent: item.emailStatus === "SENT",
        emailDisabled: item.emailStatus === "DISABLED",
        emailUnknown: item.emailStatus === "UNKNOWN",
        emailError: item.emailError || null,
      };
      createdStudents.push(base);

      if (item.emailStatus === "FAILED") {
        failedEmails.push({
          ...base,
          error: item.emailError || "Máy chủ SMTP không tiếp nhận email",
        });
      } else if (item.emailStatus === "UNKNOWN") {
        unknownEmails.push({
          ...base,
          error:
            item.emailError ||
            "Không xác định trạng thái gửi do máy chủ khởi động lại trong lúc đang gửi qua SMTP",
        });
      }
    } else if (item.accountStatus === "FAILED") {
      errors.push({
        mssv: item.mssv,
        error: item.accountError || "Lỗi khi tạo tài khoản",
      });
    }
  }

  return {
    jobId: job.jobId,
    status: job.status,
    message: job.message || "",
    summary: job.summary || {},
    timings: job.timings || {},
    createdStudents,
    failedEmails,
    unknownEmails,
    errors,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    lastHeartbeatAt: job.lastHeartbeatAt,
  };
};

/**
 * Tạo thông điệp tổng kết theo trạng thái thực tế
 */
const buildFinalMessage = (summary, status = "COMPLETED") => {
  if (status === "INTERRUPTED") {
    return `Tiến trình import bị gián đoạn do máy chủ khởi động lại: Đã tạo ${summary.created} tài khoản (Email SMTP tiếp nhận: ${summary.emailSuccess}, thất bại: ${summary.emailFailed}, chưa xác định: ${summary.emailUnknown}).`;
  }
  if (summary.emailDisabled) {
    return `Đã tạo thành công ${summary.created} tài khoản sinh viên (Tính năng gửi email đang tắt theo Cấu hình hệ thống). Bỏ qua ${summary.skipped} dòng đã tồn tại hoặc không hợp lệ.`;
  }
  if (summary.emailUnknown > 0) {
    return `Đã tạo thành công ${summary.created} tài khoản sinh viên (SMTP tiếp nhận ${summary.emailSuccess} email, ${summary.emailFailed} thất bại, ${summary.emailUnknown} chưa xác định). Bỏ qua ${summary.skipped} dòng.`;
  }
  return `Đã tạo thành công ${summary.created} tài khoản sinh viên (Máy chủ SMTP đã tiếp nhận ${summary.emailSuccess} email, ${summary.emailFailed} email gửi thất bại). Bỏ qua ${summary.skipped} dòng đã tồn tại hoặc không hợp lệ.`;
};

/**
 * Tính giá trị expiresAt theo đúng quy tắc:
 * Chỉ đặt TTL 7 ngày khi job COMPLETED và không còn emailFailed hay emailUnknown.
 */
const computeExpiresAt = (status, summary) => {
  if (
    status === "COMPLETED" &&
    (summary?.emailFailed || 0) === 0 &&
    (summary?.emailUnknown || 0) === 0
  ) {
    return new Date(Date.now() + COMPLETED_JOB_TTL_MS);
  }
  return null;
};

/**
 * Trích xuất danh sách bản ghi chèn thành công và map lỗi từ kết quả insertMany({ ordered: false })
 */
const executeOrderedFalseInsertMany = async (Model, docs) => {
  if (!docs || docs.length === 0) {
    return { insertedDocs: [], errorByIndex: new Map() };
  }
  try {
    const insertedDocs = await Model.insertMany(docs, { ordered: false });
    return { insertedDocs, errorByIndex: new Map() };
  } catch (err) {
    const errorByIndex = new Map();
    const writeErrors = Array.isArray(err?.writeErrors) ? err.writeErrors : [];
    for (const we of writeErrors) {
      const idx = typeof we.index === "number" ? we.index : we.err?.index;
      if (typeof idx === "number") {
        errorByIndex.set(idx, {
          code: we.code || we.err?.code,
          message: we.errmsg || we.err?.errmsg || we.message || err.message,
        });
      }
    }

    // Nếu không có writeErrors cụ thể (ví dụ lỗi kết nối toàn cục), đánh dấu toàn bộ batch lỗi trừ những doc đã có trong insertedDocs
    const insertedDocs = Array.isArray(err?.insertedDocs) ? err.insertedDocs : [];
    if (errorByIndex.size === 0) {
      const insertedIds = new Set(insertedDocs.map((d) => String(d._id)));
      docs.forEach((doc, idx) => {
        if (!insertedIds.has(String(doc._id))) {
          errorByIndex.set(idx, {
            code: err?.code,
            message: err?.message || "Lỗi ghi cơ sở dữ liệu",
          });
        }
      });
    }

    return { insertedDocs, errorByIndex };
  }
};

/**
 * Thực thi Import Job theo 2 giai đoạn tách biệt:
 * - Giai đoạn 1: Pre-check DB + băm mật khẩu song song (worker_threads) + Batch Insert User/Student kèm rollback chống User mồ côi
 * - Giai đoạn 2: Gửi email qua SMTP Connection Pool với giới hạn đồng thời (concurrency = 3) + retry lỗi tạm thời
 */
const executeImportJob = async ({
  jobId,
  normalizedRows,
  adminUser,
  reqSnapshot,
  releaseLocks,
  emailSender = emailService.sendAccountCreationEmail,
}) => {
  const tJobStart = Date.now();
  const timings = {
    validationMs: 0,
    hashingMs: 0,
    userInsertMs: 0,
    studentInsertMs: 0,
    emailMs: 0,
    totalMs: 0,
  };

  try {
    const job = await StudentImportJob.findOne({ jobId });
    if (!job) return null;

    job.status = "CREATING_ACCOUNTS";
    job.lastHeartbeatAt = new Date();
    await job.save();

    // =====================================================
    // GIAI ĐOẠN 1A: KIỂM TRA DỮ LIỆU & PRE-CHECK DB THEO BATCH
    // =====================================================
    const tValStart = Date.now();
    const canSendEmail = await emailSettingService.isEmailTypeEnabled("importStudentExcel");
    job.summary.emailDisabled = !canSendEmail;

    const seenMssvs = new Set();
    const seenEmails = new Set();
    const candidateIndices = [];
    const candidateMssvs = [];
    const candidateEmails = [];

    for (let i = 0; i < normalizedRows.length; i++) {
      const row = normalizedRows[i];
      const item = job.items[i];

      if (!row.mssv || !row.fullName || !row.email || !row.className) {
        item.accountStatus = "SKIPPED";
        item.emailStatus = "SKIPPED";
        item.accountError = "Thiếu trường bắt buộc (MSSV, Họ tên, Email, Lớp)";
        job.summary.skipped += 1;
        job.summary.processedAccounts += 1;
        continue;
      }

      if (!MSSV_RE.test(row.mssv)) {
        item.accountStatus = "SKIPPED";
        item.emailStatus = "SKIPPED";
        item.accountError = "MSSV phải gồm đúng 8 chữ số";
        job.summary.skipped += 1;
        job.summary.processedAccounts += 1;
        continue;
      }

      if (!EMAIL_RE.test(row.email)) {
        item.accountStatus = "SKIPPED";
        item.emailStatus = "SKIPPED";
        item.accountError = "Email không đúng định dạng chuẩn";
        job.summary.skipped += 1;
        job.summary.processedAccounts += 1;
        continue;
      }

      if (seenMssvs.has(row.mssv) || seenEmails.has(row.email)) {
        item.accountStatus = "SKIPPED";
        item.emailStatus = "SKIPPED";
        item.accountError = "Trùng lặp MSSV hoặc Email trong danh sách import";
        job.summary.skipped += 1;
        job.summary.processedAccounts += 1;
        continue;
      }

      seenMssvs.add(row.mssv);
      seenEmails.add(row.email);
      candidateIndices.push(i);
      candidateMssvs.push(row.mssv);
      candidateEmails.push(row.email);
    }

    // Chỉ 2 câu truy vấn DB cho toàn bộ danh sách thay vì 2*N truy vấn
    const existingCodesSet = new Set();
    const existingEmailsSet = new Set();

    if (candidateIndices.length > 0) {
      const [existingUsers, existingStudents] = await Promise.all([
        User.find({
          $or: [{ code: { $in: candidateMssvs } }, { email: { $in: candidateEmails } }],
        })
          .select("code email")
          .lean(),
        Student.find({
          studentCode: { $in: candidateMssvs },
        })
          .select("studentCode")
          .lean(),
      ]);

      for (const u of existingUsers) {
        if (u.code) existingCodesSet.add(u.code);
        if (u.email) existingEmailsSet.add(u.email.toLowerCase());
      }
      for (const s of existingStudents) {
        if (s.studentCode) existingCodesSet.add(s.studentCode);
      }
    }

    const toCreateIndices = [];
    for (const idx of candidateIndices) {
      const row = normalizedRows[idx];
      const item = job.items[idx];
      const codeExisted = existingCodesSet.has(row.mssv);
      const emailExisted = existingEmailsSet.has(row.email);

      if (codeExisted || emailExisted) {
        item.accountStatus = "SKIPPED";
        item.emailStatus = "SKIPPED";
        item.accountError =
          codeExisted && emailExisted
            ? "MSSV và Email đã tồn tại trong hệ thống"
            : codeExisted
            ? "MSSV đã tồn tại trong hệ thống"
            : "Email đã được sử dụng trong hệ thống";
        job.summary.skipped += 1;
        job.summary.processedAccounts += 1;
      } else {
        toCreateIndices.push(idx);
      }
    }

    timings.validationMs = Date.now() - tValStart;
    job.timings = { ...timings };
    job.lastHeartbeatAt = new Date();
    await job.save();

    // =====================================================
    // GIAI ĐOẠN 1B: TẠO TÀI KHOẢN USER & HỒ SƠ STUDENT THEO BATCH
    // =====================================================
    // Chỉ giữ mật khẩu plaintext trong biến cục bộ của phiên chạy để truyền sang SMTP,
    // tuyệt đối không lưu vào MongoDB StudentImportJob hay Log.
    const emailQueueEntries = [];

    for (let offset = 0; offset < toCreateIndices.length; offset += ACCOUNT_BATCH_SIZE) {
      const batchIndices = toCreateIndices.slice(offset, offset + ACCOUNT_BATCH_SIZE);

      // 1. Sinh mật khẩu ngẫu nhiên 8 ký tự mạnh riêng biệt cho từng sinh viên và băm song song (bcrypt cost 12)
      const plainPasswordByIdx = new Map();
      const hashInputs = [];
      for (const idx of batchIndices) {
        const plainPassword = generateSecurePassword(8);
        plainPasswordByIdx.set(idx, plainPassword);
        hashInputs.push({ id: String(idx), password: plainPassword });
      }

      const tHashStart = Date.now();
      const hashedMap = await hashPasswordsInParallel(hashInputs, 12);
      timings.hashingMs += Date.now() - tHashStart;

      // 2. Chuẩn bị User docs với _id sinh sẵn để ánh xạ chính xác 1-1 và rollback an toàn
      const userDocs = [];
      const userMetaByBatchPos = [];

      for (const idx of batchIndices) {
        const row = normalizedRows[idx];
        const hashedPassword = hashedMap.get(String(idx));
        const userId = new mongoose.Types.ObjectId();

        userDocs.push({
          _id: userId,
          fullName: row.fullName,
          code: row.mssv,
          email: row.email,
          password: hashedPassword,
          role: "STUDENT",
          mustChangePassword: true,
          isActive: true,
        });
        userMetaByBatchPos.push({ idx, row, userId });
      }

      // 3. Chèn batch User
      const tUserStart = Date.now();
      const { errorByIndex: userErrorByPos } = await executeOrderedFalseInsertMany(User, userDocs);
      timings.userInsertMs += Date.now() - tUserStart;

      const createdUserEntries = [];
      for (let pos = 0; pos < userMetaByBatchPos.length; pos++) {
        const meta = userMetaByBatchPos[pos];
        const uErr = userErrorByPos.get(pos);
        if (uErr) {
          const isDup = uErr.code === 11000;
          job.items[meta.idx].accountStatus = isDup ? "SKIPPED" : "FAILED";
          job.items[meta.idx].emailStatus = "SKIPPED";
          job.items[meta.idx].accountError = isDup
            ? "MSSV hoặc Email đã tồn tại trong hệ thống"
            : uErr.message || "Lỗi khi tạo tài khoản User";
          job.summary.skipped += 1;
          if (!isDup) job.summary.errorsCount += 1;
          job.summary.processedAccounts += 1;
          plainPasswordByIdx.delete(meta.idx);
        } else {
          createdUserEntries.push(meta);
        }
      }

      // 4. Lưu danh sách _id User vừa tạo vào pendingBatchUserIds trước khi chèn Student (phục vụ recovery nếu crash đột ngột)
      if (createdUserEntries.length > 0) {
        const newlyCreatedUserIds = createdUserEntries.map((e) => e.userId);
        await StudentImportJob.updateOne(
          { jobId },
          {
            $set: {
              pendingBatchUserIds: newlyCreatedUserIds,
              lastHeartbeatAt: new Date(),
            },
          }
        );

        const studentDocs = createdUserEntries.map((e) => ({
          userId: e.userId,
          studentCode: e.row.mssv,
          className: e.row.className,
          major: "Công nghệ Thông tin",
          prerequisiteCompleted: true,
          internshipRegistered: false,
          thesisRegistered: false,
          isActive: true,
        }));

        const tStudentStart = Date.now();
        const { errorByIndex: studentErrorByPos } = await executeOrderedFalseInsertMany(
          Student,
          studentDocs
        );
        timings.studentInsertMs += Date.now() - tStudentStart;

        // 5. Đối chiếu chính xác User nào không tạo được Student để rollback ĐÚNG User mới tạo đó (không bao giờ xóa tài khoản cũ)
        const orphanUserIds = [];

        for (let pos = 0; pos < createdUserEntries.length; pos++) {
          const meta = createdUserEntries[pos];
          const sErr = studentErrorByPos.get(pos);

          if (sErr) {
            orphanUserIds.push(meta.userId);
            const isDup = sErr.code === 11000;
            job.items[meta.idx].accountStatus = isDup ? "SKIPPED" : "FAILED";
            job.items[meta.idx].emailStatus = "SKIPPED";
            job.items[meta.idx].accountError = isDup
              ? "Mã sinh viên (MSSV) đã tồn tại trong hệ thống"
              : sErr.message || "Lỗi khi tạo hồ sơ sinh viên";
            job.summary.skipped += 1;
            if (!isDup) job.summary.errorsCount += 1;
            job.summary.processedAccounts += 1;
            plainPasswordByIdx.delete(meta.idx);
          } else {
            job.items[meta.idx].accountStatus = "CREATED";
            job.items[meta.idx].emailStatus = canSendEmail ? "PENDING" : "DISABLED";
            job.summary.created += 1;
            job.summary.processedAccounts += 1;

            if (canSendEmail) {
              emailQueueEntries.push({
                itemIndex: meta.idx,
                mssv: meta.row.mssv,
                fullName: meta.row.fullName,
                email: meta.row.email,
                className: meta.row.className,
                plainPassword: plainPasswordByIdx.get(meta.idx),
              });
            }
            plainPasswordByIdx.delete(meta.idx);
          }
        }

        if (orphanUserIds.length > 0) {
          try {
            await User.deleteMany({ _id: { $in: orphanUserIds } });
          } catch (rollbackErr) {
            console.error(
              `[ImportJob ${jobId}] Rollback orphan Users failed for ${orphanUserIds.length} records:`,
              rollbackErr.message
            );
          }
        }
      }

      // Cập nhật tiến trình thực tế sau từng batch vào DB
      job.pendingBatchUserIds = [];
      job.timings = { ...timings };
      job.lastHeartbeatAt = new Date();
      await job.save();
    }

    // =====================================================
    // GIAI ĐOẠN 2: GỬI EMAIL THEO HÀNG ĐỢI GIỚI HẠN ĐỒNG THỜI (SMTP POOL)
    // =====================================================
    if (canSendEmail && emailQueueEntries.length > 0) {
      const tEmailStart = Date.now();
      job.status = "SENDING_EMAILS";
      job.summary.emailTotal = emailQueueEntries.length;
      job.lastHeartbeatAt = new Date();
      await job.save();

      let nextCursor = 0;
      const workerCount = Math.min(EMAIL_CONCURRENCY, emailQueueEntries.length);

      const runEmailWorker = async () => {
        while (true) {
          const currentPos = nextCursor;
          nextCursor += 1;
          if (currentPos >= emailQueueEntries.length) break;

          const entry = emailQueueEntries[currentPos];
          const { itemIndex, mssv, fullName, email, className } = entry;
          const plainPassword = entry.plainPassword;
          // Giải phóng sớm tham chiếu trong mảng hàng đợi
          entry.plainPassword = null;

          // Chống gửi trùng trong cùng phiên
          if (job.items[itemIndex].emailStatus !== "PENDING") {
            continue;
          }

          // Ghi nhận trạng thái SENDING vào DB TRƯỚC khi gọi SMTP
          // Nếu server bị restart đúng lúc SMTP đang xử lý, recovery sẽ phân loại thành UNKNOWN (chưa xác định)
          job.items[itemIndex].emailStatus = "SENDING";
          await StudentImportJob.updateOne(
            { jobId },
            {
              $set: {
                [`items.${itemIndex}.emailStatus`]: "SENDING",
                lastHeartbeatAt: new Date(),
              },
            }
          );

          let emailRes = null;
          try {
            emailRes = await emailSender({
              to: email,
              recipientName: fullName,
              studentCode: mssv,
              password: plainPassword,
              className,
              skipSettingsCheck: true,
              retryOnTransient: true,
              maxRetries: 2,
            });
          } catch (mailErr) {
            emailRes = { success: false, error: mailErr.message };
          }

          if (emailRes && emailRes.success) {
            job.items[itemIndex].emailStatus = "SENT";
            job.items[itemIndex].emailError = null;
            job.items[itemIndex].emailMessageId = emailRes.messageId || null;
            job.summary.emailSuccess += 1;
            job.summary.emailProcessed += 1;

            await StudentImportJob.updateOne(
              { jobId },
              {
                $set: {
                  [`items.${itemIndex}.emailStatus`]: "SENT",
                  [`items.${itemIndex}.emailError`]: null,
                  [`items.${itemIndex}.emailMessageId`]: emailRes.messageId || null,
                  lastHeartbeatAt: new Date(),
                },
                $inc: {
                  "summary.emailSuccess": 1,
                  "summary.emailProcessed": 1,
                },
              }
            );
          } else {
            const errMsg = emailRes?.error || "Máy chủ SMTP không tiếp nhận email";
            job.items[itemIndex].emailStatus = "FAILED";
            job.items[itemIndex].emailError = errMsg;
            job.summary.emailFailed += 1;
            job.summary.emailProcessed += 1;

            await StudentImportJob.updateOne(
              { jobId },
              {
                $set: {
                  [`items.${itemIndex}.emailStatus`]: "FAILED",
                  [`items.${itemIndex}.emailError`]: errMsg,
                  lastHeartbeatAt: new Date(),
                },
                $inc: {
                  "summary.emailFailed": 1,
                  "summary.emailProcessed": 1,
                },
              }
            );
          }
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runEmailWorker()));
      timings.emailMs = Date.now() - tEmailStart;
    }

    // =====================================================
    // HOÀN TẤT JOB & GHI NHẬT KÝ HỆ THỐNG
    // =====================================================
    timings.totalMs = Date.now() - tJobStart;
    const finalMessage = buildFinalMessage(job.summary, "COMPLETED");
    const expiresAt = computeExpiresAt("COMPLETED", job.summary);

    const updatedJob = await StudentImportJob.findOneAndUpdate(
      { jobId },
      {
        $set: {
          status: "COMPLETED",
          message: finalMessage,
          timings,
          pendingBatchUserIds: [],
          lockedMssvs: [],
          lockedEmails: [],
          finishedAt: new Date(),
          lastHeartbeatAt: new Date(),
          expiresAt,
        },
      },
      { new: true }
    );

    if (adminUser) {
      const actor = resolveActor(adminUser);
      await logActivity(reqSnapshot, {
        userId: actor.userId,
        role: actor.role,
        action: "Import sinh viên Excel",
        module: "USER",
        description: canSendEmail
          ? `Quản trị viên đã import: Tạo thành công ${job.summary.created} tài khoản (SMTP tiếp nhận email: ${job.summary.emailSuccess} thành công, ${job.summary.emailFailed} thất bại). Bỏ qua ${job.summary.skipped} dòng.`
          : `Quản trị viên đã import: Tạo thành công ${job.summary.created} tài khoản (Email tự động đang tắt theo cấu hình hệ thống). Bỏ qua ${job.summary.skipped} dòng.`,
        status: job.summary.created > 0 ? "SUCCESS" : "FAILED",
        errorMessage:
          job.summary.errorsCount > 0 ? `Có ${job.summary.errorsCount} lỗi khi import` : null,
      });
    }

    return formatJobResponse(updatedJob);
  } catch (fatalErr) {
    console.error(`[ImportJob ${jobId}] Fatal error:`, fatalErr.message);
    timings.totalMs = Date.now() - tJobStart;
    await StudentImportJob.updateOne(
      { jobId },
      {
        $set: {
          status: "FAILED",
          message: `Tiến trình import gặp lỗi không mong muốn: ${fatalErr.message}`,
          timings,
          lockedMssvs: [],
          lockedEmails: [],
          finishedAt: new Date(),
          lastHeartbeatAt: new Date(),
          expiresAt: null, // Không tự động xóa job lỗi
        },
      }
    ).catch(() => {});
    throw fatalErr;
  } finally {
    if (typeof releaseLocks === "function") {
      releaseLocks();
    }
  }
};

/**
 * Khởi tạo một Import Job mới (có kiểm tra idempotencyKey và khóa chống import trùng đồng thời)
 * @param {Object} params
 * @param {Array} params.validRows
 * @param {Object} params.adminUser
 * @param {Object} [params.req]
 * @param {string} [params.idempotencyKey]
 * @param {boolean} [params.waitForCompletion=false] - true để tương thích ngược chế độ đồng bộ
 * @param {Function} [params.emailSender] - cho phép inject mock khi kiểm thử
 */
export const createAndRunImportJob = async ({
  validRows,
  adminUser,
  req = null,
  idempotencyKey = null,
  waitForCompletion = false,
  emailSender = emailService.sendAccountCreationEmail,
}) => {
  if (!Array.isArray(validRows) || validRows.length === 0) {
    throw new AppError("Không có danh sách dữ liệu hợp lệ để tạo tài khoản", 400);
  }

  const actor = resolveActor(adminUser);
  if (!actor.userId) {
    throw new AppError("Không xác định được người dùng thực hiện import", 401);
  }

  const cleanIdempotencyKey =
    typeof idempotencyKey === "string" && idempotencyKey.trim().length >= 8
      ? idempotencyKey.trim().slice(0, 128)
      : null;

  // 1. Kiểm tra idempotencyKey nếu client gửi lại cùng request
  if (cleanIdempotencyKey) {
    const existingByKey = await StudentImportJob.findOne({ idempotencyKey: cleanIdempotencyKey });
    if (existingByKey) {
      if (
        actor.role !== "ADMIN" &&
        String(existingByKey.createdBy) !== String(actor.userId)
      ) {
        throw new AppError("Bạn không có quyền truy cập tiến trình import này.", 403);
      }
      return {
        ...formatJobResponse(existingByKey),
        reused: true,
      };
    }
  }

  // 2. Chuẩn hóa danh sách dòng đầu vào
  const normalizedRows = validRows.map((row) => ({
    mssv: String(row?.mssv || row?.studentCode || "").trim(),
    fullName: String(row?.fullName || "").trim(),
    email: String(row?.email || "").trim().toLowerCase(),
    className: String(row?.className || "").trim(),
  }));

  const uniqueMssvs = Array.from(new Set(normalizedRows.map((r) => r.mssv).filter(Boolean)));
  const uniqueEmails = Array.from(new Set(normalizedRows.map((r) => r.email).filter(Boolean)));

  // 3. Khóa đồng bộ ngay trong tiến trình (trước mọi await) để chặn 2 request đến cùng thời điểm
  const lock = acquireInFlightLocks(uniqueMssvs, uniqueEmails);
  if (!lock.ok) {
    throw new AppError(
      `Danh sách có ${lock.conflictingMssvs.length || lock.conflictingEmails.length} sinh viên đang được import ở một tiến trình khác. Vui lòng chờ tiến trình hiện tại hoàn tất.`,
      409
    );
  }

  try {
    // 4. Kiểm tra thêm trong DB xem có job active nào đang giữ trùng MSSV/Email không
    if (uniqueMssvs.length > 0 || uniqueEmails.length > 0) {
      const orClauses = [];
      if (uniqueMssvs.length > 0) orClauses.push({ lockedMssvs: { $in: uniqueMssvs } });
      if (uniqueEmails.length > 0) orClauses.push({ lockedEmails: { $in: uniqueEmails } });

      const activeConflict = await StudentImportJob.findOne({
        status: { $in: ACTIVE_JOB_STATUSES },
        $or: orClauses,
      })
        .select("jobId status")
        .lean();

      if (activeConflict) {
        lock.release();
        throw new AppError(
          "Danh sách có sinh viên đang được xử lý trong một tiến trình import khác. Vui lòng chờ hoàn tất trước khi thử lại.",
          409
        );
      }
    }

    const jobId = crypto.randomUUID();
    const initialItems = normalizedRows.map((row) => ({
      mssv: row.mssv || "—",
      fullName: row.fullName,
      email: row.email,
      className: row.className,
      accountStatus: "PENDING",
      emailStatus: "PENDING",
      accountError: null,
      emailError: null,
      emailMessageId: null,
    }));

    const jobDoc = await StudentImportJob.create({
      jobId,
      idempotencyKey: cleanIdempotencyKey,
      createdBy: actor.userId,
      createdByRole: actor.role === "TBM" ? "TBM" : "ADMIN",
      status: "QUEUED",
      message: "Đang khởi tạo tiến trình import sinh viên...",
      summary: {
        totalRequested: normalizedRows.length,
        processedAccounts: 0,
        created: 0,
        skipped: 0,
        errorsCount: 0,
        emailTotal: 0,
        emailProcessed: 0,
        emailSuccess: 0,
        emailFailed: 0,
        emailUnknown: 0,
        emailDisabled: false,
      },
      lockedMssvs: uniqueMssvs,
      lockedEmails: uniqueEmails,
      items: initialItems,
      startedAt: new Date(),
      lastHeartbeatAt: new Date(),
      expiresAt: null,
    });

    // Chụp nhẹ thông tin request để ghi logActivity sau khi kết thúc job nền
    const reqSnapshot = req
      ? {
          ip: req.ip,
          headers: req.headers,
          user: req.user,
          socket: req.socket ? { remoteAddress: req.socket.remoteAddress } : undefined,
        }
      : null;

    if (waitForCompletion) {
      return await executeImportJob({
        jobId,
        normalizedRows,
        adminUser,
        reqSnapshot,
        releaseLocks: lock.release,
        emailSender,
      });
    }

    // Chạy nền ngay lập tức và trả jobId cho Frontend theo dõi tiến trình thực tế
    setImmediate(() => {
      executeImportJob({
        jobId,
        normalizedRows,
        adminUser,
        reqSnapshot,
        releaseLocks: lock.release,
        emailSender,
      }).catch((err) => {
        console.error(`[ImportJob ${jobId}] Background execution failed:`, err.message);
      });
    });

    return formatJobResponse(jobDoc);
  } catch (err) {
    lock.release();
    throw err;
  }
};

/**
 * Lấy trạng thái tiến trình thực tế của Import Job
 * Quyền truy cập:
 * - ADMIN: toàn quyền xem mọi Import Job
 * - TBM: xem Import Job do chính mình khởi tạo
 */
export const getImportJobStatus = async (jobId, reqUser) => {
  if (!jobId || typeof jobId !== "string" || !UUID_V4_RE.test(jobId.trim())) {
    throw new AppError("Mã tiến trình import (jobId) không hợp lệ.", 400);
  }

  const job = await StudentImportJob.findOne({ jobId: jobId.trim() }).lean();
  if (!job) {
    throw new AppError("Không tìm thấy tiến trình import sinh viên.", 404);
  }

  const actor = resolveActor(reqUser);
  if (actor.role !== "ADMIN" && String(job.createdBy) !== String(actor.userId)) {
    throw new AppError("Bạn không có quyền xem tiến trình import của người dùng khác.", 403);
  }

  return formatJobResponse(job);
};

/**
 * Cập nhật lại trạng thái email trong Import Job khi quản trị viên chủ động bấm Gửi lại email thành công
 * Nếu toàn bộ email lỗi/chưa xác định đã được xử lý xong và job đã COMPLETED -> mở TTL 7 ngày
 */
export const syncResendResultsToJob = async (jobId, resendResults = []) => {
  if (!jobId || !UUID_V4_RE.test(String(jobId).trim()) || !Array.isArray(resendResults) || resendResults.length === 0) {
    return;
  }

  const job = await StudentImportJob.findOne({ jobId: String(jobId).trim() });
  if (!job) return;

  const resultByMssv = new Map();
  for (const r of resendResults) {
    if (r?.mssv) resultByMssv.set(String(r.mssv).trim(), r);
  }

  let changed = false;
  for (const item of job.items) {
    const res = resultByMssv.get(item.mssv);
    if (!res) continue;
    if (res.success && res.emailSent) {
      item.emailStatus = "SENT";
      item.emailError = null;
      changed = true;
    } else if (!res.success && res.error) {
      item.emailStatus = "FAILED";
      item.emailError = res.error;
      changed = true;
    }
  }

  if (!changed) return;

  let emailSuccess = 0;
  let emailFailed = 0;
  let emailUnknown = 0;
  for (const item of job.items) {
    if (item.accountStatus !== "CREATED") continue;
    if (item.emailStatus === "SENT") emailSuccess += 1;
    else if (item.emailStatus === "FAILED") emailFailed += 1;
    else if (item.emailStatus === "UNKNOWN") emailUnknown += 1;
  }

  job.summary.emailSuccess = emailSuccess;
  job.summary.emailFailed = emailFailed;
  job.summary.emailUnknown = emailUnknown;
  job.summary.emailProcessed = emailSuccess + emailFailed + emailUnknown;
  job.expiresAt = computeExpiresAt(job.status, job.summary);
  await job.save();
};

/**
 * Khôi phục các Import Job bị gián đoạn khi Backend khởi động lại:
 * - Dọn đúng các User mồ côi thuộc batch đang ghi dở (pendingBatchUserIds chưa có Student tương ứng)
 * - Phân loại chính xác email đang SENDING -> UNKNOWN (SMTP có thể đã hoặc chưa tiếp nhận)
 * - Phân loại email PENDING -> FAILED (chưa gửi do restart, có thể gửi lại)
 * - Giữ nguyên expiresAt = null để không bị TTL xóa
 */
export const recoverInterruptedImportJobs = async () => {
  const interruptedJobs = await StudentImportJob.find({
    status: { $in: ACTIVE_JOB_STATUSES },
  });

  if (interruptedJobs.length === 0) {
    return { recoveredCount: 0, cleanedOrphanUsers: 0 };
  }

  let cleanedOrphanUsers = 0;

  for (const job of interruptedJobs) {
    // 1. Dọn User mồ côi nếu server crash ngay giữa User.insertMany và Student.insertMany
    const pendingUserIds = Array.isArray(job.pendingBatchUserIds) ? job.pendingBatchUserIds : [];
    if (pendingUserIds.length > 0) {
      const existingStudents = await Student.find({
        userId: { $in: pendingUserIds },
      })
        .select("userId")
        .lean();

      const linkedUserIdSet = new Set(existingStudents.map((s) => String(s.userId)));
      const orphanIds = pendingUserIds.filter((id) => !linkedUserIdSet.has(String(id)));

      if (orphanIds.length > 0) {
        const delRes = await User.deleteMany({ _id: { $in: orphanIds } });
        cleanedOrphanUsers += delRes?.deletedCount || 0;
      }
    }

    // 2. Cập nhật trạng thái chính xác cho từng item trong job bị gián đoạn
    let created = 0;
    let skipped = 0;
    let errorsCount = 0;
    let emailSuccess = 0;
    let emailFailed = 0;
    let emailUnknown = 0;

    for (const item of job.items) {
      if (item.accountStatus === "CREATED") {
        created += 1;
        if (item.emailStatus === "SENT") {
          emailSuccess += 1;
        } else if (item.emailStatus === "SENDING") {
          item.emailStatus = "UNKNOWN";
          item.emailError =
            "Không xác định trạng thái gửi do máy chủ khởi động lại trong lúc đang gửi qua SMTP (SMTP có thể đã hoặc chưa tiếp nhận). Vui lòng kiểm tra trước khi gửi lại.";
          emailUnknown += 1;
        } else if (item.emailStatus === "PENDING") {
          item.emailStatus = "FAILED";
          item.emailError =
            "Chưa gửi email do máy chủ khởi động lại giữa chừng. Bạn có thể bấm Gửi lại email.";
          emailFailed += 1;
        } else if (item.emailStatus === "FAILED") {
          emailFailed += 1;
        } else if (item.emailStatus === "UNKNOWN") {
          emailUnknown += 1;
        }
      } else if (item.accountStatus === "SKIPPED") {
        skipped += 1;
      } else if (item.accountStatus === "FAILED") {
        skipped += 1;
        errorsCount += 1;
      } else {
        // accountStatus === "PENDING" (chưa kịp chạy tới batch này)
        item.accountStatus = "FAILED";
        item.emailStatus = "SKIPPED";
        item.accountError = "Bị gián đoạn do máy chủ khởi động lại trước khi tạo tài khoản";
        skipped += 1;
        errorsCount += 1;
      }
    }

    job.status = "INTERRUPTED";
    job.summary.created = created;
    job.summary.skipped = skipped;
    job.summary.errorsCount = errorsCount;
    job.summary.processedAccounts = created + skipped;
    job.summary.emailTotal = job.summary.emailDisabled ? 0 : created;
    job.summary.emailSuccess = emailSuccess;
    job.summary.emailFailed = emailFailed;
    job.summary.emailUnknown = emailUnknown;
    job.summary.emailProcessed = emailSuccess + emailFailed + emailUnknown;
    job.message = buildFinalMessage(job.summary, "INTERRUPTED");
    job.pendingBatchUserIds = [];
    job.lockedMssvs = [];
    job.lockedEmails = [];
    job.finishedAt = new Date();
    job.lastHeartbeatAt = new Date();
    job.expiresAt = null; // Tuyệt đối không đặt TTL cho job bị gián đoạn

    await job.save();
  }

  console.log(
    `[ImportJobRecovery] Recovered ${interruptedJobs.length} interrupted import job(s), cleaned ${cleanedOrphanUsers} orphan User(s).`
  );

  return { recoveredCount: interruptedJobs.length, cleanedOrphanUsers };
};

export default {
  createAndRunImportJob,
  getImportJobStatus,
  syncResendResultsToJob,
  recoverInterruptedImportJobs,
};
