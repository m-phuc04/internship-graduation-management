import evaluationService from "../services/evaluationService.js";
import { logActivity } from "../services/logService.js";

// ====================
// Lấy thông tin đánh giá theo ID
// ====================
const getEvaluationById = async (req, res, next) => {
  try {
    const result = await evaluationService.getEvaluationById(
      req.params.id,
      req.user,
    );

    res.status(200).json({
      success: true,
      message: "Lấy chi tiết phiếu đánh giá thành công",
      data: result.evaluation,
      internship: result.internship,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Giảng viên lấy danh sách đánh giá của sinh viên hướng dẫn
// ====================
const getEvaluationsForLecturer = async (req, res, next) => {
  try {
    const { page, limit, search, academicTermId } = req.query;

    const result = await evaluationService.getEvaluationsForLecturer(
      req.user.userId,
      {
        page: page ? parseInt(page, 10) : 1,
        limit: limit ? parseInt(limit, 10) : 10,
        search: search || "",
        academicTermId: academicTermId || "",
      },
    );

    res.status(200).json({
      success: true,
      message: "Lấy danh sách phiếu đánh giá của sinh viên hướng dẫn thành công",
      data: result.data,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM lấy danh sách tất cả phiếu đánh giá
// ====================
const getAllEvaluationsForTbm = async (req, res, next) => {
  try {
    const { page, limit, search, status, academicTermId } = req.query;

    const result = await evaluationService.getAllEvaluationsForTbm({
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : 10,
      search: search || "",
      status: status || "",
      academicTermId: academicTermId || "",
    });

    res.status(200).json({
      success: true,
      message: "Lấy danh sách toàn bộ phiếu đánh giá thành công",
      data: result.data,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM xóa kết quả đánh giá
// ====================
const tbmDeleteEvaluation = async (req, res, next) => {
  try {
    const result = await evaluationService.tbmDeleteEvaluation(req.params.id);

    res.status(200).json({
      success: true,
      message: result.message,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM: Nhập và lưu điểm nháp Thực tập doanh nghiệp
// ====================
const gradeInternship = async (req, res, next) => {
  try {
    const { internshipId, academicTermId, studentId, studentIndex, score, comments, criteria } = req.body;
    const tbmUserId = req.user.userId || req.user._id || req.user.id;
    const targetInternshipId = internshipId || req.params.id;

    const result = await evaluationService.gradeInternshipByTbm({
      internshipId: targetInternshipId,
      tbmUserId,
      requestingUser: req.user,
      academicTermId,
      studentId,
      studentIndex,
      score,
      comments,
      criteria,
    });

    const actorLabel = req.user?.role === "LECTURER" ? "Giảng viên" : "TBM";
    await logActivity(req, {
      action: `${actorLabel} lưu điểm nháp thực tập`,
      module: "EVALUATION",
      description: `${actorLabel} đã lưu điểm nháp TTDN (${result.auditInfo?.previousScore ?? "chưa có"} -> ${result.auditInfo?.newScore}) cho hồ sơ ${targetInternshipId}`,
      targetId: targetInternshipId,
      targetModel: "Internship",
      status: "SUCCESS",
      metadata: result.auditInfo || null,
    });

    res.status(200).json({
      success: true,
      message: "Lưu điểm nháp thực tập doanh nghiệp thành công",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM: Xác nhận và công bố điểm một hồ sơ thực tập
// ====================
const publishScore = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { studentId, studentIndex } = req.body || {};
    const userId = req.user.userId || req.user._id || req.user.id;
    const result = await evaluationService.publishInternshipScore({
      internshipId: id,
      tbmUserId: userId,
      requestingUser: req.user,
      studentId,
      studentIndex,
    });

    await logActivity(req, {
      action: "TBM công bố điểm thực tập",
      module: "EVALUATION",
      description: `TBM đã xác nhận và công bố điểm đánh giá thực tập (${result.auditInfo?.newScore}) cho hồ sơ ${id}`,
      targetId: id,
      targetModel: "Internship",
      status: "SUCCESS",
      metadata: result.auditInfo || null,
    });
    res.status(200).json({
      success: true,
      message: "Xác nhận và công bố điểm thực tập thành công",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM: Điều chỉnh điểm thực tập đã công bố (bắt buộc lý do)
// ====================
const adjustPublishedScore = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { score, reason, comments, studentId, studentIndex } = req.body || {};
    const userId = req.user.userId || req.user._id || req.user.id;

    const result = await evaluationService.adjustPublishedInternshipScore({
      internshipId: id,
      tbmUserId: userId,
      requestingUser: req.user,
      score,
      reason,
      comments,
      studentId,
      studentIndex,
    });

    await logActivity(req, {
      action: "TBM điều chỉnh điểm thực tập đã công bố",
      module: "EVALUATION",
      description: `TBM đã điều chỉnh điểm TTDN (${result.previousScore} -> ${result.newScore}) cho hồ sơ ${id}. Lý do: ${result.reason}`,
      targetId: id,
      targetModel: "Internship",
      status: "SUCCESS",
      metadata: result.auditInfo || null,
    });

    res.status(200).json({
      success: true,
      message: "Điều chỉnh điểm thực tập đã công bố thành công",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM / ADMIN: Xem lịch sử điểm thực tập
// ====================
const getScoreHistory = async (req, res, next) => {
  try {
    const result = await evaluationService.getInternshipScoreHistory(req.params.id);
    res.status(200).json({
      success: true,
      message: "Lấy lịch sử điểm thực tập thành công",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM: Công bố điểm hàng loạt
// ====================
const publishScoresBulk = async (req, res, next) => {
  try {
    const { internshipIds } = req.body;
    const userId = req.user.userId || req.user._id || req.user.id;
    const result = await evaluationService.publishInternshipScoresBulk({
      internshipIds,
      tbmUserId: userId,
    });
    res.status(200).json({
      success: true,
      message: `Đã công bố điểm cho ${result.publishedCount} sinh viên`,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM: Ẩn điểm đã công bố
// ====================
const hideScore = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;
    const userId = req.user.userId || req.user._id || req.user.id;
    const result = await evaluationService.hideInternshipScore({
      id,
      tbmUserId: userId,
      reason,
    });
    res.status(200).json({
      success: true,
      message: "Ẩn điểm đánh giá thành công",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM: Ẩn điểm hàng loạt
// ====================
const hideScoresBulk = async (req, res, next) => {
  try {
    const { internshipIds, reason } = req.body;
    const userId = req.user.userId || req.user._id || req.user.id;
    const result = await evaluationService.hideInternshipScoresBulk({
      internshipIds,
      tbmUserId: userId,
      reason,
    });
    res.status(200).json({
      success: true,
      message: `Đã ẩn điểm cho ${result.hiddenCount} sinh viên`,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM: Công bố lại điểm
// ====================
const republishScore = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;
    const userId = req.user.userId || req.user._id || req.user.id;
    const result = await evaluationService.republishInternshipScore({
      id,
      tbmUserId: userId,
      reason,
    });
    res.status(200).json({
      success: true,
      message: "Công bố lại điểm đánh giá thành công",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export default {
  gradeInternship,
  publishScore,
  publishScoresBulk,
  adjustPublishedScore,
  getScoreHistory,
  hideScore,
  hideScoresBulk,
  republishScore,
  getEvaluationById,
  getEvaluationsForLecturer,
  getAllEvaluationsForTbm,
  tbmDeleteEvaluation,
};
