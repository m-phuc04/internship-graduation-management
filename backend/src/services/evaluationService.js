import mongoose from "mongoose";
import Evaluation from "../models/Evaluation.js";
import Internship from "../models/Internship.js";
import Company from "../models/Company.js";
import Lecturer from "../models/Lecturer.js";
import Student from "../models/Student.js";
import User from "../models/User.js";
import AcademicTerm from "../models/AcademicTerm.js";
import InternshipReport from "../models/InternshipReport.js";
import InternshipDocument from "../models/InternshipDocument.js";
import Log from "../models/Log.js";
import AppError from "../utils/AppError.js";
import { escapeRegex } from "../utils/regexUtils.js";
import { resolveTargetTerm, resolveStudentActiveTerm, termFilter, sameTerm } from "../utils/termGuard.js";
import { sanitizeInternshipEvaluationForStudent } from "../utils/scoreSanitizer.js";
import notificationService from "./notificationService.js";
import {
  checkInternshipDiaryCompletion,
  resolveLecturerReportCycle,
} from "../utils/internshipDateUtils.js";
import { startOfDayVN, endOfDayVN } from "../utils/vnDateUtils.js";
import {
  INTERNSHIP_PASS_SCORE,
  evaluateInternshipRecordOutcome,
} from "./eligibilityService.js";

// ====================
// Hàm bổ trợ: Xác định học kỳ cho hồ sơ thực tập
// ====================
export const resolveAcademicTermForInternship = async (internship, explicitTermId = null) => {
  let term = null;
  if (internship?.academicTermId) {
    if (internship.academicTermId.internship !== undefined || internship.academicTermId.name) {
      term = internship.academicTermId;
    } else {
      term = await AcademicTerm.findById(internship.academicTermId).lean();
    }
  }
  if (!term && explicitTermId && explicitTermId !== "ALL") {
    term = await AcademicTerm.findById(explicitTermId).lean();
  }
  if (!term) {
    // Không fallback sang học kỳ ACTIVE/mới nhất: hồ sơ thiếu học kỳ ⇒ từ chối.
    throw new AppError(
      "Hồ sơ thực tập chưa được gắn với học kỳ nào nên không thể thực hiện thao tác này.",
      400,
      "TERM_MISSING",
    );
  }
  return term;
};

// ====================
// Hàm bổ trợ: Kiểm tra khoảng thời gian chấm điểm TTDN của Giảng viên Giám sát
// ====================
export const validateInternshipGradingWindow = (term, checkDate = new Date()) => {
  if (!term) {
    throw new AppError("Không tìm thấy thông tin học kỳ để kiểm tra thời gian chấm điểm.", 400);
  }
  if (term.status === "CLOSED") {
    throw new AppError("Học kỳ đã kết thúc (CLOSED). Không thể chấm điểm thực tập.", 403, "TERM_CLOSED");
  }
  const internshipCfg = term.internship || {};
  const startRaw = internshipCfg.gradingStart;
  const endRaw = internshipCfg.gradingEnd;

  // 1. TBM chưa cấu hình đủ ngày bắt đầu và hạn chót
  if (!startRaw || !endRaw) {
    throw new AppError("TBM chưa cấu hình thời gian chấm điểm", 400);
  }

  const extractDateStr = (raw) => {
    if (!raw) return null;
    if (typeof raw === "string") {
      const match = raw.match(/^\d{4}-\d{2}-\d{2}/);
      if (match) return match[0];
    }
    const d = new Date(raw);
    if (isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(d);
  };

  const startDateStr = extractDateStr(startRaw);
  const endDateStr = extractDateStr(endRaw);

  if (!startDateStr || !endDateStr) {
    throw new AppError("Cấu hình thời gian chấm điểm không hợp lệ", 400);
  }

  const start = new Date(`${startDateStr}T00:00:00+07:00`);
  const end = new Date(`${endDateStr}T23:59:59.999+07:00`);

  // 2. Cấu hình ngày không hợp lệ hoặc ngày bắt đầu sau hạn chót
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) {
    throw new AppError("Cấu hình thời gian chấm điểm không hợp lệ", 400);
  }

  const now = checkDate instanceof Date ? checkDate : new Date(checkDate);

  const formatDateStr = (d) =>
    new Intl.DateTimeFormat("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "Asia/Ho_Chi_Minh",
    }).format(d);

  // 3. Chưa đến ngày bắt đầu
  if (now.getTime() < start.getTime()) {
    throw new AppError(`Chưa đến thời gian chấm điểm (Mở từ ngày ${formatDateStr(start)})`, 400);
  }

  // 4. Đã quá hạn chấm điểm
  if (now.getTime() > end.getTime()) {
    throw new AppError(`Đã hết hạn chấm điểm (Hạn chót: ${formatDateStr(end)})`, 400);
  }

  return { allowed: true };
};

// ====================
// Hàm bổ trợ: Tính toán kết quả đánh giá TTDN (PASS / FAIL / IN_PROGRESS / NOT_OPEN)
// ====================
export const computeInternshipEvaluationResult = (internship, evaluation, term, checkDate = new Date()) => {
  const now = checkDate instanceof Date ? checkDate : new Date(checkDate);
  const internshipCfg = term?.internship || {};
  const startRaw =
    internshipCfg.evaluationStartDate ||
    internshipCfg.evaluationStart ||
    internshipCfg.gradingStart ||
    internshipCfg.reportStart;
  const endRaw =
    internshipCfg.evaluationEndDate ||
    internshipCfg.evaluationEnd ||
    internshipCfg.evaluationDeadline ||
    internshipCfg.gradingEnd ||
    internshipCfg.reportDeadline;

  const startDate = startRaw ? startOfDayVN(startRaw) : null;
  const endDate = endRaw ? endOfDayVN(endRaw) : null;

  // Xác định kết quả đánh giá cuối cùng theo ngưỡng đạt >= 5.0 (chỉ tính điểm đã xác nhận/chốt)
  const recordOutcome = evaluateInternshipRecordOutcome(internship, evaluation);
  const hasScore = Boolean(
    evaluation &&
    evaluation.score !== null &&
    evaluation.score !== undefined &&
    !isNaN(Number(evaluation.score))
  );
  const hasFinalScore = recordOutcome.isFinalized;
  const hasValidScore = hasFinalScore;

  const isExpired = Boolean(endDate && now > endDate);
  const isNotOpen = Boolean(startDate && now < startDate);

  let result = "IN_PROGRESS";
  let isPass = false;
  let isFail = false;

  if (recordOutcome.outcome === "PASS") {
    // QUY TẮC: Điểm cuối cùng đã chốt >= 5.0 -> ĐẠT
    result = "PASS";
    isPass = true;
  } else if (recordOutcome.outcome === "FAIL") {
    // QUY TẮC: Điểm cuối cùng đã chốt < 5.0 -> KHÔNG ĐẠT
    result = "FAIL";
    isFail = true;
  } else if (isNotOpen) {
    result = "NOT_OPEN";
  } else {
    // Không tự động đánh rớt (FAIL) khi hết học kỳ / quá hạn mà chưa có điểm cuối cùng
    result = hasScore ? "PENDING" : "IN_PROGRESS";
  }

  return {
    result,
    isPass,
    isFail,
    hasScore,
    hasFinalScore,
    hasValidScore,
    passThreshold: INTERNSHIP_PASS_SCORE,
    isExpired,
    isNotOpen,
    startDate,
    endDate,
  };
};

// ====================
// Lấy thông tin đánh giá theo ID kèm kiểm tra phân quyền
// ====================
const getEvaluationById = async (evaluationId, requestingUser) => {
  const evaluation = await Evaluation.findById(evaluationId);
  if (!evaluation) {
    throw new AppError("Không tìm thấy phiếu đánh giá", 404);
  }

  const internship = await Internship.findById(evaluation.targetId)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId")
    .populate({
      path: "lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    });

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập tương ứng", 404);
  }

  // Kiểm soát quyền truy cập
  if (requestingUser.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId: requestingUser.userId });
    if (
      !lecturer ||
      !internship.lecturerId ||
      internship.lecturerId._id.toString() !== lecturer._id.toString()
    ) {
      throw new AppError(
        "Bạn không có quyền xem đánh giá của sinh viên do giảng viên khác hướng dẫn",
        403,
      );
    }
  } else if (requestingUser.role === "STUDENT") {
    const student = await Student.findOne({ userId: requestingUser.userId });
    const isSV1 = internship.studentId?._id?.toString() === student?._id?.toString();
    const isSV2 =
      internship.secondStudentId &&
      (internship.secondStudentId?._id?.toString() || internship.secondStudentId?.toString()) ===
        student?._id?.toString();
    if (!student || (!isSV1 && !isSV2)) {
      throw new AppError("Bạn không có quyền xem đánh giá của sinh viên khác", 403);
    }
    // Cho phép sinh viên xem kết quả đã công bố của chính mình (kể cả hồ sơ thuộc học kỳ cũ).
    // Nếu chưa công bố, vẫn kiểm tra điều kiện học kỳ hiện tại và ẩn điểm qua scoreSanitizer.
    const isPublishedForStudent = Boolean(
      (evaluation.scorePublishStatus === "PUBLISHED" || evaluation.isScorePublished || internship.isScorePublished) &&
      evaluation.scorePublishStatus !== "HIDDEN" &&
      internship.scorePublishStatus !== "HIDDEN",
    );
    if (!isPublishedForStudent) {
      await resolveStudentActiveTerm(internship.academicTermId, { required: true });
    }
  }

  return {
    evaluation:
      requestingUser.role === "STUDENT"
        ? sanitizeInternshipEvaluationForStudent(evaluation, internship)
        : evaluation,
    internship,
  };
};

// ====================
// Giảng viên lấy danh sách đánh giá của sinh viên đang giám sát
// ====================
const getEvaluationsForLecturer = async (
  userId,
  { page = 1, limit = 10, search = "", academicTermId } = {},
) => {
  const scope = await resolveTargetTerm(academicTermId, {
    allowAll: true,
    userRole: "LECTURER",
    allowedAllRoles: ["ADMIN", "TBM", "LECTURER"],
  });
  const lecturer = await Lecturer.findOne({ userId });
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const internQuery = {
    lecturerId: lecturer._id,
    ...termFilter(scope),
  };

  if (typeof search === "string" && search.trim()) {
    const searchRegex = { $regex: escapeRegex(search.trim()), $options: "i" };
    const [matchingUsers, matchingCompanies] = await Promise.all([
      User.find({ fullName: searchRegex }).select("_id").lean(),
      Company.find({ name: searchRegex }).select("_id").lean(),
    ]);
    const matchingStudents = await Student.find({
      $or: [
        { studentCode: searchRegex },
        { userId: { $in: matchingUsers.map((u) => u._id) } },
      ],
    })
      .select("_id")
      .lean();

    internQuery.$or = [
      { studentId: { $in: matchingStudents.map((s) => s._id) } },
      { companyId: { $in: matchingCompanies.map((c) => c._id) } },
      { position: searchRegex },
    ];
  }

  const internships = await Internship.find(internQuery).select("_id").lean();
  const internshipIds = internships.map((i) => i._id);

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.max(1, parseInt(limit, 10) || 10);
  const skip = (pageNum - 1) * limitNum;

  const evalQuery = {
    evaluationType: "INTERNSHIP",
    targetId: { $in: internshipIds },
  };

  const [total, evaluations] = await Promise.all([
    Evaluation.countDocuments(evalQuery),
    Evaluation.find(evalQuery)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .populate({
        path: "targetId",
        model: "Internship",
        populate: [
          {
            path: "studentId",
            populate: { path: "userId", select: "fullName email phone" },
          },
          { path: "companyId", select: "name code address phone" },
        ],
      })
      .lean(),
  ]);

  return {
    data: evaluations,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum) || 1,
    },
  };
};

// ====================
// Hàm bổ trợ: Nguồn chân lý thống nhất cho trạng thái phiếu đánh giá & trạng thái công bố điểm TTDN
// Quy tắc:
// - Không dựa vào điểm số hay kết quả Đạt/Không đạt để xác định trạng thái công bố.
// - Không tự động chuyển DRAFT thành CONFIRMED khi phát hiện dữ liệu lịch sử bất thường;
//   thay vào đó gắn cờ isStatusInconsistent để UI hiển thị cảnh báo rõ ràng.
// ====================
export const deriveInternshipEvaluationStatus = (intern, ev) => {
  const isHidden =
    intern?.scorePublishStatus === "HIDDEN" || ev?.scorePublishStatus === "HIDDEN";
  const isPublished =
    !isHidden &&
    Boolean(
      intern?.scorePublishStatus === "PUBLISHED" ||
        ev?.scorePublishStatus === "PUBLISHED" ||
        intern?.isScorePublished ||
        ev?.isScorePublished,
    );
  const scorePublishStatus = isHidden
    ? "HIDDEN"
    : isPublished
      ? "PUBLISHED"
      : "UNPUBLISHED";

  const hasScore = Boolean(
    ev &&
      ev.score !== null &&
      ev.score !== undefined &&
      !isNaN(Number(ev.score)),
  );

  const rawEvaluationStatus = ev ? ev.status || "DRAFT" : "UNASSESSED";

  // Dữ liệu bất thường (lịch sử): đã công bố hoặc đã ẩn (từng công bố) nhưng Evaluation.status chưa ở CONFIRMED
  const isStatusInconsistent = Boolean(
    ev && (isPublished || isHidden) && rawEvaluationStatus !== "CONFIRMED",
  );

  const statusInconsistencyReason = isStatusInconsistent
    ? `Dữ liệu lịch sử chưa đồng bộ: hồ sơ đang ở trạng thái "${
        isHidden ? "Đã ẩn điểm" : "Đã công bố điểm"
      }" nhưng trạng thái phiếu đánh giá gốc trong cơ sở dữ liệu vẫn là "${rawEvaluationStatus}".`
    : null;

  // Điểm nháp thực sự: có phiếu đánh giá ở trạng thái DRAFT và chưa từng công bố / không bị ẩn
  const isDraftScore = Boolean(
    ev &&
      scorePublishStatus === "UNPUBLISHED" &&
      rawEvaluationStatus === "DRAFT",
  );

  const effectiveEvaluationStatus = !ev
    ? "UNASSESSED"
    : isStatusInconsistent
      ? "INCONSISTENT"
      : rawEvaluationStatus;

  return {
    isHidden,
    isPublished,
    scorePublishStatus,
    hasScore,
    rawEvaluationStatus,
    effectiveEvaluationStatus,
    isDraftScore,
    isStatusInconsistent,
    statusInconsistencyReason,
  };
};

// ====================
// TBM lấy danh sách đánh giá toàn khoa theo học kỳ
// ====================
const getAllEvaluationsForTbm = async ({
  page = 1,
  limit = 10,
  search = "",
  status = "",
  academicTermId,
} = {}) => {
  const scope = await resolveTargetTerm(academicTermId, {
    allowAll: true,
    userRole: "TBM",
    allowedAllRoles: ["ADMIN", "TBM"],
  });
  const activeStatuses = ["APPROVED", "INTERNING", "PENDING_SUPERVISOR_ACCEPTANCE", "COMPLETED"];
  const andConditions = [
    { status: { $in: activeStatuses } },
    termFilter(scope),
  ];

  if (typeof search === "string" && search.trim()) {
    const searchRegex = { $regex: escapeRegex(search.trim()), $options: "i" };
    const [matchingUsers, matchingCompanies] = await Promise.all([
      User.find({ fullName: searchRegex }).select("_id").lean(),
      Company.find({ name: searchRegex }).select("_id").lean(),
    ]);
    const matchingStudents = await Student.find({
      $or: [
        { studentCode: searchRegex },
        { userId: { $in: matchingUsers.map((u) => u._id) } },
      ],
    })
      .select("_id")
      .lean();

    andConditions.push({
      $or: [
        { studentId: { $in: matchingStudents.map((s) => s._id) } },
        { companyId: { $in: matchingCompanies.map((c) => c._id) } },
        { position: searchRegex },
      ],
    });
  }

  // Đưa bộ lọc status vào MongoDB query TRƯỚC skip/limit để total & totalPages chính xác (BUG-020)
  // Dùng chung deriveInternshipEvaluationStatus với bản ghi Evaluation mới nhất của từng Internship
  const trimmedStatus = status && typeof status === "string" ? status.trim() : "";
  if (trimmedStatus && trimmedStatus !== "ALL") {
    const baseInternships = await Internship.find({ $and: andConditions })
      .select("_id isScorePublished scorePublishStatus")
      .lean();
    const baseIds = baseInternships.map((d) => d._id);

    const baseEvals =
      baseIds.length > 0
        ? await Evaluation.find({
            evaluationType: "INTERNSHIP",
            targetId: { $in: baseIds },
          })
            .select("targetId status score isScorePublished scorePublishStatus createdAt")
            .sort({ createdAt: -1 })
            .lean()
        : [];

    const latestEvalByTarget = new Map();
    for (const ev of baseEvals) {
      const key = ev.targetId.toString();
      if (!latestEvalByTarget.has(key)) {
        latestEvalByTarget.set(key, ev);
      }
    }

    const matchedIds = [];
    for (const intern of baseInternships) {
      const latestEv = latestEvalByTarget.get(intern._id.toString()) || null;
      const derived = deriveInternshipEvaluationStatus(intern, latestEv);

      let isMatch = false;
      if (trimmedStatus === "PUBLISHED") {
        isMatch = derived.scorePublishStatus === "PUBLISHED";
      } else if (trimmedStatus === "HIDDEN") {
        isMatch = derived.scorePublishStatus === "HIDDEN";
      } else if (trimmedStatus === "UNPUBLISHED") {
        isMatch = derived.scorePublishStatus === "UNPUBLISHED";
      } else if (trimmedStatus === "DRAFT") {
        // Chỉ khớp hồ sơ thực sự ở trạng thái nháp (chưa công bố và không bị ẩn)
        isMatch = derived.isDraftScore;
      } else if (trimmedStatus === "SUBMITTED") {
        // Bộ lọc "Đã có điểm": hồ sơ có điểm đánh giá hợp lệ
        isMatch = derived.hasScore;
      } else if (trimmedStatus === "UNASSESSED") {
        // Bộ lọc "Chưa có điểm": hồ sơ chưa có phiếu hoặc chưa có điểm hợp lệ
        isMatch = !derived.hasScore;
      } else if (trimmedStatus === "INCONSISTENT") {
        isMatch = derived.isStatusInconsistent;
      } else {
        isMatch = Boolean(latestEv && latestEv.status === trimmedStatus);
      }

      if (isMatch) {
        matchedIds.push(intern._id);
      }
    }

    andConditions.push({ _id: { $in: matchedIds } });
  }

  const query = { $and: andConditions };
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.max(1, parseInt(limit, 10) || 10);
  const skip = (pageNum - 1) * limitNum;
  const total = await Internship.countDocuments(query);

  const internships = await Internship.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limitNum)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId")
    .populate({
      path: "lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("academicTermId")
    .populate("publishHistory.performedBy", "fullName email")
    .lean();

  const internshipIds = internships.map((i) => i._id);
  const evaluations = await Evaluation.find({
    evaluationType: "INTERNSHIP",
    targetId: { $in: internshipIds },
  })
    .populate("publishHistory.performedBy", "fullName email role")
    .populate("editHistory.editedBy", "fullName email role")
    .populate("publishedBy", "fullName email role")
    .populate("lastEditedBy", "fullName email role")
    .sort({ createdAt: -1 })
    .lean();

  const evalMap = new Map();
  evaluations.forEach((ev) => {
    if (!evalMap.has(ev.targetId.toString())) {
      evalMap.set(ev.targetId.toString(), ev);
    }
  });

  const enriched = internships.map((intern) => {
    const ev = evalMap.get(intern._id.toString());
    const evalResult = computeInternshipEvaluationResult(intern, ev, intern.academicTermId);
    const derived = deriveInternshipEvaluationStatus(intern, ev);

    const publishHistory = (intern.publishHistory && intern.publishHistory.length > 0)
      ? intern.publishHistory
      : (ev?.publishHistory || []);

    return {
      ...intern,
      evaluation: ev || null,
      evaluationStatus: derived.rawEvaluationStatus,
      effectiveEvaluationStatus: derived.effectiveEvaluationStatus,
      isDraftScore: derived.isDraftScore,
      isStatusInconsistent: derived.isStatusInconsistent,
      statusInconsistencyReason: derived.statusInconsistencyReason,
      isScorePublished: derived.isPublished,
      scorePublishStatus: derived.scorePublishStatus,
      publishHistory,
      scorePublishedAt: intern.scorePublishedAt || ev?.publishedAt || null,
      evaluationResult: evalResult.result,
      isPass: evalResult.isPass,
      isFail: evalResult.isFail,
      hasValidScore: evalResult.hasValidScore,
      isExpired: evalResult.isExpired,
      isNotOpen: evalResult.isNotOpen,
      evaluationStartDate: evalResult.startDate,
      evaluationEndDate: evalResult.endDate,
    };
  });

  return {
    data: enriched,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum) || 1,
    },
  };
};

// ==========================================
// TBM: Xóa kết quả đánh giá
// ==========================================
// ==========================================
// TBM: Xóa kết quả đánh giá thực tập
// ==========================================
const tbmDeleteEvaluation = async (targetIdOrEvalId) => {
  if (!targetIdOrEvalId) {
    throw new AppError("ID kết quả đánh giá hoặc hồ sơ thực tập là bắt buộc", 400);
  }

  // Tìm phiếu đánh giá theo _id hoặc targetId (internshipId)
  let evaluation = null;
  if (mongoose.Types.ObjectId.isValid(targetIdOrEvalId)) {
    evaluation = await Evaluation.findOne({
      $or: [
        { _id: targetIdOrEvalId },
        { targetId: targetIdOrEvalId, evaluationType: "INTERNSHIP" },
      ],
    }).sort({ createdAt: -1 });
  }

  if (!evaluation) {
    throw new AppError("Không tìm thấy kết quả đánh giá để xóa.", 404);
  }

  const internshipId = evaluation.targetId;

  const internship = await Internship.findById(internshipId);
  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập của kết quả đánh giá.", 404);
  }
  await resolveAcademicTermForInternship(internship);

  if (
    internship.status === "COMPLETED" ||
    internship.isScorePublished ||
    internship.scorePublishStatus === "PUBLISHED" ||
    evaluation.isScorePublished ||
    evaluation.scorePublishStatus === "PUBLISHED"
  ) {
    throw new AppError(
      "Phiếu đánh giá đã được xác nhận/công bố và bị khóa, không thể xóa.",
      400,
    );
  }

  // Xóa phiếu đánh giá
  await Evaluation.findByIdAndDelete(evaluation._id);

  // Gỡ liên kết evaluation ở hồ sơ thực tập nếu đang trỏ tới phiếu này
  if (internship) {
    if (String(internship.evaluation) === String(evaluation._id)) {
      internship.evaluation = null;
      await internship.save();
    }
  }

  return {
    message: "Đã xóa kết quả đánh giá của sinh viên thành công.",
    deletedEvaluationId: evaluation._id,
    internshipId,
  };
};

// ==========================================
// Helper: Xác định sinh viên mục tiêu (SV1 / SV2) trong hồ sơ TTDN
// ==========================================
const resolveInternshipTargetStudent = (internship, { studentId = null, studentIndex = null } = {}) => {
  const sv1Id = internship.studentId?._id
    ? internship.studentId._id.toString()
    : internship.studentId?.toString() || null;
  const sv2Id = internship.secondStudentId?._id
    ? internship.secondStudentId._id.toString()
    : internship.secondStudentId?.toString() || null;

  if (studentId) {
    const targetStr = String(studentId);
    if (sv1Id && targetStr === sv1Id) {
      return { studentIndex: 1, studentId: sv1Id };
    }
    if (sv2Id && targetStr === sv2Id) {
      return { studentIndex: 2, studentId: sv2Id };
    }
    throw new AppError("Sinh viên được chọn không thuộc hồ sơ thực tập này.", 400, "STUDENT_NOT_IN_RECORD");
  }

  if (studentIndex !== null && studentIndex !== undefined && studentIndex !== "") {
    const idx = Number(studentIndex);
    if (idx === 2) {
      if (!sv2Id) {
        throw new AppError("Hồ sơ thực tập này không có sinh viên 2.", 400, "SECOND_STUDENT_NOT_FOUND");
      }
      return { studentIndex: 2, studentId: sv2Id };
    }
    if (idx === 1) {
      return { studentIndex: 1, studentId: sv1Id };
    }
    throw new AppError("Chỉ số sinh viên không hợp lệ (chỉ hỗ trợ 1 hoặc 2).", 400);
  }

  return { studentIndex: 1, studentId: sv1Id };
};

// ==========================================
// TBM: Nhập và lưu điểm nháp Thực tập Doanh nghiệp (Hỗ trợ mọi học kỳ kể cả kỳ cũ)
// ==========================================
const gradeInternshipByTbm = async ({
  internshipId,
  tbmUserId,
  lecturerUserId,
  requestingUser,
  academicTermId = null,
  studentId = null,
  studentIndex = null,
  score,
  comments,
  criteria,
}) => {
  const actorUserId = tbmUserId || lecturerUserId || requestingUser?.userId || requestingUser?._id;
  const actorRole = requestingUser?.role;

  // Chỉ TBM và LECTURER (GVGS được phân công) mới được nhập/cập nhật điểm nháp TTDN
  if (!["TBM", "LECTURER"].includes(actorRole)) {
    throw new AppError(
      "Chỉ Trưởng bộ môn (TBM) hoặc Giảng viên Giám sát được phân công mới có quyền nhập điểm Thực tập doanh nghiệp.",
      403,
      "FORBIDDEN_GRADING_ROLE",
    );
  }

  if (!internshipId) {
    throw new AppError("Mã hồ sơ thực tập là bắt buộc", 400);
  }

  if (score === undefined || score === null || score === "") {
    throw new AppError("Điểm đánh giá là bắt buộc và phải là số từ 0 đến 10", 400);
  }

  const numericScore = Number(score);
  if (isNaN(numericScore) || numericScore < 0 || numericScore > 10) {
    throw new AppError("Điểm đánh giá phải là số từ 0 đến 10", 400);
  }

  const actorUser = await User.findById(actorUserId).select("fullName email phone role").lean();
  if (!actorUser || !["TBM", "LECTURER"].includes(actorUser.role) || actorUser.role !== actorRole) {
    throw new AppError(
      "Tài khoản thực hiện không có quyền nhập điểm Thực tập doanh nghiệp.",
      403,
      "FORBIDDEN_GRADING_ROLE",
    );
  }

  const internship = await Internship.findById(internshipId)
    .populate("studentId")
    .populate("secondStudentId")
    .populate("companyId");

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  // Kiểm tra hồ sơ gắn đúng học kỳ (TBM cho phép học kỳ cũ/CLOSED; LECTURER kiểm tra riêng bên dưới)
  const term = await resolveAcademicTermForInternship(internship);
  if (academicTermId && !sameTerm(internship.academicTermId, academicTermId)) {
    throw new AppError("Hồ sơ thực tập không thuộc học kỳ đã chọn.", 400, "TERM_MISMATCH");
  }

  // Kiểm tra quyền giám sát & điều kiện chấm điểm đối với Giảng viên Giám sát (LECTURER)
  if (actorRole === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId: actorUser._id }).select("_id").lean();
    const assignedLecturerId = internship.lecturerId?._id
      ? internship.lecturerId._id.toString()
      : internship.lecturerId?.toString() || null;

    if (!lecturer || !assignedLecturerId || assignedLecturerId !== lecturer._id.toString()) {
      throw new AppError(
        "Bạn không phải Giảng viên Giám sát được phân công cho hồ sơ thực tập này.",
        403,
        "FORBIDDEN_NOT_ASSIGNED_LECTURER",
      );
    }
  }

  // Kiểm tra trạng thái hồ sơ có cho phép đánh giá không
  if (["CANCELLED", "REJECTED", "PENDING"].includes(internship.status)) {
    throw new AppError(
      `Hồ sơ đang ở trạng thái "${internship.status}", không cho phép nhập điểm đánh giá.`,
      400,
      "INVALID_INTERNSHIP_STATUS",
    );
  }

  if (actorRole === "LECTURER") {
    // 1. Kiểm tra học kỳ chưa đóng (CLOSED) và nằm trong khoảng thời gian chấm điểm TTDN
    if (term.status === "CLOSED") {
      throw new AppError(
        "Học kỳ đã kết thúc (CLOSED). Không thể chấm điểm thực tập.",
        403,
        "TERM_CLOSED",
      );
    }
    validateInternshipGradingWindow(term);

    // 2. Kiểm tra điều kiện tiên quyết 1: Đã PASS PRETEST
    if (!internship.pretest?.isPassed) {
      throw new AppError(
        "Sinh viên chưa đạt bài kiểm tra đầu vào (PASS PRETEST), chưa đủ điều kiện chấm điểm.",
        400,
        "PRETEST_NOT_PASSED",
      );
    }

    // 3. Kiểm tra điều kiện tiên quyết 2: Đã nộp file báo cáo thực tập
    let hasReportFile = Boolean(internship.reportFile?.fileUrl);
    if (!hasReportFile) {
      const reportDoc = await InternshipDocument.findOne({
        documentType: "SUBMISSION",
        internshipId: internship._id,
        category: { $regex: /báo cáo/i },
        fileUrl: { $nin: [null, ""] },
      })
        .select("_id fileUrl")
        .lean();
      hasReportFile = Boolean(reportDoc?.fileUrl);
    }
    if (!hasReportFile) {
      throw new AppError(
        "Sinh viên chưa nộp file báo cáo thực tập, chưa đủ điều kiện chấm điểm.",
        400,
        "REPORT_FILE_MISSING",
      );
    }

    // 4. Kiểm tra điều kiện tiên quyết 3: Đã hoàn thành đầy đủ nhật ký thực tập theo chu kỳ của GVGS
    const reports = await InternshipReport.find({ internshipId: internship._id }).lean();
    const effectiveCycle = resolveLecturerReportCycle(
      term,
      internship.lecturerId,
      internship.reportCycle,
    );
    const internshipPlain =
      typeof internship.toObject === "function" ? internship.toObject() : { ...internship };
    const diaryStatus = checkInternshipDiaryCompletion(
      { ...internshipPlain, reportCycle: effectiveCycle },
      reports,
    );
    if (!diaryStatus.isCompleted) {
      const missingText =
        diaryStatus.missingWeeks?.length > 0
          ? ` (Còn thiếu tuần: ${diaryStatus.missingWeeks.join(", ")})`
          : "";
      throw new AppError(
        `Sinh viên chưa hoàn thành đầy đủ nhật ký thực tập theo chu kỳ${missingText}.`,
        400,
        "DIARY_INCOMPLETE",
      );
    }
  }

  // Xác định sinh viên mục tiêu (SV1 hoặc SV2 độc lập)
  const hasSecondStudent = Boolean(internship.secondStudentId);
  const targetStudent = resolveInternshipTargetStudent(internship, { studentId, studentIndex });

  // Tìm bản ghi Đánh giá (Evaluation)
  let evaluation = await Evaluation.findOne({
    evaluationType: "INTERNSHIP",
    targetId: internship._id,
  });

  // Kiểm tra không cho phép cập nhật điểm đã công bố thông qua API lưu điểm nháp thông thường
  const isTargetPublished = hasSecondStudent
    ? targetStudent.studentIndex === 2
      ? evaluation?.student2Status === "PUBLISHED"
      : evaluation?.student1Status === "PUBLISHED" ||
        (evaluation?.student1Status === "UNGRADED" &&
          (evaluation?.scorePublishStatus === "PUBLISHED" ||
            evaluation?.isScorePublished ||
            internship.scorePublishStatus === "PUBLISHED" ||
            internship.isScorePublished))
    : Boolean(
        evaluation?.scorePublishStatus === "PUBLISHED" ||
          evaluation?.isScorePublished ||
          internship.scorePublishStatus === "PUBLISHED" ||
          internship.isScorePublished,
      );

  if (isTargetPublished) {
    throw new AppError(
      "Điểm thực tập đã được công bố. Không thể cập nhật qua API lưu điểm nháp; vui lòng sử dụng chức năng điều chỉnh điểm đã công bố.",
      400,
      "SCORE_ALREADY_PUBLISHED",
    );
  }

  const evaluatorInfo = {
    name: actorUser.fullName,
    position: actorRole === "LECTURER" ? "Giảng viên giám sát" : "Trưởng bộ môn (TBM)",
    email: actorUser.email,
    phone: actorUser.phone || null,
  };

  const formattedCriteria =
    Array.isArray(criteria) && criteria.length > 0
      ? criteria
      : evaluation?.criteria && evaluation.criteria.length > 0
      ? evaluation.criteria
      : [
          { name: "Ý thức kỷ luật & thái độ làm việc tại DN", score: Number((numericScore * 0.25).toFixed(2)) },
          { name: "Kỹ năng chuyên môn & kết quả công việc", score: Number((numericScore * 0.45).toFixed(2)) },
          { name: "Báo cáo thực tập & nhật ký công việc", score: Number((numericScore * 0.3).toFixed(2)) },
        ];

  const now = new Date();
  const isUpdate = Boolean(evaluation);
  const previousScore = evaluation
    ? targetStudent.studentIndex === 2
      ? evaluation.student2Score ?? null
      : evaluation.student1Score ?? evaluation.score ?? null
    : null;
  const previousStatus = evaluation
    ? targetStudent.studentIndex === 2
      ? evaluation.student2Status || "UNGRADED"
      : evaluation.student1Status !== "UNGRADED"
      ? evaluation.student1Status
      : evaluation.status || "UNGRADED"
    : "UNGRADED";

  const cleanedComments = comments !== undefined ? (comments ? String(comments).trim() : null) : undefined;

  if (evaluation) {
    if (!Array.isArray(evaluation.editHistory)) {
      evaluation.editHistory = [];
    }

    evaluation.editHistory.push({
      editedBy: actorUser._id,
      performedRole: actorRole,
      studentId: targetStudent.studentId,
      studentIndex: targetStudent.studentIndex,
      editedAt: now,
      previousScore,
      newScore: numericScore,
      previousStatus,
      newStatus: "DRAFT",
      previousComments: evaluation.comments || null,
      newComments: cleanedComments !== undefined ? cleanedComments : evaluation.comments || null,
      action: "SAVE_DRAFT",
    });

    if (targetStudent.studentIndex === 2) {
      evaluation.student2Score = numericScore;
      evaluation.student2Status = "DRAFT";
    } else {
      evaluation.student1Score = numericScore;
      evaluation.student1Status = "DRAFT";
      evaluation.score = numericScore;
    }

    if (cleanedComments !== undefined) {
      evaluation.comments = cleanedComments;
    }
    evaluation.criteria = formattedCriteria;
    evaluation.evaluatorId = actorUser._id;
    evaluation.evaluatorRole = actorRole;
    evaluation.evaluatorInfo = evaluatorInfo;
    evaluation.academicTermId = internship.academicTermId;
    evaluation.studentId = internship.studentId?._id || internship.studentId;
    evaluation.lastEditedBy = actorUser._id;
    evaluation.lastEditedAt = now;

    // Lưu nháp: KHÔNG tự động chốt CONFIRMED / PUBLISHED nếu chưa có SV nào đã công bố
    const hasAnyPublished =
      evaluation.student1Status === "PUBLISHED" || evaluation.student2Status === "PUBLISHED";
    if (!hasAnyPublished) {
      evaluation.status = "DRAFT";
      evaluation.isScorePublished = false;
      evaluation.scorePublishStatus = "UNPUBLISHED";
    }
    await evaluation.save();
  } else {
    const createPayload = {
      evaluationType: "INTERNSHIP",
      targetId: internship._id,
      academicTermId: internship.academicTermId,
      studentId: internship.studentId?._id || internship.studentId,
      evaluatorId: actorUser._id,
      evaluatorRole: actorRole,
      evaluatorInfo,
      score: targetStudent.studentIndex === 1 ? numericScore : null,
      student1Score: targetStudent.studentIndex === 1 ? numericScore : null,
      student2Score: targetStudent.studentIndex === 2 ? numericScore : null,
      student1Status: targetStudent.studentIndex === 1 ? "DRAFT" : "UNGRADED",
      student2Status: targetStudent.studentIndex === 2 ? "DRAFT" : "UNGRADED",
      comments: cleanedComments !== undefined ? cleanedComments : null,
      criteria: formattedCriteria,
      status: "DRAFT",
      isScorePublished: false,
      scorePublishStatus: "UNPUBLISHED",
      lastEditedBy: actorUser._id,
      lastEditedAt: now,
      editHistory: [
        {
          editedBy: actorUser._id,
          performedRole: actorRole,
          studentId: targetStudent.studentId,
          studentIndex: targetStudent.studentIndex,
          editedAt: now,
          previousScore: null,
          newScore: numericScore,
          previousStatus: "UNGRADED",
          newStatus: "DRAFT",
          previousComments: null,
          newComments: cleanedComments !== undefined ? cleanedComments : null,
          action: "SAVE_DRAFT",
        },
      ],
    };
    evaluation = await Evaluation.create(createPayload);
  }

  // Lưu điểm nháp KHÔNG tự động công bố và KHÔNG chuyển internship.status sang COMPLETED
  return {
    evaluation,
    internship,
    isUpdate,
    auditInfo: {
      internshipId: String(internship._id),
      academicTermId: String(term._id),
      studentId: targetStudent.studentId,
      studentIndex: targetStudent.studentIndex,
      operationType: "SAVE_DRAFT",
      previousScore,
      newScore: numericScore,
      previousStatus,
      newStatus: "DRAFT",
    },
  };
};

// Alias giữ tương thích tên hàm cũ
const gradeInternshipByLecturer = gradeInternshipByTbm;


// ==========================================
// TBM: Xác nhận và Công bố điểm một hồ sơ thực tập (Hỗ trợ kỳ cũ và SV1/SV2)
// ==========================================
const publishInternshipScore = async ({
  internshipId,
  tbmUserId,
  requestingUser,
  studentId = null,
  studentIndex = null,
}) => {
  if (requestingUser && requestingUser.role !== "TBM") {
    throw new AppError("Chỉ Trưởng bộ môn (TBM) mới có quyền xác nhận và công bố điểm.", 403, "FORBIDDEN_TBM_ONLY");
  }

  if (!internshipId) {
    throw new AppError("Mã hồ sơ thực tập là bắt buộc", 400);
  }

  const internship = await Internship.findById(internshipId)
    .populate("studentId")
    .populate("secondStudentId")
    .populate("companyId");

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  // Cho phép TBM công bố điểm cho hồ sơ thuộc mọi học kỳ (kể cả kỳ cũ đã CLOSED)
  const term = await resolveAcademicTermForInternship(internship);

  if (["CANCELLED", "REJECTED", "PENDING"].includes(internship.status)) {
    throw new AppError(
      `Hồ sơ đang ở trạng thái "${internship.status}", không thể xác nhận công bố điểm.`,
      400,
    );
  }

  const evaluation = await Evaluation.findOne({
    evaluationType: "INTERNSHIP",
    targetId: internship._id,
  });

  const hasSecondStudent = Boolean(internship.secondStudentId);
  const targetStudent =
    studentId || studentIndex
      ? resolveInternshipTargetStudent(internship, { studentId, studentIndex })
      : { studentIndex: 1, studentId: internship.studentId?._id?.toString() || internship.studentId?.toString() || null };

  const targetScore = evaluation
    ? targetStudent.studentIndex === 2
      ? evaluation.student2Score
      : evaluation.student1Score ?? evaluation.score
    : null;

  if (!evaluation || targetScore === null || targetScore === undefined || isNaN(Number(targetScore))) {
    throw new AppError("Hồ sơ này chưa có điểm nháp hợp lệ, không thể xác nhận công bố điểm.", 400);
  }

  const numericScore = Number(targetScore);
  if (numericScore < 0 || numericScore > 10) {
    throw new AppError("Điểm đánh giá không hợp lệ (phải từ 0 đến 10).", 400);
  }

  const now = new Date();
  const previousStatus =
    targetStudent.studentIndex === 2
      ? evaluation.student2Status || "DRAFT"
      : evaluation.student1Status !== "UNGRADED"
      ? evaluation.student1Status
      : evaluation.status || "DRAFT";

  const wasAlreadyPublished = Boolean(
    evaluation.scorePublishStatus === "PUBLISHED" ||
      (!evaluation.scorePublishStatus && evaluation.isScorePublished) ||
      (Array.isArray(evaluation.publishHistory) && evaluation.publishHistory.some((h) => h.action === "PUBLISH")),
  );
  const action = wasAlreadyPublished ? "REPUBLISH" : "PUBLISH";
  const outcome = numericScore >= INTERNSHIP_PASS_SCORE ? "PASS" : "FAIL";

  if (targetStudent.studentIndex === 2) {
    evaluation.student2Status = "PUBLISHED";
    evaluation.student2PublishedAt = now;
    evaluation.student2PublishedBy = tbmUserId;
  } else {
    evaluation.score = numericScore;
    evaluation.student1Score = numericScore;
    evaluation.student1Status = "PUBLISHED";
    evaluation.student1PublishedAt = now;
    evaluation.student1PublishedBy = tbmUserId;
  }

  evaluation.status = "CONFIRMED";
  if (!evaluation.confirmedAt) evaluation.confirmedAt = now;
  evaluation.isScorePublished = true;
  evaluation.scorePublishStatus = "PUBLISHED";
  evaluation.publishedAt = now;
  evaluation.publishedBy = tbmUserId;
  evaluation.academicTermId = internship.academicTermId;
  if (!Array.isArray(evaluation.publishHistory)) evaluation.publishHistory = [];
  evaluation.publishHistory.push({
    action,
    performedBy: tbmUserId,
    performedAt: now,
  });
  if (!Array.isArray(evaluation.editHistory)) evaluation.editHistory = [];
  evaluation.editHistory.push({
    editedBy: tbmUserId,
    performedRole: "TBM",
    studentId: targetStudent.studentId,
    studentIndex: targetStudent.studentIndex,
    editedAt: now,
    previousScore: numericScore,
    newScore: numericScore,
    previousStatus,
    newStatus: "PUBLISHED",
    action: "CONFIRM_PUBLISH",
  });
  await evaluation.save();

  internship.status = "COMPLETED";
  if (!internship.completedAt) internship.completedAt = now;
  internship.isScorePublished = true;
  internship.scorePublishStatus = "PUBLISHED";
  internship.scorePublishedAt = now;
  internship.scorePublishedBy = tbmUserId;
  if (!Array.isArray(internship.publishHistory)) internship.publishHistory = [];
  internship.publishHistory.push({
    action,
    performedBy: tbmUserId,
    performedAt: now,
  });
  await internship.save();

  // Gửi thông báo cho sinh viên được công bố điểm
  if (!wasAlreadyPublished) {
    const stuIds =
      hasSecondStudent && (studentId || studentIndex)
        ? [targetStudent.studentId].filter(Boolean)
        : [
            internship.studentId?._id || internship.studentId,
            internship.secondStudentId?._id || internship.secondStudentId,
          ].filter(Boolean);
    for (const sId of stuIds) {
      const student = await Student.findById(sId).populate("userId");
      if (student?.userId?._id) {
        await notificationService.createNotification({
          recipientId: student.userId._id,
          type: "INTERNSHIP",
          title: "Công bố điểm Thực tập Doanh nghiệp",
          message:
            "Điểm đánh giá Thực tập Doanh nghiệp của bạn đã được công bố chính thức. Bạn có thể truy cập hệ thống để xem kết quả đánh giá chi tiết.",
          referenceId: internship._id,
          referenceModel: "Internship",
          link: "/student/internship?view=evaluation",
        });
      }
    }
  }

  return {
    internship,
    evaluation,
    outcome,
    auditInfo: {
      internshipId: String(internship._id),
      academicTermId: String(term._id),
      studentId: targetStudent.studentId,
      studentIndex: targetStudent.studentIndex,
      operationType: "CONFIRM_PUBLISH",
      previousScore: numericScore,
      newScore: numericScore,
      previousStatus,
      newStatus: "PUBLISHED",
      outcome,
    },
  };
};

// ==========================================
// TBM: Điều chỉnh điểm TTDN đã công bố (Bắt buộc có lý do, giữ nguyên lịch sử cũ)
// ==========================================
const adjustPublishedInternshipScore = async ({
  internshipId,
  tbmUserId,
  requestingUser,
  score,
  reason,
  comments,
  studentId = null,
  studentIndex = null,
}) => {
  if (requestingUser && requestingUser.role !== "TBM") {
    throw new AppError("Chỉ Trưởng bộ môn (TBM) mới có quyền điều chỉnh điểm đã công bố.", 403, "FORBIDDEN_TBM_ONLY");
  }

  if (!internshipId) {
    throw new AppError("Mã hồ sơ thực tập là bắt buộc", 400);
  }

  const cleanReason = typeof reason === "string" ? reason.trim() : "";
  if (!cleanReason) {
    throw new AppError("Bắt buộc nhập lý do khi điều chỉnh điểm đã công bố.", 400, "ADJUST_REASON_REQUIRED");
  }

  if (score === undefined || score === null || score === "") {
    throw new AppError("Điểm mới là bắt buộc và phải là số từ 0 đến 10.", 400);
  }
  const numericScore = Number(score);
  if (isNaN(numericScore) || numericScore < 0 || numericScore > 10) {
    throw new AppError("Điểm đánh giá phải là số từ 0 đến 10.", 400);
  }

  const internship = await Internship.findById(internshipId)
    .populate("studentId")
    .populate("secondStudentId")
    .populate("companyId");

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập.", 404);
  }

  // Cho phép điều chỉnh điểm kể cả hồ sơ thuộc học kỳ cũ (CLOSED)
  const term = await resolveAcademicTermForInternship(internship);

  const evaluation = await Evaluation.findOne({
    evaluationType: "INTERNSHIP",
    targetId: internship._id,
  });

  if (!evaluation) {
    throw new AppError("Không tìm thấy phiếu đánh giá của hồ sơ thực tập này.", 404);
  }

  const hasSecondStudent = Boolean(internship.secondStudentId);
  const targetStudent = resolveInternshipTargetStudent(internship, { studentId, studentIndex });

  const isTargetPublished = hasSecondStudent
    ? targetStudent.studentIndex === 2
      ? evaluation.student2Status === "PUBLISHED"
      : evaluation.student1Status === "PUBLISHED" ||
        evaluation.isScorePublished ||
        evaluation.scorePublishStatus === "PUBLISHED" ||
        internship.isScorePublished ||
        internship.scorePublishStatus === "PUBLISHED"
    : Boolean(
        evaluation.isScorePublished ||
          evaluation.scorePublishStatus === "PUBLISHED" ||
          evaluation.status === "CONFIRMED" ||
          internship.isScorePublished ||
          internship.scorePublishStatus === "PUBLISHED" ||
          internship.status === "COMPLETED",
      );

  if (!isTargetPublished) {
    throw new AppError(
      "Điểm chưa được công bố. Vui lòng sử dụng chức năng chỉnh sửa điểm nháp thông thường.",
      400,
      "SCORE_NOT_PUBLISHED",
    );
  }

  const now = new Date();
  const previousScore =
    targetStudent.studentIndex === 2
      ? evaluation.student2Score ?? null
      : evaluation.student1Score ?? evaluation.score ?? null;
  const previousStatus =
    targetStudent.studentIndex === 2
      ? evaluation.student2Status || "PUBLISHED"
      : evaluation.student1Status !== "UNGRADED"
      ? evaluation.student1Status
      : "PUBLISHED";

  if (!Array.isArray(evaluation.editHistory)) {
    evaluation.editHistory = [];
  }
  evaluation.editHistory.push({
    editedBy: tbmUserId,
    performedRole: "TBM",
    studentId: targetStudent.studentId,
    studentIndex: targetStudent.studentIndex,
    editedAt: now,
    previousScore,
    newScore: numericScore,
    previousStatus,
    newStatus: "PUBLISHED",
    previousComments: evaluation.comments || null,
    newComments: comments !== undefined ? (comments ? String(comments).trim() : null) : evaluation.comments || null,
    reason: cleanReason,
    action: "ADJUST_PUBLISHED",
  });

  if (targetStudent.studentIndex === 2) {
    evaluation.student2Score = numericScore;
    evaluation.student2Status = "PUBLISHED";
  } else {
    evaluation.student1Score = numericScore;
    evaluation.student1Status = "PUBLISHED";
    evaluation.score = numericScore;
  }

  if (comments !== undefined) {
    evaluation.comments = comments ? String(comments).trim() : null;
  }

  evaluation.lastEditedBy = tbmUserId;
  evaluation.lastEditedAt = now;
  evaluation.status = "CONFIRMED";
  await evaluation.save();

  const outcome = numericScore >= INTERNSHIP_PASS_SCORE ? "PASS" : "FAIL";

  return {
    internship,
    evaluation,
    previousScore,
    newScore: numericScore,
    reason: cleanReason,
    outcome,
    auditInfo: {
      internshipId: String(internship._id),
      academicTermId: String(term._id),
      studentId: targetStudent.studentId,
      studentIndex: targetStudent.studentIndex,
      operationType: "ADJUST_PUBLISHED",
      previousScore,
      newScore: numericScore,
      previousStatus,
      newStatus: "PUBLISHED",
      reason: cleanReason,
      outcome,
    },
  };
};

// ==========================================
// TBM / ADMIN: Lấy lịch sử nhập, sửa, công bố và điều chỉnh điểm TTDN
// ==========================================
const getInternshipScoreHistory = async (internshipId) => {
  if (!internshipId || !mongoose.Types.ObjectId.isValid(internshipId)) {
    throw new AppError("Mã hồ sơ thực tập không hợp lệ.", 400);
  }

  const internship = await Internship.findById(internshipId)
    .populate({ path: "studentId", populate: { path: "userId", select: "fullName email" } })
    .populate({ path: "secondStudentId", populate: { path: "userId", select: "fullName email" } })
    .populate("academicTermId")
    .populate("publishHistory.performedBy", "fullName email role")
    .lean();

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập.", 404);
  }

  const evaluation = await Evaluation.findOne({
    evaluationType: "INTERNSHIP",
    targetId: internship._id,
  })
    .populate("editHistory.editedBy", "fullName email role")
    .populate("publishHistory.performedBy", "fullName email role")
    .populate("publishedBy", "fullName email role")
    .populate("lastEditedBy", "fullName email role")
    .lean();

  const logTargetIds = [internship._id, evaluation?._id].filter(Boolean);
  const auditLogs = await Log.find({
    module: "EVALUATION",
    targetId: { $in: logTargetIds },
  })
    .sort({ createdAt: -1 })
    .populate("userId", "fullName email role")
    .lean();

  return {
    internshipId: internship._id,
    academicTerm: internship.academicTermId || null,
    student1: internship.studentId || null,
    student2: internship.secondStudentId || null,
    currentScore: evaluation?.score ?? null,
    student1Score: evaluation?.student1Score ?? evaluation?.score ?? null,
    student2Score: evaluation?.student2Score ?? null,
    status: evaluation?.status || "UNASSESSED",
    scorePublishStatus: internship.scorePublishStatus || evaluation?.scorePublishStatus || "UNPUBLISHED",
    editHistory: evaluation?.editHistory || [],
    publishHistory:
      internship.publishHistory && internship.publishHistory.length > 0
        ? internship.publishHistory
        : evaluation?.publishHistory || [],
    auditLogs,
  };
};

// ==========================================
// TBM: Công bố điểm hàng loạt hồ sơ thực tập
// ==========================================
const publishInternshipScoresBulk = async ({ internshipIds, tbmUserId }) => {
  if (!Array.isArray(internshipIds) || internshipIds.length === 0) {
    throw new AppError("Vui lòng chọn ít nhất một hồ sơ thực tập để công bố điểm", 400);
  }

  const now = new Date();
  let publishedCount = 0;
  let skippedCount = 0;

  for (const id of internshipIds) {
    try {
      const internship = await Internship.findById(id).populate("studentId");
      if (!internship) {
        skippedCount++;
        continue;
      }

      await resolveAcademicTermForInternship(internship);

      const evaluation = await Evaluation.findOne({
        evaluationType: "INTERNSHIP",
        targetId: internship._id,
      });

      if (!evaluation || evaluation.score === null || evaluation.score === undefined || isNaN(evaluation.score)) {
        skippedCount++;
        continue;
      }

      const wasAlreadyPublished = Boolean(
        evaluation.scorePublishStatus === "PUBLISHED" ||
        (!evaluation.scorePublishStatus && evaluation.isScorePublished) ||
        (Array.isArray(evaluation.publishHistory) && evaluation.publishHistory.some((h) => h.action === "PUBLISH"))
      );
      const action = wasAlreadyPublished ? "REPUBLISH" : "PUBLISH";

      const numericScore = Number(evaluation.score);
      const previousStatus =
        evaluation.student1Status && evaluation.student1Status !== "UNGRADED"
          ? evaluation.student1Status
          : evaluation.status || "DRAFT";

      evaluation.score = numericScore;
      evaluation.student1Score = numericScore;
      evaluation.student1Status = "PUBLISHED";
      evaluation.student1PublishedAt = now;
      evaluation.student1PublishedBy = tbmUserId;
      if (
        internship.secondStudentId &&
        evaluation.student2Score !== null &&
        evaluation.student2Score !== undefined &&
        !isNaN(Number(evaluation.student2Score))
      ) {
        evaluation.student2Status = "PUBLISHED";
        evaluation.student2PublishedAt = now;
        evaluation.student2PublishedBy = tbmUserId;
      }

      evaluation.status = "CONFIRMED";
      if (!evaluation.confirmedAt) evaluation.confirmedAt = now;
      evaluation.isScorePublished = true;
      evaluation.scorePublishStatus = "PUBLISHED";
      evaluation.publishedAt = now;
      evaluation.publishedBy = tbmUserId;
      evaluation.academicTermId = internship.academicTermId;
      if (!Array.isArray(evaluation.publishHistory)) evaluation.publishHistory = [];
      evaluation.publishHistory.push({
        action,
        performedBy: tbmUserId,
        performedAt: now,
      });
      if (!Array.isArray(evaluation.editHistory)) evaluation.editHistory = [];
      evaluation.editHistory.push({
        editedBy: tbmUserId,
        performedRole: "TBM",
        studentId: internship.studentId?._id || internship.studentId || null,
        studentIndex: 1,
        editedAt: now,
        previousScore: numericScore,
        newScore: numericScore,
        previousStatus,
        newStatus: "PUBLISHED",
        action: "CONFIRM_PUBLISH",
      });
      await evaluation.save();

      internship.status = "COMPLETED";
      if (!internship.completedAt) internship.completedAt = now;
      internship.isScorePublished = true;
      internship.scorePublishStatus = "PUBLISHED";
      internship.scorePublishedAt = now;
      internship.scorePublishedBy = tbmUserId;
      if (!Array.isArray(internship.publishHistory)) internship.publishHistory = [];
      internship.publishHistory.push({
        action,
        performedBy: tbmUserId,
        performedAt: now,
      });
      await internship.save();

      // Chỉ thông báo cho sinh viên (cả SV1 & SV2) khi chưa công bố trước đó (tránh trùng lặp thông báo)
      if (!wasAlreadyPublished) {
        const stuIds = [
          internship.studentId?._id || internship.studentId,
          internship.secondStudentId?._id || internship.secondStudentId,
        ].filter(Boolean);
        for (const sId of stuIds) {
          const student = await Student.findById(sId).populate("userId");
          if (student?.userId?._id) {
            await notificationService.createNotification({
              recipientId: student.userId._id,
              type: "INTERNSHIP",
              title: "Công bố điểm Thực tập Doanh nghiệp",
              message: "Điểm đánh giá Thực tập Doanh nghiệp của bạn đã được công bố chính thức. Bạn có thể truy cập hệ thống để xem kết quả đánh giá chi tiết.",
              referenceId: internship._id,
              referenceModel: "Internship",
              link: "/student/internship?view=evaluation",
            });
          }
        }
      }

      publishedCount++;
    } catch {
      skippedCount++;
    }
  }

  return {
    publishedCount,
    skippedCount,
    totalRequested: internshipIds.length,
  };
};

// ==========================================
// TBM: Ẩn điểm đã công bố của một hồ sơ thực tập
// ==========================================
const hideInternshipScore = async ({ id, tbmUserId, reason = "" }) => {
  const internship = await Internship.findById(id).populate("studentId");
  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  await resolveAcademicTermForInternship(internship);

  const evaluation = await Evaluation.findOne({
    evaluationType: "INTERNSHIP",
    targetId: internship._id,
  });

  if (!evaluation) {
    throw new AppError("Hồ sơ này chưa có phiếu đánh giá", 400);
  }

  const isCurrentlyPublished = Boolean(
    internship.scorePublishStatus === "PUBLISHED" ||
    (!internship.scorePublishStatus && (internship.isScorePublished || evaluation.isScorePublished))
  );

  if (!isCurrentlyPublished) {
    throw new AppError("Chỉ có thể ẩn điểm của những sinh viên đã được công bố điểm.", 400);
  }

  const now = new Date();
  const cleanReason = reason ? String(reason).trim() : null;

  evaluation.isScorePublished = false;
  evaluation.scorePublishStatus = "HIDDEN";
  if (!Array.isArray(evaluation.publishHistory)) evaluation.publishHistory = [];
  evaluation.publishHistory.push({
    action: "HIDE",
    performedBy: tbmUserId,
    performedAt: now,
    reason: cleanReason,
  });
  await evaluation.save();

  internship.status = "COMPLETED";
  internship.isScorePublished = false;
  internship.scorePublishStatus = "HIDDEN";
  if (!Array.isArray(internship.publishHistory)) internship.publishHistory = [];
  internship.publishHistory.push({
    action: "HIDE",
    performedBy: tbmUserId,
    performedAt: now,
    reason: cleanReason,
  });
  await internship.save();

  return {
    internship,
    evaluation,
    message: "Đã ẩn điểm đánh giá thành công",
  };
};

// ==========================================
// TBM: Ẩn điểm hàng loạt hồ sơ thực tập
// ==========================================
const hideInternshipScoresBulk = async ({ internshipIds, tbmUserId, reason = "" }) => {
  if (!Array.isArray(internshipIds) || internshipIds.length === 0) {
    throw new AppError("Vui lòng chọn ít nhất một hồ sơ thực tập để ẩn điểm", 400);
  }

  const now = new Date();
  const cleanReason = reason ? String(reason).trim() : null;
  let hiddenCount = 0;
  let skippedCount = 0;

  for (const id of internshipIds) {
    try {
      const internship = await Internship.findById(id);
      if (!internship) {
        skippedCount++;
        continue;
      }
      await resolveAcademicTermForInternship(internship);
      const evaluation = await Evaluation.findOne({
        evaluationType: "INTERNSHIP",
        targetId: internship._id,
      });
      if (!evaluation) {
        skippedCount++;
        continue;
      }

      const isCurrentlyPublished = Boolean(
        internship.scorePublishStatus === "PUBLISHED" ||
        (!internship.scorePublishStatus && (internship.isScorePublished || evaluation.isScorePublished))
      );

      if (!isCurrentlyPublished) {
        skippedCount++;
        continue;
      }

      evaluation.isScorePublished = false;
      evaluation.scorePublishStatus = "HIDDEN";
      if (!Array.isArray(evaluation.publishHistory)) evaluation.publishHistory = [];
      evaluation.publishHistory.push({
        action: "HIDE",
        performedBy: tbmUserId,
        performedAt: now,
        reason: cleanReason,
      });
      await evaluation.save();

      internship.isScorePublished = false;
      internship.scorePublishStatus = "HIDDEN";
      if (!Array.isArray(internship.publishHistory)) internship.publishHistory = [];
      internship.publishHistory.push({
        action: "HIDE",
        performedBy: tbmUserId,
        performedAt: now,
        reason: cleanReason,
      });
      await internship.save();

      hiddenCount++;
    } catch {
      skippedCount++;
    }
  }

  return {
    hiddenCount,
    skippedCount,
    totalRequested: internshipIds.length,
  };
};

// ==========================================
// TBM: Công bố lại điểm đã bị ẩn của một hồ sơ thực tập
// ==========================================
const republishInternshipScore = async ({ id, tbmUserId, reason = "" }) => {
  const internship = await Internship.findById(id).populate("studentId");
  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  await resolveAcademicTermForInternship(internship);

  const evaluation = await Evaluation.findOne({
    evaluationType: "INTERNSHIP",
    targetId: internship._id,
  });

  if (!evaluation || evaluation.score === null || evaluation.score === undefined || isNaN(evaluation.score)) {
    throw new AppError("Hồ sơ này chưa có điểm đánh giá, không thể công bố.", 400);
  }

  const isCurrentlyHidden =
    internship.scorePublishStatus === "HIDDEN" || evaluation.scorePublishStatus === "HIDDEN";
  if (!isCurrentlyHidden) {
    throw new AppError("Chỉ có thể công bố lại điểm đang ở trạng thái ẩn (HIDDEN).", 400);
  }

  const now = new Date();
  const cleanReason = reason ? String(reason).trim() : null;

  const numericScore = Number(evaluation.score);
  evaluation.score = numericScore;
  evaluation.student1Score = numericScore;
  evaluation.student1Status = "PUBLISHED";
  evaluation.student1PublishedAt = now;
  evaluation.student1PublishedBy = tbmUserId;
  if (
    internship.secondStudentId &&
    evaluation.student2Score !== null &&
    evaluation.student2Score !== undefined &&
    !isNaN(Number(evaluation.student2Score))
  ) {
    evaluation.student2Status = "PUBLISHED";
    evaluation.student2PublishedAt = now;
    evaluation.student2PublishedBy = tbmUserId;
  }

  evaluation.status = "CONFIRMED";
  if (!evaluation.confirmedAt) evaluation.confirmedAt = now;
  evaluation.isScorePublished = true;
  evaluation.scorePublishStatus = "PUBLISHED";
  evaluation.publishedAt = now;
  evaluation.publishedBy = tbmUserId;
  if (!Array.isArray(evaluation.publishHistory)) evaluation.publishHistory = [];
  evaluation.publishHistory.push({
    action: "REPUBLISH",
    performedBy: tbmUserId,
    performedAt: now,
    reason: cleanReason,
  });
  await evaluation.save();

  internship.status = "COMPLETED";
  if (!internship.completedAt) internship.completedAt = now;
  internship.isScorePublished = true;
  internship.scorePublishStatus = "PUBLISHED";
  internship.scorePublishedAt = now;
  internship.scorePublishedBy = tbmUserId;
  if (!Array.isArray(internship.publishHistory)) internship.publishHistory = [];
  internship.publishHistory.push({
    action: "REPUBLISH",
    performedBy: tbmUserId,
    performedAt: now,
    reason: cleanReason,
  });
  await internship.save();

  // "Không gửi thông báo công bố điểm mới khi chỉ thực hiện thao tác hiện lại điểm"
  return {
    internship,
    evaluation,
    message: "Đã công bố lại điểm đánh giá thành công",
  };
};

export default {
  gradeInternshipByTbm,
  gradeInternshipByLecturer,
  publishInternshipScore,
  publishInternshipScoresBulk,
  adjustPublishedInternshipScore,
  getInternshipScoreHistory,
  hideInternshipScore,
  hideInternshipScoresBulk,
  republishInternshipScore,
  getEvaluationById,
  getEvaluationsForLecturer,
  getAllEvaluationsForTbm,
  tbmDeleteEvaluation,
};

