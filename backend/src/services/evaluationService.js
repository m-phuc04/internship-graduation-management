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
import AppError from "../utils/AppError.js";
import { escapeRegex } from "../utils/regexUtils.js";
import { resolveTargetTerm, resolveStudentActiveTerm, termFilter } from "../utils/termGuard.js";
import { sanitizeInternshipEvaluationForStudent } from "../utils/scoreSanitizer.js";
import notificationService from "./notificationService.js";
import { checkInternshipDiaryCompletion } from "../utils/internshipDateUtils.js";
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
  } else if (isExpired && !hasScore) {
    // QUY TẮC: Quá hạn và chưa có điểm đánh giá nào -> KHÔNG ĐẠT (nếu đã có điểm chờ xác nhận -> PENDING)
    result = "FAIL";
    isFail = true;
  } else if (isNotOpen) {
    result = "NOT_OPEN";
  } else {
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
    await resolveStudentActiveTerm(internship.academicTermId, { required: true });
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
  const scope = await resolveTargetTerm(academicTermId);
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
// TBM lấy danh sách đánh giá toàn khoa theo học kỳ
// ====================
const getAllEvaluationsForTbm = async ({
  page = 1,
  limit = 10,
  search = "",
  status = "",
  academicTermId,
} = {}) => {
  const scope = await resolveTargetTerm(academicTermId);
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
  const trimmedStatus = status && typeof status === "string" ? status.trim() : "";
  if (trimmedStatus && trimmedStatus !== "ALL") {
    const baseIds = (await Internship.find({ $and: andConditions }).select("_id").lean()).map((d) => d._id);
    if (trimmedStatus === "UNASSESSED") {
      const assessedIds = await Evaluation.distinct("targetId", {
        evaluationType: "INTERNSHIP",
        targetId: { $in: baseIds },
      });
      andConditions.push({ _id: { $nin: assessedIds } });
    } else if (trimmedStatus === "HIDDEN") {
      const hiddenEvalIds = await Evaluation.distinct("targetId", {
        evaluationType: "INTERNSHIP",
        targetId: { $in: baseIds },
        scorePublishStatus: "HIDDEN",
      });
      andConditions.push({
        $or: [{ scorePublishStatus: "HIDDEN" }, { _id: { $in: hiddenEvalIds } }],
      });
    } else if (trimmedStatus === "PUBLISHED") {
      const hiddenEvalIds = await Evaluation.distinct("targetId", {
        evaluationType: "INTERNSHIP",
        targetId: { $in: baseIds },
        scorePublishStatus: "HIDDEN",
      });
      const publishedEvalIds = await Evaluation.distinct("targetId", {
        evaluationType: "INTERNSHIP",
        targetId: { $in: baseIds },
        scorePublishStatus: { $ne: "HIDDEN" },
        $or: [{ scorePublishStatus: "PUBLISHED" }, { isScorePublished: true }],
      });
      andConditions.push({
        scorePublishStatus: { $ne: "HIDDEN" },
        _id: { $nin: hiddenEvalIds },
        $or: [
          { scorePublishStatus: "PUBLISHED" },
          { isScorePublished: true },
          { _id: { $in: publishedEvalIds } },
        ],
      });
    } else if (trimmedStatus === "UNPUBLISHED") {
      const hiddenOrPubEvalIds = await Evaluation.distinct("targetId", {
        evaluationType: "INTERNSHIP",
        targetId: { $in: baseIds },
        $or: [
          { scorePublishStatus: { $in: ["HIDDEN", "PUBLISHED"] } },
          { isScorePublished: true },
        ],
      });
      andConditions.push({
        scorePublishStatus: { $nin: ["HIDDEN", "PUBLISHED"] },
        isScorePublished: { $ne: true },
        _id: { $nin: hiddenOrPubEvalIds },
      });
    } else {
      const matchingEvalIds = await Evaluation.distinct("targetId", {
        evaluationType: "INTERNSHIP",
        targetId: { $in: baseIds },
        status: trimmedStatus,
      });
      andConditions.push({ _id: { $in: matchingEvalIds } });
    }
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
    .populate("publishHistory.performedBy", "fullName email")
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

    // Xác định 3 trạng thái công bố điểm (PUBLISHED, HIDDEN, UNPUBLISHED)
    const isHidden = intern.scorePublishStatus === "HIDDEN" || ev?.scorePublishStatus === "HIDDEN";
    const isPublished = !isHidden && Boolean(
      intern.scorePublishStatus === "PUBLISHED" ||
      ev?.scorePublishStatus === "PUBLISHED" ||
      intern.isScorePublished ||
      ev?.isScorePublished
    );
    const scorePublishStatus = isHidden ? "HIDDEN" : isPublished ? "PUBLISHED" : "UNPUBLISHED";

    const publishHistory = (intern.publishHistory && intern.publishHistory.length > 0)
      ? intern.publishHistory
      : (ev?.publishHistory || []);

    return {
      ...intern,
      evaluation: ev || null,
      evaluationStatus: ev ? ev.status : "UNASSESSED",
      isScorePublished: isPublished,
      scorePublishStatus,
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

  // Kiểm tra nếu học kỳ đã kết thúc (CLOSED)
  const internship = await Internship.findById(internshipId);
  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập của kết quả đánh giá.", 404);
  }
  {
    const term = await resolveAcademicTermForInternship(internship);
    if (term && term.status === "CLOSED") {
      throw new AppError("Học kỳ đã kết thúc (CLOSED). Không thể xóa kết quả đánh giá.", 403, "TERM_CLOSED");
    }
  }

  if (internship && internship.status === "COMPLETED") {
    throw new AppError(
      "Phiếu đánh giá đã ở trạng thái hoàn thành và bị khóa, không thể xóa.",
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
// Giảng viên Giám sát (GVGS): Đánh giá & Chấm điểm Thực tập
// ==========================================
const gradeInternshipByLecturer = async ({
  internshipId,
  lecturerUserId,
  score,
  comments,
  criteria,
}) => {
  if (!internshipId) {
    throw new AppError("Mã hồ sơ thực tập là bắt buộc", 400);
  }

  const numericScore = Number(score);
  if (isNaN(numericScore) || numericScore < 0 || numericScore > 10) {
    throw new AppError("Điểm đánh giá phải là số từ 0 đến 10", 400);
  }

  const lecturer = await Lecturer.findOne({ userId: lecturerUserId }).populate("userId");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const internship = await Internship.findById(internshipId)
    .populate("studentId")
    .populate("companyId");

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  const term = await resolveAcademicTermForInternship(internship);
  if (term && term.status === "CLOSED") {
    throw new AppError("Học kỳ đã kết thúc (CLOSED). Không thể chấm điểm thực tập.", 403, "TERM_CLOSED");
  }

  // Đảm bảo giảng viên này là GVGS được phân công cho hồ sơ thực tập
  if (!internship.lecturerId || internship.lecturerId.toString() !== lecturer._id.toString()) {
    throw new AppError("Bạn không phải là Giảng viên Giám sát được phân công cho hồ sơ này", 403);
  }

  // ==========================================
  // Điều kiện chấm điểm TTDN: Bắt buộc đáp ứng đầy đủ cả 3 điều kiện:
  // 1. Sinh viên đã đạt trạng thái PASS PRETEST
  // 2. Sinh viên đã nộp file báo cáo thực tập hợp lệ
  // 3. Sinh viên đã hoàn thành đầy đủ nhật ký thực tập theo chu kỳ nộp được áp dụng
  // ==========================================

  // Điều kiện 1: PASS PRETEST
  if (!internship.pretest?.isPassed) {
    throw new AppError("Chưa đủ điều kiện chấm điểm: Sinh viên chưa được GVGS xác nhận PASS PRETEST.", 400);
  }

  // Điều kiện 2: Nộp file báo cáo thực tập hợp lệ
  if (!internship.reportFile || !internship.reportFile.fileUrl) {
    const doc = await InternshipDocument.findOne({
      internshipId: internship._id,
      documentType: "SUBMISSION",
      category: { $regex: /báo cáo/i },
    }).sort({ createdAt: -1 });

    if (doc?.fileUrl) {
      internship.reportFile = {
        originalName: doc.title || doc.fileName,
        fileName: doc.fileName,
        fileUrl: doc.fileUrl,
        fileSize: doc.fileSize || 0,
        fileType: doc.fileType || null,
        uploadedAt: doc.createdAt || new Date(),
      };
      await internship.save();
    } else {
      throw new AppError("Chưa đủ điều kiện chấm điểm: Sinh viên chưa nộp file báo cáo thực tập.", 400);
    }
  }

  // Điều kiện 3: Hoàn thành đầy đủ nhật ký thực tập theo chu kỳ nộp
  const commonReportCycle = [1, 2, 3].includes(Number(internship.reportCycle))
    ? Number(internship.reportCycle)
    : [1, 2, 3].includes(Number(term?.internship?.reportCycle))
    ? Number(term.internship.reportCycle)
    : 1;

  const weeklyReports = await InternshipReport.find({
    internshipId: internship._id,
    reportType: "WEEKLY",
  }).lean();

  const internshipWithCycle = {
    ...(internship.toObject ? internship.toObject() : internship),
    reportCycle: commonReportCycle,
  };

  const diaryStatus = checkInternshipDiaryCompletion(internshipWithCycle, weeklyReports);
  if (!diaryStatus.isCompleted) {
    const missingText = diaryStatus.missingWeeks?.length > 0
      ? ` (Còn thiếu tuần: ${diaryStatus.missingWeeks.join(", ")})`
      : "";
    throw new AppError(`Chưa đủ điều kiện chấm điểm: Sinh viên chưa hoàn thành đầy đủ nhật ký thực tập theo chu kỳ nộp${missingText}.`, 400);
  }

  // Kiểm tra thời hạn chấm điểm trong học kỳ hiện tại
  validateInternshipGradingWindow(term, new Date());

  // Tìm hoặc tạo bản ghi Đánh giá (Evaluation)
  let evaluation = await Evaluation.findOne({
    evaluationType: "INTERNSHIP",
    targetId: internship._id,
  });

  // Prompt 2 - Requirement 5.3: Tuân thủ trạng thái khóa nếu điểm đã được công bố
  if (evaluation && (evaluation.isScorePublished || internship.isScorePublished)) {
    throw new AppError("Kết quả đánh giá thực tập đã được công bố, không thể chỉnh sửa điểm.", 400);
  }

  const evaluatorInfo = {
    name: lecturer.userId.fullName,
    position: lecturer.academicTitle || "Giảng viên Giám sát",
    email: lecturer.userId.email,
    phone: lecturer.userId.phone,
  };

  const formattedCriteria = Array.isArray(criteria) && criteria.length > 0
    ? criteria
    : [
        { name: "Ý thức kỷ luật & thái độ làm việc tại DN", score: Number((numericScore * 0.25).toFixed(2)) },
        { name: "Kỹ năng chuyên môn & kết quả công việc", score: Number((numericScore * 0.45).toFixed(2)) },
        { name: "Báo cáo thực tập & nhật ký công việc", score: Number((numericScore * 0.3).toFixed(2)) },
      ];

  const isUpdate = Boolean(evaluation);

  if (evaluation) {
    // Prompt 2 - Requirement 5.4: Lưu vết lịch sử chỉnh sửa điểm
    if (!Array.isArray(evaluation.editHistory)) {
      evaluation.editHistory = [];
    }
    evaluation.editHistory.push({
      editedBy: lecturer.userId._id,
      editedAt: new Date(),
      previousScore: evaluation.score,
      newScore: numericScore,
      previousComments: evaluation.comments || null,
      newComments: comments ? comments.trim() : null,
      action: "UPDATE",
    });

    evaluation.score = numericScore;
    evaluation.comments = comments ? comments.trim() : null;
    evaluation.criteria = formattedCriteria;
    evaluation.evaluatorId = lecturer.userId._id;
    evaluation.evaluatorRole = "LECTURER";
    evaluation.evaluatorInfo = evaluatorInfo;
    if (evaluation.status !== "CONFIRMED") {
      evaluation.status = "SUBMITTED";
      evaluation.submittedAt = new Date();
    }
    await evaluation.save();
  } else {
    evaluation = await Evaluation.create({
      evaluationType: "INTERNSHIP",
      targetId: internship._id,
      evaluatorId: lecturer.userId._id,
      evaluatorRole: "LECTURER",
      evaluatorInfo,
      score: numericScore,
      comments: comments ? comments.trim() : null,
      criteria: formattedCriteria,
      status: "SUBMITTED",
      submittedAt: new Date(),
      editHistory: [
        {
          editedBy: lecturer.userId._id,
          editedAt: new Date(),
          previousScore: 0,
          newScore: numericScore,
          previousComments: null,
          newComments: comments ? comments.trim() : null,
          action: "CREATE",
        },
      ],
    });
  }

  // Không tự động chốt COMPLETED khi giảng viên mới nhập/cập nhật điểm.
  // Hồ sơ chỉ chốt điểm cuối cùng khi xác nhận hoàn thành (completeInternship) hoặc công bố điểm chính thức.
  evaluation.isScorePublished = false;
  await evaluation.save();

  internship.isScorePublished = false;
  await internship.save();

  // Yêu cầu nghiệp vụ: Không gửi thông báo cho sinh viên khi GVGS nhập hoặc cập nhật điểm.
  // Chỉ gửi thông báo khi thao tác Công bố điểm được thực hiện chính thức.

  return {
    evaluation,
    internship,
    isUpdate,
  };
};


// ==========================================
// TBM / Giảng viên: Công bố điểm thực tập cho một sinh viên
// ==========================================
// TBM / Giảng viên: Công bố điểm một hồ sơ thực tập
// ==========================================
const publishInternshipScore = async ({ internshipId, tbmUserId, requestingUser }) => {
  if (!internshipId) {
    throw new AppError("Mã hồ sơ thực tập là bắt buộc", 400);
  }

  const internship = await Internship.findById(internshipId)
    .populate("studentId")
    .populate("companyId");

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  const term = await resolveAcademicTermForInternship(internship);
  if (term && term.status === "CLOSED") {
    throw new AppError("Học kỳ đã kết thúc (CLOSED). Không thể công bố điểm.", 403, "TERM_CLOSED");
  }

  // Phân quyền: Nếu người thực hiện là GIẢNG VIÊN, phải là GVGS được phân công
  if (requestingUser && requestingUser.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({
      userId: requestingUser.userId || requestingUser._id || requestingUser.id,
    });
    if (!lecturer || !internship.lecturerId || internship.lecturerId.toString() !== lecturer._id.toString()) {
      throw new AppError("Bạn không phải là Giảng viên Giám sát của hồ sơ thực tập này", 403);
    }
  }

  const evaluation = await Evaluation.findOne({
    evaluationType: "INTERNSHIP",
    targetId: internship._id,
  });

  if (!evaluation || evaluation.score === null || evaluation.score === undefined || isNaN(evaluation.score)) {
    throw new AppError("Hồ sơ này chưa có điểm đánh giá từ Giảng viên Giám sát, không thể công bố điểm.", 400);
  }

  const now = new Date();
  const wasAlreadyPublished = Boolean(
    evaluation.scorePublishStatus === "PUBLISHED" ||
    (!evaluation.scorePublishStatus && evaluation.isScorePublished) ||
    (Array.isArray(evaluation.publishHistory) && evaluation.publishHistory.some((h) => h.action === "PUBLISH"))
  );
  const action = wasAlreadyPublished ? "REPUBLISH" : "PUBLISH";

  evaluation.status = "CONFIRMED";
  if (!evaluation.confirmedAt) evaluation.confirmedAt = now;
  evaluation.isScorePublished = true;
  evaluation.scorePublishStatus = "PUBLISHED";
  evaluation.publishedAt = now;
  evaluation.publishedBy = tbmUserId;
  if (!Array.isArray(evaluation.publishHistory)) evaluation.publishHistory = [];
  evaluation.publishHistory.push({
    action,
    performedBy: tbmUserId,
    performedAt: now,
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

  // Chỉ gửi thông báo cho sinh viên (cả SV1 & SV2) khi điểm được công bố chính thức và không gửi trùng lặp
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

  return {
    internship,
    evaluation,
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

      const term = await resolveAcademicTermForInternship(internship);
      if (term && term.status === "CLOSED") {
        skippedCount++;
        continue;
      }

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

      evaluation.status = "CONFIRMED";
      if (!evaluation.confirmedAt) evaluation.confirmedAt = now;
      evaluation.isScorePublished = true;
      evaluation.scorePublishStatus = "PUBLISHED";
      evaluation.publishedAt = now;
      evaluation.publishedBy = tbmUserId;
      if (!Array.isArray(evaluation.publishHistory)) evaluation.publishHistory = [];
      evaluation.publishHistory.push({
        action,
        performedBy: tbmUserId,
        performedAt: now,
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

  const term = await resolveAcademicTermForInternship(internship);
  if (term && term.status === "CLOSED") {
    throw new AppError("Học kỳ đã kết thúc (CLOSED). Không thể ẩn điểm.", 403, "TERM_CLOSED");
  }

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
      const term = await resolveAcademicTermForInternship(internship);
      if (term && term.status === "CLOSED") {
        skippedCount++;
        continue;
      }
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

  const term = await resolveAcademicTermForInternship(internship);
  if (term && term.status === "CLOSED") {
    throw new AppError("Học kỳ đã kết thúc (CLOSED). Không thể công bố lại điểm.", 403, "TERM_CLOSED");
  }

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
  gradeInternshipByLecturer,
  publishInternshipScore,
  publishInternshipScoresBulk,
  hideInternshipScore,
  hideInternshipScoresBulk,
  republishInternshipScore,
  getEvaluationById,
  getEvaluationsForLecturer,
  getAllEvaluationsForTbm,
  tbmDeleteEvaluation,
};

