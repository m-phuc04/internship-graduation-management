import internshipDocumentService from "../services/internshipDocumentService.js";
import { logActivity } from "../services/logService.js";

const getUserId = (req) => req.user?.userId || req.user?._id || req.user?.id || null;

// ==========================================
// 1. Phía Trưởng Bộ Môn (TBM / Quản trị)
// ==========================================

export const getDocuments = async (req, res, next) => {
  try {
    const { academicTermId, search } = req.query;
    const documents = await internshipDocumentService.getAllDocuments({
      academicTermId,
      search,
      userRole: req.user?.role,
      userId: getUserId(req),
    });
    res.status(200).json({
      success: true,
      data: documents,
    });
  } catch (error) {
    next(error);
  }
};

export const createDocument = async (req, res, next) => {
  try {
    const { title, description, academicTermId } = req.body;
    const document = await internshipDocumentService.createDocument({
      file: req.file,
      title,
      description,
      academicTermId: academicTermId || null,
      userId: getUserId(req),
    });

    await logActivity(req, {
      action: "Tải lên tài liệu thực tập",
      module: "INTERNSHIP",
      description: `Đã tải lên tài liệu thực tập: "${title || "Tài liệu"}"`,
      targetId: document._id,
      targetModel: "InternshipDocument",
      status: "SUCCESS",
    });
    res.status(201).json({
      success: true,
      message: "Tải lên tài liệu thực tập thành công",
      data: document,
    });
  } catch (error) {
    next(error);
  }
};

export const deleteDocument = async (req, res, next) => {
  try {
    const { id } = req.params;
    const result = await internshipDocumentService.deleteDocument(
      id,
      getUserId(req),
    );

    await logActivity(req, {
      action: "Xóa tài liệu thực tập",
      module: "INTERNSHIP",
      description: `Đã xóa tài liệu thực tập mã ID: ${id}`,
      targetId: id,
      targetModel: "InternshipDocument",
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

// ==========================================
// 2. Phía Giảng viên Giám sát (GVGS)
// ==========================================

export const getLecturerSupervisedInternships = async (req, res, next) => {
  try {
    const { academicTermId } = req.query;
    const list = await internshipDocumentService.getLecturerSupervisedInternships(
      getUserId(req),
      academicTermId,
    );
    res.status(200).json({
      success: true,
      data: list,
    });
  } catch (error) {
    next(error);
  }
};

export const getLecturerGuides = async (req, res, next) => {
  try {
    const { academicTermId, search, internshipId } = req.query;
    const docs = await internshipDocumentService.getLecturerGuides(
      getUserId(req),
      {
        academicTermId,
        search,
        internshipId,
      },
    );
    res.status(200).json({
      success: true,
      data: docs,
    });
  } catch (error) {
    next(error);
  }
};

export const createLecturerGuide = async (req, res, next) => {
  try {
    const { title, description, scope, internshipId, category, academicTermId } = req.body;
    const doc = await internshipDocumentService.createLecturerGuide({
      userId: getUserId(req),
      file: req.file,
      title,
      description,
      scope,
      internshipId,
      category,
      academicTermId,
    });
    res.status(201).json({
      success: true,
      message: "Tải lên tài liệu hướng dẫn thực tập thành công",
      data: doc,
    });
  } catch (error) {
    next(error);
  }
};

export const updateLecturerGuide = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { title, description, scope, internshipId, category } = req.body;
    const doc = await internshipDocumentService.updateLecturerGuide(
      id,
      getUserId(req),
      {
        title,
        description,
        scope,
        internshipId,
        category,
        file: req.file,
      },
    );
    res.status(200).json({
      success: true,
      message: "Cập nhật tài liệu hướng dẫn thành công",
      data: doc,
    });
  } catch (error) {
    next(error);
  }
};

export const deleteLecturerGuide = async (req, res, next) => {
  try {
    const { id } = req.params;
    const result = await internshipDocumentService.deleteLecturerGuide(
      id,
      getUserId(req),
    );
    res.status(200).json({
      success: true,
      message: result.message,
    });
  } catch (error) {
    next(error);
  }
};

export const getLecturerSubmissions = async (req, res, next) => {
  try {
    const { academicTermId, search, internshipId } = req.query;
    const result = await internshipDocumentService.getLecturerSubmissions(
      getUserId(req),
      {
        academicTermId,
        search,
        internshipId,
      },
    );
    res.status(200).json({
      success: true,
      data: result.submissions,
      stats: result.stats,
      studentsStatus: result.studentsStatus,
    });
  } catch (error) {
    next(error);
  }
};

// ==========================================
// 3. Phía Sinh viên (Student)
// ==========================================

export const getStudentGuides = async (req, res, next) => {
  try {
    const { academicTermId, search } = req.query;
    const data = await internshipDocumentService.getStudentGuides(
      getUserId(req),
      {
        academicTermId,
        search,
      },
    );
    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    next(error);
  }
};

export const getStudentSubmissions = async (req, res, next) => {
  try {
    const { academicTermId } = req.query;
    const docs = await internshipDocumentService.getStudentSubmissions(
      getUserId(req),
      {
        academicTermId,
      },
    );
    res.status(200).json({
      success: true,
      data: docs,
    });
  } catch (error) {
    next(error);
  }
};

export const createStudentSubmission = async (req, res, next) => {
  try {
    const { title, description, category, academicTermId, internshipId } = req.body;
    const doc = await internshipDocumentService.createStudentSubmission({
      userId: getUserId(req),
      file: req.file,
      title,
      description,
      category,
      academicTermId,
      internshipId,
    });
    res.status(201).json({
      success: true,
      message: "Nộp file tài liệu thực tập thành công",
      data: doc,
    });
  } catch (error) {
    next(error);
  }
};

export const deleteStudentSubmission = async (req, res, next) => {
  try {
    const { id } = req.params;
    const result = await internshipDocumentService.deleteStudentSubmission(
      id,
      getUserId(req),
    );
    res.status(200).json({
      success: true,
      message: result.message,
    });
  } catch (error) {
    next(error);
  }
};

export default {
  getDocuments,
  createDocument,
  deleteDocument,
  getLecturerSupervisedInternships,
  getLecturerGuides,
  createLecturerGuide,
  updateLecturerGuide,
  deleteLecturerGuide,
  getLecturerSubmissions,
  getStudentGuides,
  getStudentSubmissions,
  createStudentSubmission,
  deleteStudentSubmission,
};
