import councilService from "../services/councilService.js";
import { logActivity } from "../services/logService.js";

// ====================
// Lấy danh sách hội đồng
// ====================
const getCouncils = async (req, res, next) => {
  try {
    const { academicTermId, search, status, type } = req.query;
    const councils = await councilService.getCouncils({
      academicTermId,
      search,
      status,
      type,
      userRole: req.user?.role,
    });

    res.status(200).json({
      success: true,
      message: "Lấy danh sách phòng hội đồng thành công",
      data: councils,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Lấy thông tin hội đồng theo ID
// ====================
const getCouncilById = async (req, res, next) => {
  try {
    const council = await councilService.getCouncilById(req.params.id, req.user);

    res.status(200).json({
      success: true,
      message: "Lấy chi tiết phòng hội đồng thành công",
      data: council,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Tạo mới hội đồng
// ====================
const createCouncil = async (req, res, next) => {
  try {
    const council = await councilService.createCouncil(
      req.body,
      req.user?.userId
    );

    await logActivity(req, {
      action: "Thành lập hội đồng bảo vệ KLTN",
      module: "THESIS",
      description: `Tạo phòng hội đồng mới: ${council?.name || "Hội đồng KLTN"}`,
      targetId: council._id,
      targetModel: "Council",
      status: "SUCCESS",
    });

    res.status(201).json({
      success: true,
      message: "Tạo phòng hội đồng mới thành công",
      data: council,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Cập nhật thông tin hội đồng
// ====================
const updateCouncil = async (req, res, next) => {
  try {
    const council = await councilService.updateCouncil(
      req.params.id,
      req.body,
      req.user?.userId
    );

    await logActivity(req, {
      action: "Cập nhật hội đồng bảo vệ KLTN",
      module: "THESIS",
      description: `Cập nhật thông tin phòng hội đồng mã ${req.params.id}`,
      targetId: req.params.id,
      targetModel: "Council",
      status: "SUCCESS",
    });

    res.status(200).json({
      success: true,
      message: "Cập nhật phòng hội đồng thành công",
      data: council,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Xóa hội đồng
// ====================
const deleteCouncil = async (req, res, next) => {
  try {
    const result = await councilService.deleteCouncil(req.params.id);

    await logActivity(req, {
      action: "Xóa hội đồng bảo vệ KLTN",
      module: "THESIS",
      description: `Xóa phòng hội đồng mã ${req.params.id}`,
      targetId: req.params.id,
      targetModel: "Council",
      status: "SUCCESS",
    });

    res.status(200).json({
      success: true,
      message: result.message,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Phân công hội đồng cho đề tài KLTN
// ====================
const assignCouncilToThesis = async (req, res, next) => {
  try {
    const { thesisId, councilId } = req.body;
    const thesis = await councilService.assignCouncilToThesis({
      thesisId,
      councilId,
    });

    res.status(200).json({
      success: true,
      message: councilId
        ? "Phân công đề tài vào phòng hội đồng thành công"
        : "Đã hủy phân công đề tài khỏi phòng hội đồng",
      data: thesis,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Xóa tất cả hội đồng theo học kỳ
// ====================
const clearAllCouncils = async (req, res, next) => {
  try {
    const { academicTermId } = req.query;
    const result = await councilService.clearAllCouncils({
      academicTermId,
    });

    res.status(200).json({
      success: true,
      message: result.message,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Cập nhật ngày báo cáo hội đồng hàng loạt
// ====================
const bulkUpdateReportDate = async (req, res, next) => {
  try {
    const { academicTermId, reportDate, reportStartTime, reportEndTime, reportTime } = req.body;
    const result = await councilService.bulkUpdateReportDate(
      { academicTermId, reportDate, reportStartTime, reportEndTime, reportTime },
      req.user?.userId
    );

    res.status(200).json({
      success: true,
      message: result.message || "Cập nhật thời gian báo cáo thành công",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Phân công đề tài vào hội đồng hàng loạt
// ====================
const batchAssignTheses = async (req, res, next) => {
  try {
    const { councilId, thesisIds } = req.body;
    const result = await councilService.batchAssignTheses(
      { councilId, thesisIds },
      req.user?.userId
    );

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
// Lấy chi tiết đầy đủ hội đồng kèm đề tài, điểm thành viên và lịch sử
// ====================
const getCouncilDetail = async (req, res, next) => {
  try {
    const detail = await councilService.getCouncilDetailWithTheses(
      req.params.id,
      req.user
    );

    res.status(200).json({
      success: true,
      message: "Lấy thông tin chi tiết phòng hội đồng thành công",
      data: detail,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Kết thúc phòng hội đồng
// ====================
const completeCouncil = async (req, res, next) => {
  try {
    const { forceComplete = false, note = "" } = req.body || {};
    const council = await councilService.completeCouncil(
      req.params.id,
      { forceComplete, note },
      req.user?.userId
    );

    await logActivity(req, {
      action: forceComplete
        ? "Kết thúc ngoại lệ phòng hội đồng KLTN"
        : "Kết thúc phòng hội đồng KLTN",
      module: "THESIS",
      description: `Kết thúc phòng hội đồng: ${council?.name || req.params.id}${note ? ` (${note})` : ""}`,
      targetId: req.params.id,
      targetModel: "Council",
      status: "SUCCESS",
    });

    res.status(200).json({
      success: true,
      message: "Đã kết thúc phòng hội đồng và lưu bản chụp bảo toàn dữ liệu thành công",
      data: council,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Lưu trữ phòng hội đồng
// ====================
const archiveCouncil = async (req, res, next) => {
  try {
    const { note = "" } = req.body || {};
    const council = await councilService.archiveCouncil(
      req.params.id,
      { note },
      req.user?.userId
    );

    await logActivity(req, {
      action: "Lưu trữ phòng hội đồng KLTN",
      module: "THESIS",
      description: `Lưu trữ phòng hội đồng: ${council?.name || req.params.id}`,
      targetId: req.params.id,
      targetModel: "Council",
      status: "SUCCESS",
    });

    res.status(200).json({
      success: true,
      message: "Đã chuyển phòng hội đồng sang kho lưu trữ (toàn bộ dữ liệu đánh giá được bảo toàn)",
      data: council,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Khôi phục phòng hội đồng đã lưu trữ
// ====================
const restoreCouncil = async (req, res, next) => {
  try {
    const { note = "" } = req.body || {};
    const council = await councilService.restoreCouncil(
      req.params.id,
      { note },
      req.user?.userId
    );

    await logActivity(req, {
      action: "Khôi phục phòng hội đồng KLTN",
      module: "THESIS",
      description: `Khôi phục phòng hội đồng từ lưu trữ: ${council?.name || req.params.id}`,
      targetId: req.params.id,
      targetModel: "Council",
      status: "SUCCESS",
    });

    res.status(200).json({
      success: true,
      message: "Đã khôi phục phòng hội đồng thành công",
      data: council,
    });
  } catch (error) {
    next(error);
  }
};

export default {
  getCouncils,
  getCouncilById,
  getCouncilDetail,
  createCouncil,
  updateCouncil,
  deleteCouncil,
  completeCouncil,
  archiveCouncil,
  restoreCouncil,
  assignCouncilToThesis,
  clearAllCouncils,
  bulkUpdateReportDate,
  batchAssignTheses,
};
