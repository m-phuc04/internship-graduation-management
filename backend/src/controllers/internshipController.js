import internshipService from "../services/internshipService.js";
import exportService from "../services/exportService.js";
import Lecturer from "../models/Lecturer.js";
import { logActivity } from "../services/logService.js";

// ====================
// Sinh viên đăng ký thực tập doanh nghiệp
// ====================
const createInternship = async (req, res, next) => {
  try {
    const internship = await internshipService.createInternship({
      userId: req.user.userId,
      ...req.body,
    });

    await logActivity(req, {
      action: "Đăng ký thực tập doanh nghiệp",
      module: "INTERNSHIP",
      description: "Sinh viên đã nộp đơn đăng ký nguyện vọng thực tập doanh nghiệp",
      targetId: internship._id,
      targetModel: "Internship",
      status: "SUCCESS",
    });

    res.status(201).json({
      success: true,
      message: "Đăng ký thực tập thành công. Hồ sơ đang ở trạng thái PENDING chờ xét duyệt.",
      data: internship,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM: Lấy danh sách hồ sơ thực tập (Tìm kiếm, lọc, phân trang)
// ====================
const getAllInternships = async (req, res, next) => {
  try {
    const { page, limit, search, status, academicTermId } = req.query;

    const result = await internshipService.getAllInternships({
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : 10,
      search: search || "",
      status: status || "",
      academicTermId: academicTermId || "",
    });

    res.status(200).json({
      success: true,
      message: "Lấy danh sách hồ sơ thực tập thành công",
      data: result.data,
      pagination: result.pagination,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM: Lấy danh sách giảng viên khả dụng để phân công
// ====================
const getAvailableLecturers = async (req, res, next) => {
  try {
    const academicTermId = req.query?.academicTermId || req.query?.termId || null;
    const lecturers = await internshipService.getAvailableLecturers(academicTermId);

    res.status(200).json({
      success: true,
      message: "Lấy danh sách giảng viên khả dụng thành công",
      data: lecturers,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM: Phân công Giảng viên Giám sát cho hồ sơ thực tập
// ====================
const assignLecturer = async (req, res, next) => {
  try {
    const { lecturerId } = req.body;
    if (!lecturerId) {
      return res.status(400).json({
        success: false,
        message: "Vui lòng chọn Giảng viên Giám sát",
      });
    }

    const internship = await internshipService.assignLecturer(
      req.params.id,
      lecturerId,
      req.user.userId,
    );

    await logActivity(req, {
      action: "Phân công giảng viên hướng dẫn TTDN",
      module: "INTERNSHIP",
      description: `TBM đã phân công giảng viên hướng dẫn cho hồ sơ thực tập ${req.params.id}`,
      targetId: internship._id,
      targetModel: "Internship",
      status: "SUCCESS",
    });

    res.status(200).json({
      success: true,
      message: "Phân công Giảng viên Giám sát thành công",
      data: internship,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM: Phê duyệt hồ sơ thực tập
// ====================
const approveInternship = async (req, res, next) => {
  try {
    const { lecturerId } = req.body;
    const internship = await internshipService.approveInternship(
      req.params.id,
      req.user.userId,
      lecturerId,
    );

    await logActivity(req, {
      action: "Phê duyệt hồ sơ thực tập",
      module: "INTERNSHIP",
      description: `TBM đã phê duyệt hồ sơ đăng ký thực tập mã ${req.params.id}`,
      targetId: internship._id,
      targetModel: "Internship",
      status: "SUCCESS",
    });

    res.status(200).json({
      success: true,
      message: "Phê duyệt hồ sơ thực tập thành công",
      data: internship,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// TBM: Từ chối hồ sơ thực tập
// ====================
const rejectInternship = async (req, res, next) => {
  try {
    const reason = req.body?.rejectionReason || req.body?.reason;

    const internship = await internshipService.rejectInternship(
      req.params.id,
      req.user.userId,
      reason,
    );

    await logActivity(req, {
      action: "Từ chối hồ sơ thực tập",
      module: "INTERNSHIP",
      description: `TBM đã từ chối hồ sơ thực tập mã ${req.params.id}. Lý do: ${reason || "Không đạt yêu cầu"}`,
      targetId: internship._id,
      targetModel: "Internship",
      status: "SUCCESS",
    });

    res.status(200).json({
      success: true,
      message: "Từ chối hồ sơ thực tập thành công",
      data: internship,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Sinh viên xem thông tin hồ sơ thực tập của mình
// ====================
const getMyInternship = async (req, res, next) => {
  try {
    const { academicTermId } = req.query;
    const result = await internshipService.getMyInternship(
      req.user.userId,
      academicTermId,
    );

    res.status(200).json({
      success: true,
      message: "Lấy thông tin hồ sơ thực tập thành công",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Lấy thông tin hồ sơ thực tập theo ID
// ====================
const getInternshipById = async (req, res, next) => {
  try {
    const internship = await internshipService.getInternshipById(
      req.params.id,
      req.user,
    );

    res.status(200).json({
      success: true,
      message: "Lấy thông tin hồ sơ thực tập thành công",
      data: internship,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Giảng viên: Lấy danh sách hồ sơ thực tập đang giám sát
// ====================
const getSupervisedInternships = async (req, res, next) => {
  try {
    const { page, limit, search, academicTermId } = req.query;

    const result = await internshipService.getSupervisedInternships({
      userId: req.user.userId,
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : 10,
      search: search || "",
      academicTermId: academicTermId || "",
    });

    res.status(200).json({
      success: true,
      message: "Lấy danh sách sinh viên thực tập hướng dẫn thành công",
      data: result.data,
      stats: result.stats,
      lecturer: result.lecturer,
      pagination: result.pagination,
      reportCycle: result.reportCycle,
      academicTerm: result.academicTerm,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Lấy dữ liệu giấy xác nhận hướng dẫn thực tập (Document A)
// ====================
const getSupervisionDocument = async (req, res, next) => {
  try {
    const { lecturerId, companyId, academicTermId } = req.query;

    const documentData =
      await internshipService.getSupervisionConfirmationDocument({
        userId: req.user.userId,
        userRole: req.user.role,
        lecturerId: lecturerId || null,
        companyId: companyId || null,
        academicTermId: academicTermId || null,
      });

    res.status(200).json({
      success: true,
      message: "Lấy dữ liệu giấy xác nhận hướng dẫn thực tập thành công",
      data: documentData,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Giảng viên tiếp nhận giám sát thực tập
// ====================
const supervisorAcceptInternship = async (req, res, next) => {
  try {
    const internship = await internshipService.supervisorAcceptInternship(
      req.params.id,
      req.user,
    );

    await logActivity(req, {
      action: "Tiếp nhận hướng dẫn thực tập",
      module: "INTERNSHIP",
      description: `Giảng viên đã chấp nhận tiếp nhận hướng dẫn sinh viên cho hồ sơ thực tập ${req.params.id}`,
      targetId: internship._id,
      targetModel: "Internship",
      status: "SUCCESS",
    });

    res.status(200).json({
      success: true,
      message: "Đã chấp nhận hướng dẫn sinh viên thực tập thành công",
      data: internship,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Giảng viên từ chối giám sát thực tập
// ====================
const supervisorRejectInternship = async (req, res, next) => {
  try {
    const reason = req.body?.reason || req.body?.rejectionReason;
    const internship = await internshipService.supervisorRejectInternship(
      req.params.id,
      req.user,
      { reason },
    );

    res.status(200).json({
      success: true,
      message: "Đã từ chối hướng dẫn sinh viên thực tập",
      data: internship,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Xuất danh sách hồ sơ thực tập ra Excel
// ====================
const exportInternships = async (req, res, next) => {
  try {
    const { academicTermId, status, search, companyId, lecturerId, scope } = req.query;

    let targetLecturerId = lecturerId;

    // Giới hạn phạm vi: Giảng viên chỉ được xuất dữ liệu sinh viên do mình giám sát
    if (req.user.role === "LECTURER") {
      const lecturer = await Lecturer.findOne({ userId: req.user.userId });
      if (!lecturer) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy thông tin giảng viên của tài khoản này",
        });
      }
      targetLecturerId = lecturer._id.toString();
    } else if (scope === "SUPERVISED" || lecturerId === "ME") {
      const lecturer = await Lecturer.findOne({ userId: req.user.userId });
      if (lecturer) {
        targetLecturerId = lecturer._id.toString();
      }
    }

    const { buffer, filename, totalRecords } = await exportService.exportInternships({
      academicTermId: academicTermId || "",
      status: status || "",
      search: search || "",
      companyId: companyId || "",
      lecturerId: targetLecturerId || "",
    });

    if (totalRecords === 0 || !buffer) {
      return res.status(400).json({
        success: false,
        message: "Không có dữ liệu sinh viên thực tập để xuất file Excel",
      });
    }

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${encodeURIComponent(filename)}"`,
    );

    return res.send(buffer);
  } catch (error) {
    next(error);
  }
};

// ====================
// Giảng viên / TBM: Hoàn thành đánh giá thực tập
// ====================
const completeInternship = async (req, res, next) => {
  try {
    const result = await internshipService.completeInternship(
      req.params.id,
      req.user,
    );

    res.status(200).json({
      success: true,
      message: "Đã xác nhận hoàn thành thực tập và khóa phiếu đánh giá thành công",
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Giảng viên / TBM: Cập nhật chu kỳ nộp nhật ký độc lập theo phạm vi giảng viên trong học kỳ
// ====================
const updateTermReportCycle = async (req, res, next) => {
  try {
    const { academicTermId, reportCycle, lecturerId } = req.body;
    const result = await internshipService.updateAcademicTermReportCycle(
      academicTermId,
      req.user,
      reportCycle,
      { lecturerId },
    );

    const scopeMessage = result.lecturerId
      ? "cho các sinh viên do giảng viên giám sát trong học kỳ"
      : "mặc định cho học kỳ";

    res.status(200).json({
      success: true,
      message: `Cập nhật chu kỳ nộp nhật ký thành công: ${result.reportCycle} tuần/lần ${scopeMessage}`,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

const updateReportCycle = async (req, res, next) => {
  try {
    const { reportCycle } = req.body;
    const internship = await internshipService.updateReportCycle(
      req.params.id,
      req.user,
      reportCycle,
    );

    res.status(200).json({
      success: true,
      message: `Cập nhật chu kỳ nộp nhật ký thành công: ${internship.reportCycle} tuần/lần`,
      data: internship,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Sinh viên tải lên tệp báo cáo thực tập tổng kết
// ====================
const uploadReportFile = async (req, res, next) => {
  try {
    const internshipId = req.params.id || null;
    const internship = await internshipService.uploadReportFile({
      internshipId,
      userId: req.user.userId,
      file: req.file,
    });

    res.status(200).json({
      success: true,
      message: "Tải lên file báo cáo thực tập thành công",
      data: internship,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Sinh viên & Giảng viên xóa / gỡ tệp báo cáo thực tập
// ====================
const deleteReportFile = async (req, res, next) => {
  try {
    const internshipId = req.params.id || null;
    const userId = req.user.userId || req.user._id;
    const reason = req.body?.reason || req.query?.reason || "";
    const result = await internshipService.deleteReportFile({
      internshipId,
      userId,
      reason,
    });

    res.status(200).json({
      success: true,
      message: result.message || "Đã gỡ file báo cáo thực tập thành công",
      data: result.removalRecord || null,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Giảng viên cập nhật trạng thái đạt bài kiểm tra đầu vào (Pretest)
// ====================
const updatePretestStatus = async (req, res, next) => {
  try {
    const { isPassed = true, note = "" } = req.body;
    const internship = await internshipService.updatePretestStatus(
      req.params.id,
      req.user,
      { isPassed, note },
    );

    res.status(200).json({
      success: true,
      message: isPassed
        ? "Đã xác nhận PASS PRETEST cho sinh viên thành công"
        : "Đã chuyển trạng thái về CHƯA PASS cho sinh viên thành công",
      data: internship,
    });
  } catch (error) {
    next(error);
  }
};

// ====================
// Lấy thông tin tệp báo cáo thực tập
// ====================
const getReportFile = async (req, res, next) => {
  try {
    const reportFile = await internshipService.getReportFile(
      req.params.id,
      req.user,
    );

    res.status(200).json({
      success: true,
      message: "Lấy thông tin file báo cáo thực tập thành công",
      data: reportFile,
    });
  } catch (error) {
    next(error);
  }
};

export default {
  createInternship,
  getAllInternships,
  getAvailableLecturers,
  assignLecturer,
  approveInternship,
  rejectInternship,
  supervisorAcceptInternship,
  supervisorRejectInternship,
  completeInternship,
  getMyInternship,
  getSupervisedInternships,
  getSupervisionDocument,
  getInternshipById,
  exportInternships,
  updateReportCycle,
  updateTermReportCycle,
  uploadReportFile,
  deleteReportFile,
  updatePretestStatus,
  getReportFile,
};
