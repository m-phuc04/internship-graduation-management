import InternshipReport from "../models/InternshipReport.js";
import InternshipDocument from "../models/InternshipDocument.js";
import Internship from "../models/Internship.js";
import Student from "../models/Student.js";
import Lecturer from "../models/Lecturer.js";
import User from "../models/User.js";
import AcademicTerm from "../models/AcademicTerm.js";
import notificationService from "./notificationService.js";
import { logActivity } from "./logService.js";
import AppError from "../utils/AppError.js";
import { escapeRegex } from "../utils/regexUtils.js";
import {
  resolveTargetTerm,
  resolveStudentActiveTerm,
  termFilter,
  assertDocTermWritable,
} from "../utils/termGuard.js";
import {
  getWeekEndDate,
  isWeekEnded,
  getInternshipTotalWeeks,
  resolveLecturerReportCycle,
} from "../utils/internshipDateUtils.js";
import {
  assertInternshipEditableByStudent,
  checkInternshipReadOnlyForStudent,
} from "../utils/activityLockGuard.js";

// ====================
// 1. Sinh viên tạo hoặc nộp báo cáo thực tập
// ====================
const createReport = async ({
  userId,
  internshipId,
  reportType = "WEEKLY",
  title,
  content,
  weekNumber,
  weekStartDate,
  weekEndDate,
  monthNumber,
  file,
  fileCategory,
  status = "SUBMITTED",
}) => {
  const student = await Student.findOne({ userId }).populate({
    path: "userId",
    select: "fullName email phone",
  });
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const internship = await Internship.findById(internshipId).populate([
    { path: "studentId", populate: { path: "userId", select: "fullName email phone" } },
    { path: "secondStudentId", populate: { path: "userId", select: "fullName email phone" } },
    { path: "lecturerId", populate: { path: "userId", select: "fullName email phone" } },
    { path: "companyId", select: "name code" },
  ]);

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  const isSV1 = internship.studentId?._id?.toString() === student._id.toString();
  const isSV2 =
    internship.secondStudentId &&
    internship.secondStudentId._id?.toString() === student._id.toString();

  if (!isSV1 && !isSV2) {
    throw new AppError("Hồ sơ thực tập không thuộc về tài khoản này", 403);
  }

  // Kiểm tra nếu học kỳ đã kết thúc (CLOSED)
  await assertDocTermWritable(internship, "tạo hoặc nộp nhật ký thực tập", {
    requireActive: true,
  });

  // Chặn thao tác nếu hồ sơ TTDN đã hoàn thành và kết quả đã được công bố
  await assertInternshipEditableByStudent(internship);

  const isApprovedByTBM =
    (Boolean(internship.approvedAt) ||
      Boolean(internship.lecturerId) ||
      ["APPROVED", "INTERNING", "PENDING_SUPERVISOR_ACCEPTANCE", "COMPLETED"].includes(internship.status)) &&
    internship.status !== "CANCELLED" &&
    internship.status !== "REJECTED" &&
    !internship.rejectedAt;

  if (!isApprovedByTBM) {
    throw new AppError(
      "Bạn chỉ có thể tạo và nộp nhật ký thực tập từng tuần sau khi hồ sơ thực tập đã được Trưởng Bộ Môn (TBM) phê duyệt.",
      403,
    );
  }

  if (!internship.lecturerId) {
    throw new AppError(
      "Hồ sơ thực tập của bạn chưa được phân công Giảng viên Giám sát. Vui lòng chờ phân công GVGS trước khi nộp nhật ký.",
      400,
    );
  }

  // Kiểm tra tính hợp lệ theo loại báo cáo
  let validWeek = null;
  let validMonth = null;
  let isUnlockedByLecturer = false;

  if (reportType === "WEEKLY") {
    if (!weekNumber || Number(weekNumber) < 1 || Number(weekNumber) > 52) {
      throw new AppError("Báo cáo tuần (WEEKLY) bắt buộc phải có số tuần (từ 1 đến 52)", 400);
    }
    validWeek = Number(weekNumber);

    // 1. Kiểm tra không vượt quá tổng thời lượng thực tập
    const totalWeeks = getInternshipTotalWeeks(internship);
    if (validWeek > totalWeeks) {
      throw new AppError(
        `Tuần ${validWeek} vượt quá tổng thời gian thực tập đã đăng ký (${totalWeeks} tuần)`,
        400,
      );
    }

    // 2. Kiểm tra chu kỳ nộp nhật ký độc lập theo GVGS của sinh viên trong học kỳ
    let termDoc = null;
    if (internship.academicTermId) {
      termDoc = await AcademicTerm.findById(
        internship.academicTermId._id || internship.academicTermId
      ).lean();
    }
    const cycle = resolveLecturerReportCycle(
      termDoc,
      internship.lecturerId,
      internship.reportCycle,
    );

    if (validWeek % cycle !== 0) {
      throw new AppError(
        `Tuần ${validWeek} không thuộc chu kỳ nộp nhật ký (${cycle} tuần/lần) do Giảng viên Giám sát thiết lập`,
        400,
      );
    }

    // 3. Khóa nhật ký khi tuần thực tập đã kết thúc (trừ khi tuần này được GVHD mở khóa)
    isUnlockedByLecturer = Boolean(
      (internship.unlockedWeeks || []).some(
        (uw) => uw.weekNumber === validWeek && (uw.status === "UNLOCKED" || !uw.relockedAt)
      )
    );

    const weekEnd = getWeekEndDate(internship.startDate, validWeek, weekEndDate);
    if (isWeekEnded(weekEnd) && !isUnlockedByLecturer) {
      throw new AppError(
        `Tuần thực tập số ${validWeek} đã kết thúc. Nhật ký của tuần này đã bị khóa, không thể tạo mới hoặc nộp bổ sung.`,
        400,
      );
    }
  } else if (reportType === "MONTHLY") {
    if (!monthNumber || Number(monthNumber) < 1 || Number(monthNumber) > 12) {
      throw new AppError("Báo cáo tháng (MONTHLY) bắt buộc phải có số tháng (từ 1 đến 12)", 400);
    }
    validMonth = Number(monthNumber);
  } else if (reportType === "FINAL") {
    validWeek = null;
    validMonth = null;
  } else {
    throw new AppError("Loại báo cáo không hợp lệ (WEEKLY, MONTHLY, FINAL)", 400);
  }

  // Kiểm tra trùng lặp báo cáo
  const duplicateQuery = {
    internshipId,
    reportType,
  };
  if (reportType === "WEEKLY") duplicateQuery.weekNumber = validWeek;
  if (reportType === "MONTHLY") duplicateQuery.monthNumber = validMonth;

  const existingReport = await InternshipReport.findOne(duplicateQuery);
  if (existingReport) {
    const typeLabel =
      reportType === "WEEKLY"
        ? `tuần ${validWeek}`
        : reportType === "MONTHLY"
        ? `tháng ${validMonth}`
        : "tổng kết (Final)";
    throw new AppError(`Báo cáo ${typeLabel} đã tồn tại cho đợt thực tập này`, 409);
  }

  const initialStatus = status === "DRAFT" ? "DRAFT" : isUnlockedByLecturer ? "LATE_SUBMITTED" : "SUBMITTED";

  const report = await InternshipReport.create({
    internshipId,
    studentId: student._id,
    secondStudentId: null,
    reportType,
    title: title ? title.trim() : `Nhật ký tuần ${validWeek}`,
    content: content || null,
    weekNumber: validWeek,
    weekStartDate: weekStartDate ? new Date(weekStartDate) : null,
    weekEndDate: weekEndDate ? new Date(weekEndDate) : null,
    monthNumber: validMonth,
    file: file || null,
    fileCategory: file?.category || fileCategory || (reportType === "WEEKLY" ? "Báo cáo tuần" : null),
    status: initialStatus,
    isLateSubmission: Boolean(isUnlockedByLecturer),
    student2Status: "NOT_APPLICABLE",
    submittedAt: initialStatus !== "DRAFT" ? new Date() : null,
  });

  // Nếu là nộp bổ sung sau khi mở khóa, cập nhật trạng thái trong internship.unlockedWeeks và ghi log
  if (isUnlockedByLecturer && initialStatus === "LATE_SUBMITTED") {
    const unlockedEntry = (internship.unlockedWeeks || []).find(
      (uw) => uw.weekNumber === validWeek && (uw.status === "UNLOCKED" || !uw.relockedAt)
    );
    if (unlockedEntry) {
      unlockedEntry.status = "LATE_SUBMITTED";
      unlockedEntry.submittedAt = new Date();
      await internship.save();
    }

    await logActivity(null, {
      userId: student.userId?._id || student.userId,
      role: "STUDENT",
      action: "INTERNSHIP_DIARY_LATE_SUBMITTED",
      module: "INTERNSHIP_REPORT",
      description: `Sinh viên ${student.userId?.fullName || student.studentCode} đã nộp bổ sung nhật ký Tuần ${validWeek} sau khi được GVHD mở khóa.`,
      targetId: report._id,
      targetModel: "InternshipReport",
      status: "SUCCESS",
    });
  }

  // Xử lý gửi thông báo
  if (initialStatus === "SUBMITTED" && internship.lecturerId?.userId?._id) {
    await notificationService.createNotification({
      recipientId: internship.lecturerId.userId._id,
      type: "INTERNSHIP_REPORT",
      title: "Nhật ký thực tập mới từ sinh viên",
      message: `Sinh viên ${student.userId?.fullName || student.studentCode} đã nộp nhật ký: "${report.title}".`,
      referenceId: report._id,
      referenceModel: "InternshipReport",
      link: "/lecturer/reports",
    });
  }

  return await InternshipReport.findById(report._id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "internshipId",
      populate: { path: "companyId", select: "name code" },
    });
};

// ====================
// 2. Sinh viên cập nhật / chỉnh sửa báo cáo (Bản nháp hoặc Cần chỉnh sửa)
// ====================
const updateReport = async ({
  reportId,
  userId,
  title,
  content,
  file,
  fileCategory,
  status = "SUBMITTED",
  weekStartDate,
  weekEndDate,
}) => {
  const student = await Student.findOne({ userId }).populate({
    path: "userId",
    select: "fullName email phone",
  });
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const report = await InternshipReport.findById(reportId).populate({
    path: "internshipId",
    populate: [
      { path: "studentId", populate: { path: "userId", select: "fullName email phone" } },
      { path: "secondStudentId", populate: { path: "userId", select: "fullName email phone" } },
      { path: "lecturerId", populate: { path: "userId", select: "fullName email phone" } },
    ],
  });

  if (!report) {
    throw new AppError("Không tìm thấy báo cáo nhật ký thực tập", 404);
  }

  const internship = report.internshipId;
  const isSV1 = internship.studentId?._id?.toString() === student._id.toString();
  const isSV2 =
    internship.secondStudentId &&
    internship.secondStudentId._id?.toString() === student._id.toString();

  if (!isSV1 && !isSV2) {
    throw new AppError("Bạn không thuộc hồ sơ thực tập này", 403);
  }

  // Kiểm tra nếu học kỳ đã kết thúc (CLOSED)
  await assertDocTermWritable(internship, "chỉnh sửa hoặc nộp nhật ký thực tập", {
    requireActive: true,
  });

  // Chặn thao tác nếu hồ sơ TTDN đã hoàn thành và kết quả đã được công bố
  await assertInternshipEditableByStudent(internship);

  const isApprovedByTBM =
    (Boolean(internship.approvedAt) ||
      Boolean(internship.lecturerId) ||
      ["APPROVED", "INTERNING", "PENDING_SUPERVISOR_ACCEPTANCE", "COMPLETED"].includes(internship.status)) &&
    internship.status !== "CANCELLED" &&
    internship.status !== "REJECTED" &&
    !internship.rejectedAt;

  if (!isApprovedByTBM) {
    throw new AppError(
      "Bạn chỉ có thể tạo và nộp nhật ký thực tập từng tuần sau khi hồ sơ thực tập đã được Trưởng Bộ Môn (TBM) phê duyệt.",
      403,
    );
  }

  if (!internship.lecturerId) {
    throw new AppError(
      "Hồ sơ thực tập của bạn chưa được phân công Giảng viên Giám sát. Vui lòng chờ phân công GVGS trước khi nộp nhật ký.",
      400,
    );
  }

  // Khóa nhật ký khi tuần thực tập đã kết thúc (trừ khi tuần này được GVHD mở khóa)
  const isUnlockedByLecturer = Boolean(
    report.reportType === "WEEKLY" &&
    report.weekNumber &&
    (internship.unlockedWeeks || []).some(
      (uw) => uw.weekNumber === report.weekNumber && (uw.status === "UNLOCKED" || !uw.relockedAt)
    )
  );

  if (report.reportType === "WEEKLY" && report.weekNumber) {
    const weekEnd = getWeekEndDate(internship.startDate, report.weekNumber, report.weekEndDate);
    if (isWeekEnded(weekEnd) && !isUnlockedByLecturer) {
      throw new AppError(
        `Tuần thực tập số ${report.weekNumber} đã kết thúc. Nhật ký của tuần này đã bị khóa, không thể chỉnh sửa hoặc nộp lại.`,
        400,
      );
    }
  }

  // Nếu tuần được mở khóa, cho phép sinh viên chỉnh sửa/nộp bổ sung ngay cả khi trước đó đã nộp hoặc bị từ chối
  if (!["DRAFT", "NEEDS_REVISION", "REJECTED"].includes(report.status) && !isUnlockedByLecturer) {
    throw new AppError(
      `Không thể chỉnh sửa báo cáo khi đang ở trạng thái "${report.status}"`,
      400,
    );
  }

  if (title !== undefined) report.title = title.trim();
  if (content !== undefined) report.content = content;
  if (file !== undefined && file !== null) {
    report.file = file;
    report.fileCategory = file.category || fileCategory || report.fileCategory || null;
  } else if (fileCategory !== undefined) {
    report.fileCategory = fileCategory;
  }
  if (weekStartDate !== undefined) report.weekStartDate = weekStartDate ? new Date(weekStartDate) : null;
  if (weekEndDate !== undefined) report.weekEndDate = weekEndDate ? new Date(weekEndDate) : null;

  if (status === "DRAFT") {
    report.status = "DRAFT";
    report.student2Status = "NOT_APPLICABLE";
  } else {
    report.status = isUnlockedByLecturer ? "LATE_SUBMITTED" : "SUBMITTED";
    report.isLateSubmission = Boolean(isUnlockedByLecturer);
    report.student2Status = "NOT_APPLICABLE";
    report.submittedAt = new Date();

    // Nếu là nộp bổ sung sau khi GVHD mở khóa
    if (isUnlockedByLecturer) {
      const unlockedEntry = (internship.unlockedWeeks || []).find(
        (uw) => uw.weekNumber === report.weekNumber && (uw.status === "UNLOCKED" || !uw.relockedAt)
      );
      if (unlockedEntry) {
        unlockedEntry.status = "LATE_SUBMITTED";
        unlockedEntry.submittedAt = new Date();
        await internship.save();
      }

      await logActivity(null, {
        userId: student.userId?._id || student.userId,
        role: "STUDENT",
        action: "INTERNSHIP_DIARY_LATE_SUBMITTED",
        module: "INTERNSHIP_REPORT",
        description: `Sinh viên ${student.userId?.fullName || student.studentCode} đã nộp bổ sung nhật ký Tuần ${report.weekNumber} sau khi được GVHD mở khóa.`,
        targetId: report._id,
        targetModel: "InternshipReport",
        status: "SUCCESS",
      });
    }

    // Gửi thông báo cho giảng viên giám sát
    if (internship.lecturerId?.userId?._id) {
      await notificationService.createNotification({
        recipientId: internship.lecturerId.userId._id,
        type: "INTERNSHIP_REPORT",
        title: isUnlockedByLecturer ? "Nhật ký thực tập nộp bổ sung từ sinh viên" : "Nhật ký thực tập mới từ sinh viên",
        message: `Sinh viên ${student.userId?.fullName || student.studentCode} đã ${isUnlockedByLecturer ? "nộp bổ sung" : "cập nhật và nộp"} nhật ký: "${report.title}".`,
        referenceId: report._id,
        referenceModel: "InternshipReport",
        link: "/lecturer/reports",
      });
    }
  }

  await report.save();

  return await InternshipReport.findById(report._id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "internshipId",
      populate: { path: "companyId", select: "name code" },
    });
};

// ====================
// 3. Sinh viên 2 xác nhận báo cáo (Đã loại bỏ trong luồng TTDN cá nhân)
// ====================
const confirmReportByStudent2 = async () => {
  throw new AppError("Chức năng xác nhận nhóm cho Thực tập Doanh nghiệp đã được loại bỏ", 400);
};

// ====================
// 4. Sinh viên xem danh sách báo cáo của mình (theo đúng học kỳ)
// ====================
const getReportsForStudent = async (userId, { academicTermId } = {}) => {
  const scope = await resolveStudentActiveTerm(academicTermId, { required: false });
  const student = await Student.findOne({ userId }).populate({
    path: "userId",
    select: "fullName email phone",
  });
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const internship = await Internship.findOne({
    $or: [{ studentId: student._id }, { secondStudentId: student._id }],
    ...termFilter(scope),
  })
    .sort({ createdAt: -1 })
    .populate("companyId")
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    });

  let reports = [];
  if (internship) {
    let termDoc = null;
    if (internship.academicTermId) {
      termDoc = await AcademicTerm.findById(
        internship.academicTermId._id || internship.academicTermId
      ).lean();
    }
    internship.reportCycle = resolveLecturerReportCycle(
      termDoc,
      internship.lecturerId,
      internship.reportCycle,
    );

    reports = await InternshipReport.find({
      internshipId: internship._id,
    })
      .sort({ weekNumber: 1, createdAt: -1 })
      .populate({
        path: "studentId",
        populate: { path: "userId", select: "fullName email phone" },
      })
      .populate({
        path: "secondStudentId",
        populate: { path: "userId", select: "fullName email phone" },
      })
      .populate({
        path: "internshipId",
        populate: [
          { path: "companyId", select: "name code address" },
          {
            path: "lecturerId",
            populate: { path: "userId", select: "fullName email phone" },
          },
        ],
      })
      .lean();
  }

  const isReadOnlyLocked = internship
    ? await checkInternshipReadOnlyForStudent(internship)
    : false;

  return {
    student,
    internship: internship || null,
    reports,
    isReadOnlyLocked,
  };
};

// ====================
// 5. Giảng viên lấy danh sách báo cáo của sinh viên được phân công
// ====================
const getReportsForLecturer = async (
  userId,
  { page = 1, limit = 10, search = "", status = "", reportType = "", fileCategory = "", academicTermId } = {},
) => {
  const scope = await resolveTargetTerm(academicTermId);
  const lecturer = await Lecturer.findOne({ userId }).populate({
    path: "userId",
    select: "fullName email phone",
  });
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  // Tìm tất cả hồ sơ thực tập do giảng viên này giám sát trong đúng học kỳ
  const supervisedInternships = await Internship.find({
    lecturerId: lecturer._id,
    ...termFilter(scope),
  }).select("_id studentId secondStudentId companyId");

  const internshipIds = supervisedInternships.map((i) => i._id);

  // Giảng viên có thể xem các báo cáo thuộc hồ sơ thực tập được phân công
  const query = {
    internshipId: { $in: internshipIds },
  };

  if (status && status.trim()) {
    const s = status.trim().toUpperCase();
    if (s === "SUBMITTED") {
      query.status = { $in: ["SUBMITTED", "LATE_SUBMITTED"] };
    } else if (s === "LATE_SUBMITTED") {
      query.status = "LATE_SUBMITTED";
    } else if (s === "UNSUBMITTED" || s === "DRAFT") {
      query.status = { $in: ["DRAFT", "WAITING_STUDENT_2"] };
    } else if (s === "APPROVED" || s === "PROCESSED") {
      query.status = { $in: ["APPROVED", "REVIEWING"] };
    } else if (s === "REJECTED" || s === "NEEDS_REVISION") {
      query.status = { $in: ["REJECTED", "NEEDS_REVISION"] };
    } else {
      query.status = status.trim();
    }
  } else {
    query.status = {
      $in: [
        "SUBMITTED",
        "LATE_SUBMITTED",
        "REVIEWING",
        "APPROVED",
        "REJECTED",
        "NEEDS_REVISION",
        "DRAFT",
        "WAITING_STUDENT_2",
      ],
    };
  }

  if (reportType && reportType.trim()) {
    query.reportType = reportType.trim();
  }

  const andConditions = [];

  // Lọc theo Phân loại tài liệu đính kèm (Metadata thực tế trong DB)
  if (fileCategory && fileCategory.trim()) {
    const cat = fileCategory.trim();
    if (cat === "Báo cáo thực tập") {
      andConditions.push({
        $or: [
          { reportType: "FINAL" },
          { "file.category": "Báo cáo thực tập" },
          { fileCategory: "Báo cáo thực tập" },
          { category: "Báo cáo thực tập" },
        ],
      });
    } else if (cat === "Báo cáo tuần") {
      andConditions.push({
        reportType: { $ne: "FINAL" },
        $or: [
          { "file.category": "Báo cáo tuần" },
          { fileCategory: "Báo cáo tuần" },
          { category: "Báo cáo tuần" },
          {
            reportType: "WEEKLY",
            $or: [
              { file: null },
              { "file.category": null },
              { "file.category": "Báo cáo tuần" },
              { "file.category": { $exists: false } },
              { "file.fileUrl": null },
            ],
          },
        ],
      });
    } else {
      andConditions.push({
        reportType: { $ne: "FINAL" },
        $or: [
          { "file.category": cat },
          { fileCategory: cat },
          { category: cat },
        ],
      });
    }
  }

  if (search && search.trim()) {
    const searchRegex = { $regex: escapeRegex(search.trim()), $options: "i" };
    const matchingUsers = await User.find({ fullName: searchRegex }).select("_id");
    const matchingStudents = await Student.find({
      $or: [
        { studentCode: searchRegex },
        { userId: { $in: matchingUsers.map((u) => u._id) } },
      ],
    }).select("_id");

    andConditions.push({
      $or: [
        { studentId: { $in: matchingStudents.map((s) => s._id) } },
        { secondStudentId: { $in: matchingStudents.map((s) => s._id) } },
        { title: searchRegex },
      ],
    });
  }

  if (andConditions.length > 0) {
    query.$and = andConditions;
  }

  const skip = (Number(page) - 1) * Number(limit);
  const total = await InternshipReport.countDocuments(query);

  const reports = await InternshipReport.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(Number(limit))
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "internshipId",
      populate: { path: "companyId", select: "name code" },
    })
    .lean();

  const formattedReports = reports.map((rep) => {
    if (rep.reportType === "FINAL") {
      return {
        ...rep,
        fileCategory: rep.fileCategory || "Báo cáo thực tập",
        file: rep.file
          ? {
              ...rep.file,
              category: rep.file.category || "Báo cáo thực tập",
            }
          : rep.file,
      };
    }
    return rep;
  });

  return {
    lecturer,
    data: formattedReports,
    pagination: {
      total,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(total / Number(limit)) || 1,
    },
  };
};

// ====================
// 6. TBM lấy danh sách tất cả báo cáo thực tập
// ====================
const getAllReportsForTbm = async ({
  page = 1,
  limit = 10,
  search = "",
  status = "",
  reportType = "",
  academicTermId,
} = {}) => {
  const scope = await resolveTargetTerm(academicTermId);
  const termInternships = await Internship.find({ ...termFilter(scope) }).select("_id").lean();
  const termInternshipIds = termInternships.map((i) => i._id);

  const query = {
    internshipId: { $in: termInternshipIds },
  };

  if (status && status.trim()) {
    query.status = status.trim();
  }

  if (reportType && reportType.trim()) {
    query.reportType = reportType.trim();
  }

  if (search && search.trim()) {
    const searchRegex = { $regex: escapeRegex(search.trim()), $options: "i" };
    const matchingUsers = await User.find({ fullName: searchRegex }).select("_id");
    const matchingStudents = await Student.find({
      $or: [
        { studentCode: searchRegex },
        { userId: { $in: matchingUsers.map((u) => u._id) } },
      ],
    }).select("_id");

    query.$or = [
      { studentId: { $in: matchingStudents.map((s) => s._id) } },
      { secondStudentId: { $in: matchingStudents.map((s) => s._id) } },
      { title: searchRegex },
    ];
  }

  const skip = (Number(page) - 1) * Number(limit);
  const total = await InternshipReport.countDocuments(query);

  const reports = await InternshipReport.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(Number(limit))
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "internshipId",
      populate: [
        { path: "companyId", select: "name code" },
        {
          path: "lecturerId",
          populate: { path: "userId", select: "fullName email" },
        },
      ],
    })
    .lean();

  return {
    data: reports,
    pagination: {
      total,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(total / Number(limit)) || 1,
    },
  };
};

// ====================
// 7. Lấy chi tiết báo cáo theo ID kèm kiểm tra quyền truy cập
// ====================
const getReportById = async (reportId, requestingUser) => {
  const report = await InternshipReport.findById(reportId)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "internshipId",
      populate: [
        { path: "companyId", select: "name code address email phone" },
        {
          path: "studentId",
          populate: { path: "userId", select: "fullName email phone" },
        },
        {
          path: "secondStudentId",
          populate: { path: "userId", select: "fullName email phone" },
        },
        {
          path: "lecturerId",
          populate: { path: "userId", select: "fullName email phone" },
        },
      ],
    });

  if (!report) {
    throw new AppError("Không tìm thấy nhật ký thực tập", 404);
  }

  // Kiểm tra quyền truy cập (hỗ trợ cả SV1 & SV2 trên Internship)
  if (requestingUser && requestingUser.role === "STUDENT") {
    const student = await Student.findOne({ userId: requestingUser.userId });
    const stuIdStr = student?._id?.toString();
    const s1Id = (report.internshipId?.studentId?._id || report.internshipId?.studentId || report.studentId?._id || report.studentId)?.toString();
    const s2Id = (report.internshipId?.secondStudentId?._id || report.internshipId?.secondStudentId || report.secondStudentId?._id || report.secondStudentId)?.toString();
    const isSV1 = Boolean(stuIdStr && s1Id === stuIdStr);
    const isSV2 = Boolean(stuIdStr && s2Id === stuIdStr);

    if (!student || (!isSV1 && !isSV2)) {
      throw new AppError("Bạn không có quyền xem nhật ký của nhóm sinh viên khác", 403);
    }
    await resolveStudentActiveTerm(report.internshipId?.academicTermId, { required: true });
  } else if (requestingUser && requestingUser.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId: requestingUser.userId });
    const internLecturerId = report.internshipId?.lecturerId?._id?.toString();

    if (!lecturer || internLecturerId !== lecturer._id.toString()) {
      throw new AppError(
        "Bạn không có quyền xem báo cáo của sinh viên do giảng viên khác hướng dẫn",
        403,
      );
    }

    // Giảng viên không thể xem báo cáo nếu chưa được xác nhận / nộp
    if (["DRAFT", "WAITING_STUDENT_2", "NEEDS_REVISION"].includes(report.status)) {
      throw new AppError(
        "Nhật ký tuần này chưa được hoàn tất quy trình xác nhận sinh viên và gửi cho Giảng viên",
        403,
      );
    }
  }

  if (report && report.reportType === "FINAL") {
    if (!report.fileCategory) report.fileCategory = "Báo cáo thực tập";
    if (report.file && !report.file.category) report.file.category = "Báo cáo thực tập";
  }

  return report;
};

// ====================
// 8. Giảng viên / TBM đánh giá báo cáo thực tập
// ====================
const reviewReport = async (
  reportId,
  requestingUser,
  { lecturerScore, lecturerComment, status },
) => {
  const report = await InternshipReport.findById(reportId).populate("internshipId");
  if (!report) {
    throw new AppError("Không tìm thấy báo cáo thực tập", 404);
  }

  // Kiểm tra nếu học kỳ đã kết thúc (CLOSED)
  const internship = report.internshipId;
  await assertDocTermWritable(internship, "đánh giá báo cáo thực tập");

  if (requestingUser.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId: requestingUser.userId });
    const internLecturerId = report.internshipId?.lecturerId?.toString();
    if (!lecturer || internLecturerId !== lecturer._id.toString()) {
      throw new AppError(
        "Bạn không có quyền chấm điểm báo cáo của sinh viên do giảng viên khác hướng dẫn",
        403,
      );
    }
  }

  if (!["APPROVED", "REJECTED", "REVIEWING"].includes(status)) {
    throw new AppError("Trạng thái đánh giá không hợp lệ (APPROVED, REJECTED, REVIEWING)", 400);
  }

  if (
    lecturerScore !== undefined &&
    lecturerScore !== null &&
    lecturerScore !== "" &&
    (Number(lecturerScore) < 0 || Number(lecturerScore) > 10)
  ) {
    throw new AppError("Điểm đánh giá phải nằm trong khoảng từ 0 đến 10", 400);
  }

  report.status = status;
  if (lecturerScore !== undefined && lecturerScore !== null && lecturerScore !== "") {
    report.lecturerScore = Number(lecturerScore);
  }
  if (lecturerComment !== undefined) {
    report.lecturerComment = lecturerComment ? lecturerComment.trim() : null;
  }
  report.reviewedAt = new Date();

  await report.save();

  // Đồng bộ trạng thái đánh giá sang InternshipDocument tương ứng
  try {
    if (report.internshipId) {
      const targetInternshipId = report.internshipId._id || report.internshipId;
      if (report.reportType === "FINAL") {
        await InternshipDocument.updateMany(
          {
            internshipId: targetInternshipId,
            documentType: "SUBMISSION",
            category: { $regex: /báo cáo/i },
          },
          {
            $set: {
              status,
              lecturerComment: report.lecturerComment || null,
              reviewedAt: report.reviewedAt,
            },
          },
        );
      } else if (report.file?.fileUrl) {
        await InternshipDocument.updateMany(
          {
            internshipId: targetInternshipId,
            documentType: "SUBMISSION",
            fileUrl: report.file.fileUrl,
          },
          {
            $set: {
              status,
              lecturerComment: report.lecturerComment || null,
              reviewedAt: report.reviewedAt,
            },
          },
        );
      }
    }
  } catch (syncErr) {
    console.warn("[reviewReport] Sync InternshipDocument error:", syncErr.message);
  }

  // Gửi thông báo cho sinh viên 1 & Student 2 (từ internship hoặc report)
  const notifyStudents = async () => {
    const rawIds = [
      report.internshipId?.studentId?._id || report.internshipId?.studentId || report.studentId?._id || report.studentId,
      report.internshipId?.secondStudentId?._id || report.internshipId?.secondStudentId || report.secondStudentId?._id || report.secondStudentId,
    ]
      .filter(Boolean)
      .map((id) => id.toString());
    const studentsToNotify = [...new Set(rawIds)];
    for (const sId of studentsToNotify) {
      const s = await Student.findById(sId).populate("userId");
      if (s?.userId?._id) {
        const notifLink =
          status === "REJECTED"
            ? "/student/internship/documents?tab=submissions"
            : "/student/reports";

        await notificationService.createNotification({
          recipientId: s.userId._id,
          type: "INTERNSHIP_REPORT",
          title: status === "APPROVED" ? "Nhật ký thực tập đã được duyệt" : status === "REJECTED" ? "Nhật ký thực tập cần chỉnh sửa" : "Nhật ký thực tập đang được đánh giá",
          message: status === "APPROVED"
            ? `Nhật ký "${report.title}" đã được Giảng viên đánh giá: ${report.lecturerScore !== null ? `${report.lecturerScore}/10` : "Đạt"}.`
            : status === "REJECTED"
            ? `Nhật ký "${report.title}" bị Giảng viên từ chối: ${report.lecturerComment || "Chưa đạt yêu cầu"}.`
            : `Nhật ký "${report.title}" đang được Giảng viên xem xét.`,
          referenceId: report._id,
          referenceModel: "InternshipReport",
          link: notifLink,
        });
      }
    }
  };
  notifyStudents().catch(() => {});

  return await InternshipReport.findById(report._id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "internshipId",
      populate: [
        { path: "companyId", select: "name code" },
        {
          path: "lecturerId",
          populate: { path: "userId", select: "fullName email" },
        },
      ],
    });
};

// ====================
// 9. Lấy toàn bộ báo cáo của một hồ sơ thực tập kèm kiểm tra quyền
// ====================
const getReportsByInternshipId = async (internshipId, requestingUser) => {
  const internship = await Internship.findById(internshipId)
    .populate("companyId")
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    });

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  // Kiểm tra quyền thực hiện
  if (requestingUser) {
    if (requestingUser.role === "STUDENT") {
      const student = await Student.findOne({ userId: requestingUser.userId });
      const isSV1 = internship.studentId?._id?.toString() === student?._id?.toString();
      const isSV2 = internship.secondStudentId?._id?.toString() === student?._id?.toString();

      if (!student || (!isSV1 && !isSV2)) {
        throw new AppError("Bạn không có quyền xem nhật ký của sinh viên khác", 403);
      }
      await resolveStudentActiveTerm(internship.academicTermId, { required: true });
    } else if (requestingUser.role === "LECTURER") {
      const lecturer = await Lecturer.findOne({ userId: requestingUser.userId });
      const internLecturerId = internship.lecturerId?._id?.toString();

      if (!lecturer || internLecturerId !== lecturer._id.toString()) {
        throw new AppError(
          "Bạn không có quyền xem nhật ký của sinh viên do giảng viên khác hướng dẫn",
          403,
        );
      }
    } else if (!["TBM", "ADMIN"].includes(requestingUser.role)) {
      throw new AppError("Bạn không có quyền truy cập nhật ký thực tập này", 403);
    }
  }

  const query = { internshipId };
  if (requestingUser && requestingUser.role === "LECTURER") {
    query.status = {
      $in: [
        "SUBMITTED",
        "LATE_SUBMITTED",
        "REVIEWING",
        "APPROVED",
        "REJECTED",
        "WAITING_STUDENT_2",
        "NEEDS_REVISION",
      ],
    };
  }

  const reports = await InternshipReport.find(query)
    .sort({ weekNumber: 1, createdAt: 1 })
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .lean();

  return {
    internship,
    reports,
  };
};

// ====================
// 10. Giảng viên hướng dẫn (GVHD) mở khóa tuần nhật ký thực tập đã khóa
// ====================
const unlockDiaryWeek = async ({ internshipId, weekNumber, requestingUser, reason }) => {
  const weekNum = Number(weekNumber);
  if (!weekNum || isNaN(weekNum) || weekNum < 1) {
    throw new AppError("Số tuần thực tập không hợp lệ", 400);
  }

  const internship = await Internship.findById(internshipId)
    .populate({ path: "studentId", populate: { path: "userId", select: "fullName email studentCode code" } })
    .populate({ path: "secondStudentId", populate: { path: "userId", select: "fullName email studentCode code" } })
    .populate({ path: "lecturerId", populate: { path: "userId", select: "fullName email code" } });

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  await assertDocTermWritable(internship, "mở khóa tuần nhật ký thực tập");

  // 1. Phân quyền: Chỉ GVHD được phân công giám sát sinh viên này mới được phép mở khóa
  if (requestingUser.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId: requestingUser.userId });
    if (!lecturer || !internship.lecturerId || internship.lecturerId._id.toString() !== lecturer._id.toString()) {
      throw new AppError("Bạn không có quyền mở khóa nhật ký của sinh viên không do bạn hướng dẫn", 403);
    }
  } else if (!["TBM", "ADMIN"].includes(requestingUser.role)) {
    throw new AppError("Chỉ Giảng viên hướng dẫn mới có quyền mở khóa tuần nhật ký", 403);
  }

  // 2. Kiểm tra tính hợp lệ của tuần
  const totalWeeks = getInternshipTotalWeeks(internship);
  if (weekNum > totalWeeks) {
    throw new AppError(`Số tuần (${weekNum}) vượt quá tổng thời lượng thực tập (${totalWeeks} tuần)`, 400);
  }

  // 3. Cập nhật mảng unlockedWeeks trong Internship
  if (!internship.unlockedWeeks) {
    internship.unlockedWeeks = [];
  }

  const existingEntryIndex = internship.unlockedWeeks.findIndex(
    (uw) => uw.weekNumber === weekNum && (!uw.relockedAt || uw.status === "UNLOCKED")
  );

  const now = new Date();
  if (existingEntryIndex >= 0) {
    internship.unlockedWeeks[existingEntryIndex].unlockedAt = now;
    internship.unlockedWeeks[existingEntryIndex].unlockedBy = requestingUser.userId;
    internship.unlockedWeeks[existingEntryIndex].status = "UNLOCKED";
    internship.unlockedWeeks[existingEntryIndex].relockedAt = null;
    internship.unlockedWeeks[existingEntryIndex].relockedBy = null;
    if (reason) internship.unlockedWeeks[existingEntryIndex].reason = reason;
  } else {
    internship.unlockedWeeks.push({
      weekNumber: weekNum,
      unlockedAt: now,
      unlockedBy: requestingUser.userId,
      reason: reason || "GVHD mở khóa cho phép sinh viên nộp bổ sung",
      status: "UNLOCKED",
    });
  }

  await internship.save();

  // 4. Ghi Audit Log hoạt động
  const studentUser = internship.studentId?.userId;
  await logActivity(null, {
    userId: requestingUser.userId,
    role: requestingUser.role,
    action: "INTERNSHIP_DIARY_UNLOCKED",
    module: "INTERNSHIP",
    description: `GVHD đã mở khóa tuần ${weekNum} cho sinh viên ${studentUser?.fullName || internship.studentId?.studentCode} (MSSV: ${internship.studentId?.studentCode}). Lý do: ${reason || "Nộp bổ sung do trễ hạn"}.`,
    targetId: internship._id,
    targetModel: "Internship",
    status: "SUCCESS",
  });

  // 5. Gửi thông báo đến sinh viên (cả SV1 và SV2 nếu có)
  const unlockRecipients = [internship.studentId?.userId?._id, internship.secondStudentId?.userId?._id]
    .filter(Boolean)
    .map((id) => id.toString());
  for (const recipientId of [...new Set(unlockRecipients)]) {
    await notificationService.createNotification({
      recipientId,
      type: "INTERNSHIP_REPORT",
      title: `Nhật ký Tuần ${weekNum} đã được GVHD mở khóa`,
      message: `Giảng viên hướng dẫn đã mở khóa tuần ${weekNum}. Bạn có thể tiến hành viết và nộp bổ sung nhật ký thực tập ngay bây giờ.`,
      referenceId: internship._id,
      referenceModel: "Internship",
      link: "/student/reports",
    });
  }

  return {
    success: true,
    message: `Đã mở khóa tuần ${weekNum} thành công cho sinh viên`,
    weekNumber: weekNum,
    unlockedWeeks: internship.unlockedWeeks,
  };
};

// ====================
// 11. Giảng viên hướng dẫn (GVHD) khóa lại tuần nhật ký
// ====================
const relockDiaryWeek = async ({ internshipId, weekNumber, requestingUser, reason }) => {
  const weekNum = Number(weekNumber);
  if (!weekNum || isNaN(weekNum) || weekNum < 1) {
    throw new AppError("Số tuần thực tập không hợp lệ", 400);
  }

  const internship = await Internship.findById(internshipId)
    .populate({ path: "studentId", populate: { path: "userId", select: "fullName email studentCode code" } })
    .populate({ path: "lecturerId", populate: { path: "userId", select: "fullName email code" } });

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  await assertDocTermWritable(internship, "khóa lại tuần nhật ký thực tập");

  if (requestingUser.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId: requestingUser.userId });
    if (!lecturer || !internship.lecturerId || internship.lecturerId._id.toString() !== lecturer._id.toString()) {
      throw new AppError("Bạn không có quyền khóa nhật ký của sinh viên không do bạn hướng dẫn", 403);
    }
  } else if (!["TBM", "ADMIN"].includes(requestingUser.role)) {
    throw new AppError("Chỉ Giảng viên hướng dẫn mới có quyền khóa tuần nhật ký", 403);
  }

  const now = new Date();
  let updated = false;
  if (internship.unlockedWeeks && internship.unlockedWeeks.length > 0) {
    internship.unlockedWeeks.forEach((uw) => {
      if (uw.weekNumber === weekNum && (!uw.relockedAt || uw.status === "UNLOCKED")) {
        uw.relockedAt = now;
        uw.relockedBy = requestingUser.userId;
        uw.status = "RELOCKED";
        updated = true;
      }
    });
  }

  if (updated) {
    await internship.save();

    await logActivity(null, {
      userId: requestingUser.userId,
      role: requestingUser.role,
      action: "INTERNSHIP_DIARY_RELOCKED",
      module: "INTERNSHIP",
      description: `GVHD đã khóa lại tuần ${weekNum} đối với sinh viên ${internship.studentId?.userId?.fullName || internship.studentId?.studentCode}.`,
      targetId: internship._id,
      targetModel: "Internship",
      status: "SUCCESS",
    });
  }

  return {
    success: true,
    message: `Đã khóa lại tuần ${weekNum} thành công`,
    weekNumber: weekNum,
    unlockedWeeks: internship.unlockedWeeks,
  };
};

export default {
  createReport,
  updateReport,
  confirmReportByStudent2,
  getReportsForStudent,
  getReportsForLecturer,
  getAllReportsForTbm,
  getReportById,
  reviewReport,
  getReportsByInternshipId,
  unlockDiaryWeek,
  relockDiaryWeek,
};

