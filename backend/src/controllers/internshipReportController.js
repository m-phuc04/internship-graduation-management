import internshipReportService from "../services/internshipReportService.js";
import { logActivity } from "../services/logService.js";

// ====================
// Sinh viên tạo hoặc nộp báo cáo thực tập
// ====================
const createReport = async (req, res, next) => {
  try {
    let fileMeta = null;
    if (req.file) {
      fileMeta = {
        originalName: req.file.originalname,
        fileName: req.file.filename,
        fileUrl: `/uploads/internship-reports/${req.file.filename}`,
        mimeType: req.file.mimetype,
        size: req.file.size,
        category: req.body.category || req.body.fileCategory || null,
        uploadedAt: new Date(),
      };
    } else if (req.body.file && typeof req.body.file === "object") {
      fileMeta = {
        ...req.body.file,
        category: req.body.category || req.body.fileCategory || req.body.file.category || null,
      };
    }

    const report = await internshipReportService.createReport({
      userId: req.user.userId,
      ...req.body,
      file: fileMeta,
      fileCategory: req.body.category || req.body.fileCategory || fileMeta?.category || null,
    });

    await logActivity(req, {
      action: "Nộp báo cáo thực tập",
      module: "INTERNSHIP_REPORT",
      description: `Sinh viên đã ${report.status === "DRAFT" ? "lưu nháp" : "nộp"} báo cáo thực tập`,
      targetId: report._id,
      targetModel: "InternshipReport",
      status: "SUCCESS",
    });

    res.status(201).json({
      success: true,
      message:
        report.status === "DRAFT"
          ? "Lưu bản nháp nhật ký thành công"
          : "Nộp nhật ký thực tập thành công",
      data: report,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Sinh viên cập nhật báo cáo (Bản nháp hoặc Cần chỉnh sửa)
// ====================
const updateReport = async (req, res, next) => {
  try {
    let fileMeta = undefined;
    if (req.file) {
      fileMeta = {
        originalName: req.file.originalname,
        fileName: req.file.filename,
        fileUrl: `/uploads/internship-reports/${req.file.filename}`,
        mimeType: req.file.mimetype,
        size: req.file.size,
        category: req.body.category || req.body.fileCategory || null,
        uploadedAt: new Date(),
      };
    } else if (req.body.file && typeof req.body.file === "object") {
      fileMeta = {
        ...req.body.file,
        category: req.body.category || req.body.fileCategory || req.body.file.category || null,
      };
    }

    const report = await internshipReportService.updateReport({
      reportId: req.params.id,
      userId: req.user.userId,
      ...req.body,
      file: fileMeta,
      fileCategory: req.body.category || req.body.fileCategory || fileMeta?.category || undefined,
    });

    res.status(200).json({
      success: true,
      message:
        report.status === "DRAFT"
          ? "Lưu bản nháp thành công"
          : "Cập nhật và nộp nhật ký thực tập thành công",
      data: report,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Sinh viên 2 xác nhận hoặc từ chối báo cáo
// ====================
const confirmStudent2 = async (req, res, next) => {
  try {
    return res.status(400).json({
      success: false,
      message: "Chức năng xác nhận nhóm cho Thực tập Doanh nghiệp đã được loại bỏ",
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Sinh viên lấy toàn bộ báo cáo của mình
// ====================
const getMyReports = async (req, res, next) => {
  try {
    const { academicTermId } = req.query;
    const result = await internshipReportService.getReportsForStudent(
      req.user.userId,
      { academicTermId },
    );

    res.status(200).json({
      success: true,
      message: "Lấy danh sách nhật ký thực tập thành công",
      data: result.reports,
      student: result.student,
      internship: result.internship,
      isReadOnlyLocked: Boolean(result.isReadOnlyLocked),
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Giảng viên lấy danh sách báo cáo của sinh viên được phân công giám sát
// ====================
const getReportsForLecturer = async (req, res, next) => {
  try {
    const { page, limit, search, status, reportType, fileCategory, category, academicTermId } = req.query;

    const result = await internshipReportService.getReportsForLecturer(
      req.user.userId,
      {
        page: page ? parseInt(page, 10) : 1,
        limit: limit ? parseInt(limit, 10) : 10,
        search: search || "",
        status: status || "",
        reportType: reportType || "",
        fileCategory: (fileCategory || category || "").trim(),
        academicTermId: academicTermId || "",
      },
    );

    res.status(200).json({
      success: true,
      message: "Lấy danh sách nhật ký sinh viên hướng dẫn thành công",
      data: result.data,
      lecturer: result.lecturer,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Trưởng bộ môn lấy danh sách tất cả báo cáo thực tập
// ====================
const getAllReportsForTbm = async (req, res, next) => {
  try {
    const { page, limit, search, status, reportType, academicTermId } = req.query;

    const result = await internshipReportService.getAllReportsForTbm({
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : 10,
      search: search || "",
      status: status || "",
      reportType: reportType || "",
      academicTermId: academicTermId || "",
    });

    res.status(200).json({
      success: true,
      message: "Lấy danh sách toàn bộ nhật ký thực tập thành công",
      data: result.data,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Lấy thông tin báo cáo theo ID
// ====================
const getReportById = async (req, res, next) => {
  try {
    const report = await internshipReportService.getReportById(
      req.params.id,
      req.user,
    );

    res.status(200).json({
      success: true,
      message: "Lấy chi tiết nhật ký thành công",
      data: report,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Giảng viên / Trưởng bộ môn đánh giá, phản hồi báo cáo
// ====================
const reviewReport = async (req, res, next) => {
  try {
    const { lecturerScore, lecturerComment, status } = req.body;

    const report = await internshipReportService.reviewReport(
      req.params.id,
      req.user,
      {
        lecturerScore,
        lecturerComment,
        status,
      },
    );

    await logActivity(req, {
      action: "Nhận xét báo cáo thực tập",
      module: "INTERNSHIP_REPORT",
      description: `Giảng viên đã nhận xét và đánh giá báo cáo thực tập mã ${req.params.id}`,
      targetId: report._id,
      targetModel: "InternshipReport",
      status: "SUCCESS",
    });

    res.status(200).json({
      success: true,
      message: `Đánh giá nhật ký thành công (Trạng thái: ${report.status})`,
      data: report,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Lấy toàn bộ báo cáo của một hồ sơ thực tập
// ====================
const getReportsByInternshipId = async (req, res, next) => {
  try {
    const result = await internshipReportService.getReportsByInternshipId(
      req.params.internshipId,
      req.user,
    );

    res.status(200).json({
      success: true,
      message: "Lấy danh sách nhật ký thực tập thành công",
      data: result.reports,
      internship: result.internship,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Giảng viên hướng dẫn (GVHD): Mở khóa tuần nhật ký thực tập đã khóa
// ====================
const unlockDiaryWeek = async (req, res, next) => {
  try {
    const { internshipId, weekNumber } = req.params;
    const { reason } = req.body || {};

    const result = await internshipReportService.unlockDiaryWeek({
      internshipId,
      weekNumber,
      requestingUser: req.user,
      reason,
    });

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
// Giảng viên hướng dẫn (GVHD): Khóa lại tuần nhật ký thực tập
// ====================
const relockDiaryWeek = async (req, res, next) => {
  try {
    const { internshipId, weekNumber } = req.params;
    const { reason } = req.body || {};

    const result = await internshipReportService.relockDiaryWeek({
      internshipId,
      weekNumber,
      requestingUser: req.user,
      reason,
    });

    res.status(200).json({
      success: true,
      message: result.message,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export default {
  createReport,
  updateReport,
  confirmStudent2,
  getMyReports,
  getReportsForLecturer,
  getAllReportsForTbm,
  getReportById,
  reviewReport,
  getReportsByInternshipId,
  unlockDiaryWeek,
  relockDiaryWeek,
};

