import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import InternshipDocument from "../models/InternshipDocument.js";
import Internship from "../models/Internship.js";
import Lecturer from "../models/Lecturer.js";
import Student from "../models/Student.js";
import User from "../models/User.js";
import InternshipReport from "../models/InternshipReport.js";
import Evaluation from "../models/Evaluation.js";
import academicTermService from "./academicTermService.js";
import notificationService from "./notificationService.js";
import AppError from "../utils/AppError.js";
import { escapeRegex } from "../utils/regexUtils.js";
import {
  resolveTargetTerm,
  resolveStudentActiveTerm,
  termFilter,
  assertTermIsWritable,
  assertDocTermWritable,
  sameTerm,
} from "../utils/termGuard.js";
import {
  assertInternshipEditableByStudent,
  checkInternshipReadOnlyForStudent,
} from "../utils/activityLockGuard.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Hàm bổ trợ xóa tệp vật lý an toàn
const unlinkFileSafe = (fileUrl) => {
  if (!fileUrl) return;
  try {
    const diskPath = path.join(
      __dirname,
      "../../public",
      fileUrl.startsWith("/") ? fileUrl : `/${fileUrl}`,
    );
    if (fs.existsSync(diskPath)) {
      fs.unlinkSync(diskPath);
    }
  } catch (err) {
    console.warn("Could not remove file from disk:", err.message);
  }
};

// ==========================================
// 1. Phía Trưởng Bộ Môn (TBM / Quản trị)
// ==========================================

export const getAllDocuments = async ({ academicTermId = null, search = "", userRole = null } = {}) => {
  const scope = await resolveTargetTerm(academicTermId, { allowAll: true, userRole });
  const query = {
    documentType: { $in: ["DEPARTMENT", null] },
    ...termFilter(scope),
  };

  if (search && search.trim()) {
    const searchRegex = { $regex: escapeRegex(search.trim()), $options: "i" };
    query.$or = [
      { fileName: searchRegex },
      { title: searchRegex },
      { description: searchRegex },
    ];
  }

  const documents = await InternshipDocument.find(query)
    .populate("uploadedBy", "fullName email")
    .populate("academicTermId", "termName code")
    .sort({ createdAt: -1 });

  return documents;
};

export const createDocument = async ({
  file,
  title = "",
  description = "",
  academicTermId = null,
  userId = null,
}) => {
  if (!file) {
    throw new AppError("Vui lòng chọn tệp tài liệu để tải lên", 400);
  }

  const fileUrl = `/uploads/internship-documents/${file.filename}`;
  let targetTermId = null;
  try {
    const scope = await resolveTargetTerm(academicTermId, { allowDefaultActive: true, required: true });
    await assertTermIsWritable(scope.termId, "tải lên tài liệu thực tập");
    targetTermId = scope.termId;
  } catch (err) {
    unlinkFileSafe(fileUrl);
    throw err;
  }

  const doc = await InternshipDocument.create({
    academicTermId: targetTermId,
    documentType: "DEPARTMENT",
    title: typeof title === "string" && title.trim() ? title.trim() : file.originalname,
    fileName: file.originalname,
    fileUrl,
    fileSize: file.size,
    fileType: file.mimetype,
    description: typeof description === "string" ? description.trim() : "",
    uploadedBy: userId || null,
  });

  return doc;
};

export const deleteDocument = async (id, userId = null) => {
  const doc = await InternshipDocument.findById(id);
  if (!doc) {
    throw new AppError("Không tìm thấy tệp tài liệu để xóa", 404);
  }

  if (doc.academicTermId) {
    await assertTermIsWritable(doc.academicTermId, "xóa tài liệu thực tập");
  }

  unlinkFileSafe(doc.fileUrl);
  await InternshipDocument.findByIdAndDelete(id);

  return { success: true, message: "Đã xóa tài liệu thực tập thành công" };
};

// ==========================================
// 2. Phía Giảng viên Giám sát (GVGS)
// ==========================================

// 2.1 Lấy danh sách hồ sơ thực tập đang giám sát (dùng cho dropdown chọn sinh viên/hồ sơ)
export const getLecturerSupervisedInternships = async (userId, academicTermId = null) => {
  if (!userId) return [];
  const scope = await resolveTargetTerm(academicTermId);
  const lecturer = await Lecturer.findOne({ userId });
  if (!lecturer) {
    return [];
  }

  const query = {
    lecturerId: lecturer._id,
    status: { $nin: ["CANCELLED"] },
    ...termFilter(scope),
  };

  const internships = await Internship.find(query)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
      select: "studentCode className userId",
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
      select: "studentCode className userId",
    })
    .populate("companyId", "name code")
    .sort({ createdAt: -1 });

  return internships.map((i) => {
    const s1Name = i.studentId?.userId?.fullName || "Sinh viên";
    const s1Code = i.studentId?.studentCode || "";
    const studentLabel = s1Code ? `${s1Name} (${s1Code})` : s1Name;

    return {
      _id: i._id,
      studentId: i.studentId?._id,
      studentLabel,
      companyName: i.companyId?.name || "Chưa có doanh nghiệp",
      position: i.position || "Thực tập sinh",
      academicTermId: i.academicTermId,
    };
  });
};

// 2.2 Lấy danh sách tài liệu hướng dẫn theo quyền sở hữu & vai trò người đăng nhập
export const getLecturerGuides = async (
  userId,
  { academicTermId = null, search = "", internshipId = null } = {},
) => {
  if (!userId) return [];
  const user = await User.findById(userId).select("role email").lean();
  if (!user) return [];

  let lecturer = await Lecturer.findOne({ userId });
  if (!lecturer && user.email) {
    lecturer = await Lecturer.findOne({ email: user.email.toLowerCase() });
  }

  const isTbmOrAdmin = user.role === "TBM" || user.role === "ADMIN";
  const queryConditions = [];

  if (isTbmOrAdmin) {
    // TBM / ADMIN: giữ nguyên quyền quản lý tài liệu của TBM/Khoa và tài liệu do chính TBM tải lên
    queryConditions.push({
      documentType: { $in: ["GUIDE", "DEPARTMENT", null] },
    });

    if (internshipId && internshipId !== "ALL") {
      queryConditions.push({ internshipId });
    } else {
      const tbmOrClauses = [
        { uploadedBy: userId },
        { supervisorId: null },
        { documentType: "DEPARTMENT" },
      ];
      if (lecturer) {
        tbmOrClauses.push({ supervisorId: lecturer._id });
      }
      queryConditions.push({ $or: tbmOrClauses });
    }
  } else {
    // Giảng viên (LECTURER): CHỈ hiển thị tài liệu hướng dẫn (GUIDE) do chính giảng viên đang đăng nhập tải lên
    // Không hiển thị tài liệu do TBM hoặc giảng viên khác tải lên
    queryConditions.push({ documentType: "GUIDE" });

    const ownerClauses = [{ uploadedBy: userId }];
    if (lecturer) {
      // Tương thích dữ liệu cũ nếu thiếu uploadedBy nhưng thuộc đúng supervisorId của giảng viên này
      ownerClauses.push({ supervisorId: lecturer._id, uploadedBy: null });
    }
    queryConditions.push({ $or: ownerClauses });

    if (internshipId && internshipId !== "ALL") {
      queryConditions.push({ internshipId });
    }
  }

  const scope = await resolveTargetTerm(academicTermId);
  queryConditions.push(termFilter(scope));

  if (search && search.trim()) {
    const searchRegex = { $regex: escapeRegex(search.trim()), $options: "i" };
    queryConditions.push({
      $or: [
        { fileName: searchRegex },
        { title: searchRegex },
        { description: searchRegex },
        { category: searchRegex },
      ],
    });
  }

  const docs = await InternshipDocument.find({ $and: queryConditions })
    .populate({
      path: "internshipId",
      populate: [
        {
          path: "studentId",
          populate: { path: "userId", select: "fullName" },
          select: "studentCode userId",
        },
        { path: "companyId", select: "name" },
      ],
      select: "position studentId companyId",
    })
    .populate("uploadedBy", "fullName email role")
    .populate("academicTermId", "termName code")
    .sort({ createdAt: -1 });

  return docs;
};

// 2.3 Thêm mới tài liệu hướng dẫn
export const createLecturerGuide = async ({
  userId,
  file,
  title = "",
  description = "",
  scope = "ALL",
  internshipId = null,
  category = "Tài liệu hướng dẫn",
  academicTermId = null,
}) => {
  let lecturer = await Lecturer.findOne({ userId }).populate("userId", "fullName");
  if (!lecturer) {
    const user = await User.findById(userId);
    if (user) {
      if (user.email) {
        lecturer = await Lecturer.findOne({ email: user.email.toLowerCase() }).populate("userId", "fullName");
      }
      if (!lecturer && (user.role === "ADMIN" || user.role === "TBM")) {
        lecturer = await Lecturer.findOne().populate("userId", "fullName");
      }
    }
  }
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên của bạn", 404);
  }

  if (!file) {
    throw new AppError("Vui lòng chọn tệp tài liệu để tải lên", 400);
  }

  const fileUrl = `/uploads/internship-documents/${file.filename}`;
  let targetTermId = null;
  const normalizedScope = scope === "SPECIFIC" ? "SPECIFIC" : "ALL";
  let targetInternshipId = null;

  try {
    const termScope = await resolveTargetTerm(academicTermId, { allowDefaultActive: true, required: true });
    targetTermId = termScope.termId;
    await assertTermIsWritable(targetTermId, "tải lên tài liệu hướng dẫn thực tập");

    if (normalizedScope === "SPECIFIC") {
      if (!internshipId) {
        throw new AppError("Vui lòng chọn sinh viên / hồ sơ thực tập cụ thể", 400);
      }
      const internship = await Internship.findOne({
        _id: internshipId,
        lecturerId: lecturer._id,
      });
      if (!internship) {
        throw new AppError("Không tìm thấy hồ sơ thực tập do bạn hướng dẫn", 404);
      }
      await assertDocTermWritable(internship, "tải lên tài liệu hướng dẫn thực tập");
      if (internship.academicTermId && !sameTerm(internship.academicTermId, targetTermId)) {
        throw new AppError("Hồ sơ thực tập không thuộc học kỳ đang chọn", 400, "TERM_MISMATCH");
      }
      targetInternshipId = internship._id;
    }
  } catch (err) {
    unlinkFileSafe(fileUrl);
    throw err;
  }

  const doc = await InternshipDocument.create({
    academicTermId: targetTermId || null,
    supervisorId: lecturer._id,
    internshipId: targetInternshipId,
    documentType: "GUIDE",
    scope: normalizedScope,
    category: typeof category === "string" && category.trim() ? category.trim() : "Tài liệu hướng dẫn",
    title: typeof title === "string" && title.trim() ? title.trim() : file.originalname,
    fileName: file.originalname,
    fileUrl,
    fileSize: file.size,
    fileType: file.mimetype,
    description: typeof description === "string" ? description.trim() : "",
    uploadedBy: userId,
  });

  // Gửi thông báo đến sinh viên
  try {
    const lecturerName = lecturer.userId?.fullName || "Giảng viên giám sát";
    const notifTitle = `GVGS ${lecturerName} đã đăng 1 tài liệu`;
    const notifMessage = `Giảng viên giám sát đã đăng tài liệu mới: "${file.originalname}".`;
    const recipientUserIds = new Set();

    if (normalizedScope === "SPECIFIC" && targetInternshipId) {
      const specificInternship = await Internship.findById(targetInternshipId)
        .populate({ path: "studentId", select: "userId" })
        .populate({ path: "secondStudentId", select: "userId" });

      if (specificInternship?.studentId?.userId) {
        recipientUserIds.add(specificInternship.studentId.userId.toString());
      }
      if (specificInternship?.secondStudentId?.userId) {
        recipientUserIds.add(specificInternship.secondStudentId.userId.toString());
      }
    } else {
      const queryInternships = {
        lecturerId: lecturer._id,
        status: { $nin: ["CANCELLED"] },
        academicTermId: targetTermId,
      };
      const supervisedList = await Internship.find(queryInternships)
        .populate({ path: "studentId", select: "userId" })
        .populate({ path: "secondStudentId", select: "userId" });

      for (const i of supervisedList) {
        if (i.studentId?.userId) {
          recipientUserIds.add(i.studentId.userId.toString());
        }
        if (i.secondStudentId?.userId) {
          recipientUserIds.add(i.secondStudentId.userId.toString());
        }
      }
    }

    for (const recipientId of recipientUserIds) {
      await notificationService.createNotification({
        recipientId,
        type: "INTERNSHIP",
        title: notifTitle,
        message: notifMessage,
        referenceId: doc._id,
        referenceModel: "Internship",
        link: "/student/internship/documents",
      });
    }
  } catch (notifErr) {
    console.warn("[InternshipDocument] Notification error to students:", notifErr.message);
  }

  return doc;
};

// 2.4 Chỉnh sửa tài liệu hướng dẫn
export const updateLecturerGuide = async (
  id,
  userId,
  { title, description, scope, internshipId, category, file = null } = {},
) => {
  let lecturer = await Lecturer.findOne({ userId });
  const user = await User.findById(userId);
  if (!lecturer && user && user.email) {
    lecturer = await Lecturer.findOne({ email: user.email.toLowerCase() });
  }

  const doc = await InternshipDocument.findById(id);
  if (!doc) {
    throw new AppError("Không tìm thấy tài liệu cần cập nhật", 404);
  }

  const isTbmOrAdmin = Boolean(user && (user.role === "ADMIN" || user.role === "TBM"));
  const isOwner = isTbmOrAdmin
    ? true
    : doc.documentType === "GUIDE" &&
      (doc.uploadedBy
        ? doc.uploadedBy.toString() === userId.toString()
        : Boolean(lecturer && doc.supervisorId?.toString() === lecturer._id.toString()));

  if (!isOwner) {
    throw new AppError("Bạn không có quyền chỉnh sửa tài liệu này", 403);
  }

  if (doc.academicTermId) {
    await assertTermIsWritable(doc.academicTermId, "chỉnh sửa tài liệu hướng dẫn thực tập");
  } else if (doc.internshipId) {
    const parentIntern = await Internship.findById(doc.internshipId).lean();
    if (parentIntern) {
      await assertDocTermWritable(parentIntern, "chỉnh sửa tài liệu hướng dẫn thực tập");
    }
  }

  if (typeof title === "string" && title.trim()) {
    doc.title = title.trim();
  }
  if (typeof description === "string") {
    doc.description = description.trim();
  }
  if (typeof category === "string" && category.trim()) {
    doc.category = category.trim();
  }

  if (scope !== undefined) {
    const normalizedScope = scope === "SPECIFIC" ? "SPECIFIC" : "ALL";
    doc.scope = normalizedScope;
    if (normalizedScope === "SPECIFIC") {
      if (internshipId) {
        const internship = await Internship.findOne({
          _id: internshipId,
          lecturerId: lecturer?._id || doc.supervisorId,
        });
        if (!internship) {
          throw new AppError("Không tìm thấy hồ sơ thực tập do bạn hướng dẫn", 404);
        }
        doc.internshipId = internship._id;
      }
    } else {
      doc.internshipId = null;
    }
  }

  // Nếu có tải lên file mới thay thế
  if (file) {
    unlinkFileSafe(doc.fileUrl);
    doc.fileUrl = `/uploads/internship-documents/${file.filename}`;
    doc.fileName = file.originalname;
    doc.fileSize = file.size;
    doc.fileType = file.mimetype;
    if (!title || !title.trim()) {
      doc.title = file.originalname;
    }
  }

  await doc.save();
  return doc;
};

// 2.5 Xóa tài liệu hướng dẫn
export const deleteLecturerGuide = async (id, userId) => {
  let lecturer = await Lecturer.findOne({ userId });
  const user = await User.findById(userId);
  if (!lecturer && user && user.email) {
    lecturer = await Lecturer.findOne({ email: user.email.toLowerCase() });
  }

  const doc = await InternshipDocument.findById(id);
  if (!doc) {
    throw new AppError("Không tìm thấy tài liệu cần xóa", 404);
  }

  const isTbmOrAdmin = Boolean(user && (user.role === "ADMIN" || user.role === "TBM"));
  const isOwner = isTbmOrAdmin
    ? true
    : doc.documentType === "GUIDE" &&
      (doc.uploadedBy
        ? doc.uploadedBy.toString() === userId.toString()
        : Boolean(lecturer && doc.supervisorId?.toString() === lecturer._id.toString()));

  if (!isOwner) {
    throw new AppError("Bạn không có quyền xóa tài liệu này", 403);
  }

  if (doc.academicTermId) {
    await assertTermIsWritable(doc.academicTermId, "xóa tài liệu thực tập");
  }

  // Kiểm soát quyền gỡ file theo trạng thái điểm sinh viên nếu là tài liệu nộp
  if (doc.internshipId) {
    const internship = await Internship.findById(doc.internshipId);
    if (internship) {
      await assertDocTermWritable(internship, "xóa tài liệu thực tập");
      if (internship.isScorePublished || internship.scorePublishStatus === "PUBLISHED") {
        throw new AppError("Không thể gỡ file vì điểm đã được công bố", 400);
      }
      const evalDoc = await Evaluation.findOne({
        evaluationType: "INTERNSHIP",
        targetId: internship._id,
      });
      if (evalDoc?.isScorePublished || evalDoc?.scorePublishStatus === "PUBLISHED") {
        throw new AppError("Không thể gỡ file vì điểm đã được công bố", 400);
      }
      const hasScore =
        (evalDoc && evalDoc.score !== null && evalDoc.score !== undefined && !isNaN(evalDoc.score)) ||
        internship.hasGraded;
      if (hasScore) {
        throw new AppError("Không thể gỡ file vì sinh viên đã được chấm điểm", 400);
      }
    }
  }

  unlinkFileSafe(doc.fileUrl);
  await InternshipDocument.findByIdAndDelete(id);

  return { success: true, message: "Đã xóa tài liệu hướng dẫn thành công" };
};

// 2.6 Xem danh sách file do sinh viên nộp lên (với thống kê nộp/chưa nộp)
export const getLecturerSubmissions = async (
  userId,
  { academicTermId = null, search = "", internshipId = null } = {},
) => {
  if (!userId) return { submissions: [], stats: { totalStudents: 0, submittedCount: 0, notSubmittedCount: 0 }, studentsStatus: [] };
  const lecturer = await Lecturer.findOne({ userId });
  if (!lecturer) {
    return { submissions: [], stats: { totalStudents: 0, submittedCount: 0, notSubmittedCount: 0 }, studentsStatus: [] };
  }

  // 1. Lấy toàn bộ danh sách sinh viên đang giám sát trong đúng học kỳ
  const scope = await resolveTargetTerm(academicTermId);
  const internshipQuery = {
    lecturerId: lecturer._id,
    status: { $nin: ["CANCELLED"] },
    ...termFilter(scope),
  };

  const supervisedInternships = await Internship.find(internshipQuery)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
      select: "studentCode className userId",
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
      select: "studentCode className userId",
    })
    .populate("companyId", "name code")
    .sort({ createdAt: -1 });

  const supervisedInternshipIds = supervisedInternships.map((i) => i._id);

  // 2. Lấy danh sách submissions CHỈ thuộc các hồ sơ thực tập trong học kỳ này
  const submissionQuery = {
    documentType: "SUBMISSION",
    internshipId: { $in: supervisedInternshipIds },
  };

  if (internshipId && internshipId !== "ALL") {
    const allowed = supervisedInternshipIds.some((id) => String(id) === String(internshipId));
    if (!allowed) {
      throw new AppError(
        "Bạn không có quyền xem tài liệu của sinh viên không thuộc danh sách giám sát của bạn",
        403,
      );
    }
    submissionQuery.internshipId = internshipId;
  }

  let submissions = await InternshipDocument.find(submissionQuery)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
      select: "studentCode className userId",
    })
    .populate({
      path: "internshipId",
      populate: { path: "companyId", select: "name" },
      select: "position companyId isScorePublished scorePublishStatus hasGraded",
    })
    .populate("uploadedBy", "fullName email")
    .populate("academicTermId", "termName code")
    .sort({ createdAt: -1 });

  // Đồng bộ hai chiều: Đảm bảo các hồ sơ thực tập đã có file báo cáo (reportFile) xuất hiện đầy đủ trong submissions
  for (const i of supervisedInternships) {
    if (i.reportFile?.fileUrl) {
      const alreadyInDocs = submissions.some(
        (s) => s.internshipId?._id && s.internshipId._id.toString() === i._id.toString()
      );

      if (!alreadyInDocs) {
        try {
          const newDoc = await InternshipDocument.create({
            academicTermId: i.academicTermId || null,
            supervisorId: lecturer._id,
            internshipId: i._id,
            studentId: i.studentId?._id || null,
            documentType: "SUBMISSION",
            scope: "SPECIFIC",
            title: i.reportFile.originalName || "Báo cáo thực tập",
            fileName: i.reportFile.fileName || i.reportFile.originalName || "bao_cao_thuc_tap.docx",
            fileUrl: i.reportFile.fileUrl,
            fileSize: i.reportFile.fileSize || 0,
            fileType: i.reportFile.fileType || "application/octet-stream",
            category: "Báo cáo thực tập",
            description: "File báo cáo thực tập đồng bộ từ hồ sơ thực tập",
            status: "SUBMITTED",
            uploadedBy: i.studentId?.userId?._id || null,
            createdAt: i.reportFile.uploadedAt || new Date(),
          });

          const populatedNewDoc = await InternshipDocument.findById(newDoc._id)
            .populate({
              path: "studentId",
              populate: { path: "userId", select: "fullName email phone" },
              select: "studentCode className userId",
            })
            .populate({
              path: "internshipId",
              populate: { path: "companyId", select: "name" },
              select: "position companyId isScorePublished scorePublishStatus hasGraded",
            })
            .populate("uploadedBy", "fullName email")
            .populate("academicTermId", "termName code");

          if (populatedNewDoc) {
            submissions.unshift(populatedNewDoc);
          }
        } catch (syncErr) {
          console.warn("[getLecturerSubmissions] Auto-sync doc error:", syncErr.message);
        }
      }
    }
  }

  // Lọc bỏ các bản ghi báo cáo đã bị gỡ
  const noReportInternshipIds = new Set(
    supervisedInternships
      .filter((i) => !i.reportFile || !i.reportFile.fileUrl)
      .map((i) => i._id.toString()),
  );
  submissions = submissions.filter((s) => {
    const iId = s.internshipId?._id ? s.internshipId._id.toString() : s.internshipId?.toString();
    if (iId && noReportInternshipIds.has(iId) && /báo cáo/i.test(s.category || "")) {
      return false;
    }
    return true;
  });

  // Khử trùng lặp file báo cáo cho cùng 1 hồ sơ thực tập (chỉ giữ bản mới nhất đang có hiệu lực)
  const seenReportByInternship = new Set();
  submissions = submissions.filter((s) => {
    if (/báo cáo/i.test(s.category || "")) {
      const iId = s.internshipId?._id ? s.internshipId._id.toString() : s.internshipId?.toString();
      if (iId) {
        if (seenReportByInternship.has(iId)) return false;
        seenReportByInternship.add(iId);
      }
    }
    return true;
  });

  // Gắn thông tin điểm và trạng thái công bố điểm vào từng submission
  const allSupervisedInternshipIds = supervisedInternships.map((i) => i._id);
  const evaluations = await Evaluation.find({
    evaluationType: "INTERNSHIP",
    targetId: { $in: allSupervisedInternshipIds },
  }).lean();

  const evalMap = new Map();
  evaluations.forEach((ev) => {
    evalMap.set(ev.targetId.toString(), ev);
  });
  const internshipMap = new Map();
  supervisedInternships.forEach((i) => {
    internshipMap.set(i._id.toString(), i);
  });

  submissions = submissions.map((sub) => {
    const sObj = sub.toObject ? sub.toObject() : { ...sub };
    const iId = sObj.internshipId?._id
      ? sObj.internshipId._id.toString()
      : sObj.internshipId?.toString();
    const ev = iId ? evalMap.get(iId) || null : null;
    const internDoc = iId ? internshipMap.get(iId) || null : null;

    const isPublished = Boolean(
      sObj.internshipId?.isScorePublished ||
      sObj.internshipId?.scorePublishStatus === "PUBLISHED" ||
      internDoc?.isScorePublished ||
      internDoc?.scorePublishStatus === "PUBLISHED" ||
      ev?.isScorePublished ||
      ev?.scorePublishStatus === "PUBLISHED"
    );

    const hasScore = Boolean(
      (ev && ev.score !== null && ev.score !== undefined && !isNaN(ev.score)) ||
      (sObj.internshipId?.evaluation && sObj.internshipId.evaluation.score !== null && sObj.internshipId.evaluation.score !== undefined) ||
      sObj.internshipId?.hasGraded ||
      internDoc?.hasGraded
    );

    if (sObj.internshipId && typeof sObj.internshipId === "object") {
      sObj.internshipId.evaluation = ev;
      sObj.internshipId.isScorePublished = isPublished;
      sObj.internshipId.hasScore = hasScore;
    }

    sObj.evaluation = ev;
    sObj.isScorePublished = isPublished;
    sObj.hasScore = hasScore;

    return sObj;
  });

  // Lọc theo search (nếu có)
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    submissions = submissions.filter((sub) => {
      const fileNameMatch = sub.fileName?.toLowerCase().includes(q);
      const titleMatch = sub.title?.toLowerCase().includes(q);
      const descMatch = sub.description?.toLowerCase().includes(q);
      const categoryMatch = sub.category?.toLowerCase().includes(q);
      const studentNameMatch = sub.studentId?.userId?.fullName?.toLowerCase().includes(q);
      const studentCodeMatch = sub.studentId?.studentCode?.toLowerCase().includes(q);
      const companyMatch = sub.internshipId?.companyId?.name?.toLowerCase().includes(q);
      return fileNameMatch || titleMatch || descMatch || categoryMatch || studentNameMatch || studentCodeMatch || companyMatch;
    });
  }

  // 3. Tính toán thống kê ai đã nộp và ai chưa nộp
  const submittedStudentIdSet = new Set();
  const submissionCountByStudent = {};

  for (const s of submissions) {
    if (s.studentId?._id) {
      const sId = s.studentId._id.toString();
      submittedStudentIdSet.add(sId);
      submissionCountByStudent[sId] = (submissionCountByStudent[sId] || 0) + 1;
    }
  }

  const studentsStatus = [];
  for (const i of supervisedInternships) {
    if (i.studentId) {
      const sId = i.studentId._id.toString();
      const count = submissionCountByStudent[sId] || 0;
      studentsStatus.push({
        internshipId: i._id,
        studentId: sId,
        studentName: i.studentId.userId?.fullName || "Sinh viên",
        studentCode: i.studentId.studentCode || "",
        className: i.studentId.className || "",
        companyName: i.companyId?.name || "Chưa có",
        position: i.position || "",
        submissionCount: count,
        hasSubmitted: count > 0,
      });
    }
    if (i.secondStudentId) {
      const sId = i.secondStudentId._id.toString();
      const count = submissionCountByStudent[sId] || 0;
      studentsStatus.push({
        internshipId: i._id,
        studentId: sId,
        studentName: i.secondStudentId.userId?.fullName || "Sinh viên 2",
        studentCode: i.secondStudentId.studentCode || "",
        className: i.secondStudentId.className || "",
        companyName: i.companyId?.name || "Chưa có",
        position: i.position || "",
        submissionCount: count,
        hasSubmitted: count > 0,
      });
    }
  }

  const totalStudents = studentsStatus.length;
  const submittedCount = studentsStatus.filter((s) => s.hasSubmitted).length;
  const notSubmittedCount = totalStudents - submittedCount;

  return {
    submissions,
    stats: {
      totalStudents,
      submittedCount,
      notSubmittedCount,
    },
    studentsStatus,
  };
};

// ==========================================
// 3. Phía Sinh viên (Student)
// ==========================================

// 3.1 Lấy danh sách tài liệu từ giảng viên giám sát & tài liệu hướng dẫn chung
export const getStudentGuides = async (
  userId,
  { academicTermId = null, search = "" } = {},
) => {
  if (!userId) {
    return {
      hasInternship: false,
      internship: null,
      supervisor: null,
      documents: [],
      canSubmit: false,
      submitBlockReason: "Vui lòng đăng nhập để thực hiện",
    };
  }

  const student = await Student.findOne({ userId });
  if (!student) {
    return {
      hasInternship: false,
      internship: null,
      supervisor: null,
      documents: [],
      canSubmit: false,
      submitBlockReason: "Không tìm thấy thông tin sinh viên",
    };
  }

  const scope = await resolveStudentActiveTerm(academicTermId, { required: false });
  const targetTermId = scope.termId;

  // Tìm hồ sơ thực tập của sinh viên CHỈ trong học kỳ được chọn (KHÔNG fallback sang học kỳ cũ)
  const internshipQuery = {
    $or: [{ studentId: student._id }, { secondStudentId: student._id }],
    ...termFilter(scope),
  };

  const populateSupervisor = {
    path: "lecturerId",
    populate: { path: "userId", select: "fullName email phone" },
    select: "academicTitle userId lecturerCode",
  };

  const internship = await Internship.findOne(internshipQuery)
    .populate(populateSupervisor)
    .populate("companyId", "name code address")
    .sort({ createdAt: -1 });

  const hasInternship = Boolean(internship);
  const isApproved =
    hasInternship &&
    (Boolean(internship.approvedAt) ||
      Boolean(internship.lecturerId) ||
      ["APPROVED", "INTERNING", "PENDING_SUPERVISOR_ACCEPTANCE", "COMPLETED"].includes(internship.status)) &&
    internship.status !== "CANCELLED" &&
    internship.status !== "REJECTED" &&
    !internship.rejectedAt;
  const isPending = hasInternship && !isApproved && internship.status === "PENDING";
  const hasSupervisor = Boolean(isApproved && internship?.lecturerId);

  let submitBlockReason = "";
  if (!hasInternship) {
    submitBlockReason = "Bạn chưa đăng ký thực tập doanh nghiệp. Vui lòng đăng ký thực tập trước.";
  } else if (!isApproved) {
    if (isPending) {
      submitBlockReason = "Hồ sơ thực tập của bạn đang chờ phê duyệt. Bạn chỉ có thể nộp tài liệu sau khi hồ sơ được duyệt.";
    } else {
      submitBlockReason = "Hồ sơ thực tập của bạn không ở trạng thái hợp lệ để nộp tài liệu.";
    }
  } else if (!internship?.lecturerId) {
    submitBlockReason = "Hồ sơ thực tập của bạn chưa được phân công Giảng viên giám sát.";
  }

  // Xây dựng điều kiện truy vấn tài liệu:
  // 1. Phải là tài liệu hướng dẫn / biểu mẫu chung hoặc riêng (không lấy file nộp bài SUBMISSION)
  const guideTypeFilter = {
    documentType: { $in: ["GUIDE", "DEPARTMENT", null] },
  };

  // 2. Phân quyền hiển thị theo phạm vi:
  // - Tài liệu chung (scope: ALL, hoặc supervisorId null, hoặc documentType DEPARTMENT) -> sinh viên nào thuộc kỳ cũng xem được
  // - Tài liệu riêng do GVGS tải lên -> sinh viên được GVGS đó hướng dẫn xem được
  let scopeFilter;
  if (hasSupervisor) {
    scopeFilter = {
      $or: [
        { scope: "ALL" },
        { supervisorId: null },
        { documentType: "DEPARTMENT" },
        { supervisorId: internship.lecturerId._id, internshipId: internship._id },
        { supervisorId: internship.lecturerId._id, scope: "ALL" },
      ],
    };
  } else {
    scopeFilter = {
      $or: [
        { scope: "ALL" },
        { supervisorId: null },
        { documentType: "DEPARTMENT" },
      ],
    };
  }

  const queryConditions = [guideTypeFilter, scopeFilter];

  // 3. Lọc chặt theo học kỳ đang chọn
  queryConditions.push(termFilter(scope));

  // 4. Tìm kiếm từ khóa nếu người dùng nhập
  if (typeof search === "string" && search.trim()) {
    const searchRegex = { $regex: escapeRegex(search.trim()), $options: "i" };
    queryConditions.push({
      $or: [
        { fileName: searchRegex },
        { title: searchRegex },
        { description: searchRegex },
        { category: searchRegex },
      ],
    });
  }

  const docs = await InternshipDocument.find({ $and: queryConditions })
    .populate({
      path: "supervisorId",
      populate: { path: "userId", select: "fullName email" },
      select: "academicTitle userId lecturerCode",
    })
    .populate("academicTermId", "termName code")
    .sort({ createdAt: -1 });

  const isReadOnlyLocked = internship
    ? await checkInternshipReadOnlyForStudent(internship)
    : false;

  return {
    hasInternship,
    internship: internship
      ? {
          _id: internship._id,
          companyName: internship.companyId?.name || "Chưa có",
          position: internship.position || "Thực tập sinh",
          status: internship.status,
        }
      : null,
    supervisor: internship?.lecturerId || null,
    documents: docs,
    canSubmit: hasSupervisor && !isReadOnlyLocked,
    isReadOnlyLocked,
    submitBlockReason,
  };
};

// 3.2 Lấy danh sách file sinh viên đã nộp
export const getStudentSubmissions = async (userId, { academicTermId = null } = {}) => {
  if (!userId) return [];
  const student = await Student.findOne({ userId });
  if (!student) {
    return [];
  }

  // 1. Xác định học kỳ ACTIVE cho sinh viên
  const scope = await resolveStudentActiveTerm(academicTermId, { required: false });

  // 2. Tìm hồ sơ thực tập của sinh viên CHỈ trong học kỳ được chọn (KHÔNG fallback sang học kỳ khác)
  let internship = await Internship.findOne({
    $or: [{ studentId: student._id }, { secondStudentId: student._id }],
    status: { $in: ["INTERNING", "APPROVED", "PENDING_SUPERVISOR_ACCEPTANCE"] },
    ...termFilter(scope),
  }).sort({ createdAt: -1 });

  // Nếu không có hồ sơ đang thực tập trong kỳ này, tìm hồ sơ hợp lệ (VD: COMPLETED) trong CÙNG học kỳ này
  if (!internship) {
    internship = await Internship.findOne({
      $or: [{ studentId: student._id }, { secondStudentId: student._id }],
      status: { $nin: ["CANCELLED", "REJECTED"] },
      ...termFilter(scope),
    }).sort({ createdAt: -1 });
  }

  // Nếu không có hồ sơ thực tập nào hợp lệ, sinh viên chưa có tài liệu nào để hiển thị
  if (!internship) {
    return [];
  }

  // 3. Lấy báo cáo thực tập (FINAL) để đối chiếu trạng thái đánh giá chính xác nhất
  const finalReport = await InternshipReport.findOne({
    internshipId: internship._id,
    reportType: "FINAL",
  });

  // 4. Truy vấn danh sách tài liệu sinh viên đã nộp thuộc ĐÚNG hồ sơ thực tập hiện tại
  // Tuyệt đối không dùng $or theo studentId đơn lẻ để tránh lấy nhầm file của hồ sơ cũ
  const docQuery = {
    internshipId: internship._id,
    documentType: "SUBMISSION",
  };

  const submissions = await InternshipDocument.find(docQuery)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email" },
      select: "studentCode className userId",
    })
    .populate("uploadedBy", "fullName email")
    .sort({ createdAt: -1 });

  // Trả về dữ liệu kèm trạng thái đánh giá chính xác từ Giảng viên
  return submissions.map((doc) => {
    const item = doc.toObject ? doc.toObject() : { ...doc };
    if (/báo cáo/i.test(item.category || "") && finalReport) {
      if (["REVIEWING", "APPROVED", "REJECTED"].includes(finalReport.status)) {
        item.status = finalReport.status;
      }
      item.lecturerComment = finalReport.lecturerComment || item.lecturerComment || null;
      item.lecturerScore =
        finalReport.lecturerScore !== undefined && finalReport.lecturerScore !== null
          ? finalReport.lecturerScore
          : (item.lecturerScore || null);
      item.reviewedAt = finalReport.reviewedAt || item.reviewedAt || null;
    }
    return item;
  });
};

// 3.3 Sinh viên nộp file cho giảng viên giám sát
export const createStudentSubmission = async ({
  userId,
  file,
  title,
  description,
  category,
  academicTermId = null,
  internshipId = null,
}) => {
  const uploadedFileUrl = file?.filename ? `/uploads/internship-documents/${file.filename}` : null;
  const student = await Student.findOne({ userId }).populate("userId", "fullName");
  if (!student) {
    unlinkFileSafe(uploadedFileUrl);
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  if (!file) {
    throw new AppError("Vui lòng chọn tệp tài liệu để nộp", 400);
  }

  // 1. Xác định ĐÚNG hồ sơ thực tập thuộc học kỳ đang chọn (KHÔNG fallback sang học kỳ khác)
  let internship = null;
  try {
    if (internshipId) {
      internship = await Internship.findOne({
        _id: internshipId,
        $or: [{ studentId: student._id }, { secondStudentId: student._id }],
      });
      if (!internship) {
        throw new AppError("Không tìm thấy hồ sơ thực tập hợp lệ của bạn.", 404);
      }
      if (academicTermId) {
        const scope = await resolveStudentActiveTerm(academicTermId, { required: true });
        if (!sameTerm(internship.academicTermId, scope.termId)) {
          throw new AppError("Hồ sơ thực tập không thuộc học kỳ hiện tại.", 403, "TERM_ACCESS_DENIED");
        }
      }
    } else {
      const scope = await resolveStudentActiveTerm(academicTermId, { required: true });
      internship = await Internship.findOne({
        $or: [{ studentId: student._id }, { secondStudentId: student._id }],
        status: { $in: ["INTERNING", "APPROVED", "PENDING_SUPERVISOR_ACCEPTANCE"] },
        ...termFilter(scope),
      }).sort({ createdAt: -1 });

      if (!internship) {
        internship = await Internship.findOne({
          $or: [{ studentId: student._id }, { secondStudentId: student._id }],
          status: { $nin: ["CANCELLED", "REJECTED"] },
          ...termFilter(scope),
        }).sort({ createdAt: -1 });
      }
    }

    if (!internship) {
      throw new AppError(
        "Bạn chưa đăng ký thực tập doanh nghiệp trong học kỳ này. Vui lòng đăng ký thực tập trước khi nộp file tài liệu.",
        403,
      );
    }

    // Chặn nộp tài liệu vào học kỳ không ACTIVE
    await assertDocTermWritable(internship, "nộp tài liệu thực tập", { requireActive: true });

    // Chặn thao tác nếu hồ sơ TTDN đã hoàn thành và kết quả đã được công bố
    await assertInternshipEditableByStudent(internship);
  } catch (err) {
    unlinkFileSafe(uploadedFileUrl);
    throw err;
  }

  const isApproved =
    (Boolean(internship.approvedAt) ||
      Boolean(internship.lecturerId) ||
      ["APPROVED", "INTERNING", "PENDING_SUPERVISOR_ACCEPTANCE", "COMPLETED"].includes(internship.status)) &&
    internship.status !== "CANCELLED" &&
    internship.status !== "REJECTED" &&
    !internship.rejectedAt;

  if (!isApproved) {
    unlinkFileSafe(uploadedFileUrl);
    if (internship.status === "PENDING") {
      throw new AppError(
        "Hồ sơ thực tập của bạn đang chờ phê duyệt. Bạn chỉ có thể nộp tài liệu sau khi hồ sơ được duyệt thành công.",
        403,
      );
    }
    throw new AppError(
      "Hồ sơ thực tập của bạn không ở trạng thái hợp lệ để nộp file tài liệu.",
      403,
    );
  }

  // 2. Xử lý an toàn dữ liệu đầu vào (không gọi .trim() trực tiếp nếu chưa kiểm tra type)
  const safeTitle =
    typeof title === "string" && title.trim() ? title.trim() : file.originalname;

  const safeCategory =
    typeof category === "string" && category.trim()
      ? category.trim()
      : "Báo cáo thực tập";

  const safeDescription =
    typeof description === "string" ? description.trim() : "";

  const isReportCategory = /báo cáo/i.test(safeCategory);
  if (isReportCategory) {
    const existingDoc = await InternshipDocument.findOne({
      internshipId: internship._id,
      documentType: "SUBMISSION",
      category: { $regex: /báo cáo/i },
    });
    const finalReport = await InternshipReport.findOne({
      internshipId: internship._id,
      reportType: "FINAL",
    });

    const isRejected =
      existingDoc?.status === "REJECTED" ||
      finalReport?.status === "REJECTED" ||
      finalReport?.status === "NEEDS_REVISION";

    if (existingDoc && !isRejected) {
      if (file.filename) {
        unlinkFileSafe(`/uploads/internship-documents/${file.filename}`);
      }
      throw new AppError(
        "Hồ sơ thực tập đã có file báo cáo đang có hiệu lực. Vui lòng gỡ file cũ trước khi nộp file mới.",
        400,
      );
    }

    // Nếu file cũ đã bị Yêu cầu chỉnh sửa (REJECTED), dọn dẹp file cũ để thay thế bằng phiên bản mới
    if (existingDoc && isRejected) {
      unlinkFileSafe(existingDoc.fileUrl);
      await InternshipDocument.findByIdAndDelete(existingDoc._id);
    }
  }

  const fileUrl = `/uploads/internship-documents/${file.filename}`;

  const doc = await InternshipDocument.create({
    academicTermId: internship.academicTermId || null,
    supervisorId: internship.lecturerId || null,
    internshipId: internship._id,
    studentId: student._id,
    documentType: "SUBMISSION",
    scope: "SPECIFIC",
    title: safeTitle,
    fileName: file.originalname,
    fileUrl,
    fileSize: file.size,
    fileType: file.mimetype,
    category: safeCategory,
    description: safeDescription,
    status: "SUBMITTED",
    uploadedBy: userId,
  });

  // Đồng bộ sang Internship.reportFile và InternshipReport (FINAL) nếu tài liệu thuộc loại Báo cáo thực tập
  if (isReportCategory) {
    try {
      internship.reportFile = {
        originalName: file.originalname,
        fileName: file.filename,
        fileUrl,
        fileSize: file.size,
        fileType: file.mimetype,
        uploadedAt: new Date(),
      };
      await internship.save();

      let finalReport = await InternshipReport.findOne({
        internshipId: internship._id,
        reportType: "FINAL",
      });
      if (finalReport) {
        finalReport.file = {
          originalName: file.originalname,
          fileName: file.filename,
          fileUrl,
          mimeType: file.mimetype,
          size: file.size,
          category: "Báo cáo thực tập",
          uploadedAt: new Date(),
        };
        finalReport.fileCategory = "Báo cáo thực tập";
        finalReport.status = "SUBMITTED";
        finalReport.submittedAt = new Date();
        finalReport.lecturerComment = null;
        finalReport.lecturerScore = null;
        finalReport.reviewedAt = null;
        await finalReport.save();
      } else {
        await InternshipReport.create({
          internshipId: internship._id,
          studentId: student._id,
          reportType: "FINAL",
          title: "Báo cáo thực tập doanh nghiệp (Bản chính thức)",
          content: "File báo cáo tổng kết thực tập doanh nghiệp đã nộp bởi sinh viên",
          file: {
            originalName: file.originalname,
            fileName: file.filename,
            fileUrl,
            mimeType: file.mimetype,
            size: file.size,
            category: "Báo cáo thực tập",
            uploadedAt: new Date(),
          },
          fileCategory: "Báo cáo thực tập",
          status: "SUBMITTED",
          submittedAt: new Date(),
        });
      }
    } catch (syncErr) {
      console.warn("[createStudentSubmission] Sync reportFile error:", syncErr.message);
    }
  }

  // Gửi thông báo đến Giảng viên giám sát
  try {
    if (internship.lecturerId) {
      const supervisor = await Lecturer.findById(internship.lecturerId).populate("userId", "fullName");
      if (supervisor?.userId?._id) {
        const studentName = student.userId?.fullName || "Sinh viên";
        const studentCode = student.studentCode ? ` (${student.studentCode})` : "";
        const notifTitle = `Sinh viên ${studentName} đã nộp 1 tài liệu`;
        const notifMessage = `Sinh viên ${studentName}${studentCode} đã nộp file tài liệu thực tập: "${file.originalname}".`;

        const targetLink = `/lecturer/internship-documents?tab=submissions&studentId=${student._id}&internshipId=${internship._id}&docId=${doc._id}`;

        await notificationService.createNotification({
          recipientId: supervisor.userId._id,
          senderId: userId,
          type: "INTERNSHIP",
          title: notifTitle,
          message: notifMessage,
          referenceId: doc._id,
          referenceModel: "InternshipDocument",
          link: targetLink,
          metadata: {
            studentId: student._id,
            studentCode: student.studentCode,
            studentName,
            internshipId: internship._id,
            fileId: doc._id,
            docId: doc._id,
            fileName: file.originalname,
            submittedAt: new Date(),
          },
        });
      }
    }
  } catch (notifErr) {
    console.warn("[InternshipDocument] Notification error to supervisor:", notifErr.message);
  }

  return doc;
};

// 3.4 Sinh viên gỡ / xóa file đã nộp
export const deleteStudentSubmission = async (id, userId) => {
  const student = await Student.findOne({ userId });
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const doc = await InternshipDocument.findById(id);
  if (!doc) {
    throw new AppError("Không tìm thấy tệp tài liệu để xóa", 404);
  }

  if (doc.documentType !== "SUBMISSION") {
    throw new AppError("Không thể xóa tài liệu này", 400);
  }

  const isOwner =
    doc.studentId?.toString() === student._id.toString() ||
    doc.uploadedBy?.toString() === userId.toString();

  if (!isOwner) {
    throw new AppError("Bạn không có quyền xóa file do sinh viên khác nộp", 403);
  }

  const deletedCategory = doc.category;
  const targetInternshipId = doc.internshipId;
  const deletedFileUrl = doc.fileUrl;
  const deletedFileName = doc.fileName;

  // Kiểm tra học kỳ của hồ sơ cha không ở trạng thái CLOSED
  if (doc.academicTermId) {
    await assertTermIsWritable(doc.academicTermId, "gỡ tài liệu thực tập");
  }

  // Kiểm soát quyền gỡ file theo trạng thái điểm sinh viên
  if (targetInternshipId) {
    const internship = await Internship.findById(targetInternshipId);
    if (internship) {
      await assertDocTermWritable(internship, "gỡ tài liệu thực tập");
      // Chặn gỡ tài liệu (HTTP 403) nếu hồ sơ TTDN đã hoàn thành và kết quả đã được công bố
      await assertInternshipEditableByStudent(internship);
      if (internship.isScorePublished || internship.scorePublishStatus === "PUBLISHED") {
        throw new AppError("Không thể gỡ file vì điểm đã được công bố", 400);
      }
      const evalDoc = await Evaluation.findOne({
        evaluationType: "INTERNSHIP",
        targetId: internship._id,
      });
      if (evalDoc?.isScorePublished || evalDoc?.scorePublishStatus === "PUBLISHED") {
        throw new AppError("Không thể gỡ file vì điểm đã được công bố", 400);
      }
      const hasScore =
        (evalDoc && evalDoc.score !== null && evalDoc.score !== undefined && !isNaN(evalDoc.score)) ||
        internship.hasGraded;
      if (hasScore) {
        throw new AppError("Không thể gỡ file vì sinh viên đã được chấm điểm", 400);
      }
    }
  }

  unlinkFileSafe(doc.fileUrl);
  await InternshipDocument.findByIdAndDelete(id);

  // Nếu file bị xóa là Báo cáo thực tập, đồng bộ lại Internship.reportFile
  if (/báo cáo/i.test(deletedCategory || "") && targetInternshipId) {
    try {
      const internship = await Internship.findById(targetInternshipId);
      if (internship) {
        // Chỉ đồng bộ/cập nhật reportFile nếu chính file bị xóa đang được tham chiếu trong reportFile
        const isReferencedInReport =
          internship.reportFile?.fileUrl === deletedFileUrl ||
          (internship.reportFile?.fileName && internship.reportFile.fileName === deletedFileName);

        if (isReferencedInReport) {
          const remainingReportDoc = await InternshipDocument.findOne({
            _id: { $ne: doc._id },
            internshipId: targetInternshipId,
            documentType: "SUBMISSION",
            category: { $regex: /báo cáo/i },
          }).sort({ createdAt: -1 });

          if (remainingReportDoc) {
            internship.reportFile = {
              originalName: remainingReportDoc.title || remainingReportDoc.fileName,
              fileName: remainingReportDoc.fileName,
              fileUrl: remainingReportDoc.fileUrl,
              fileSize: remainingReportDoc.fileSize || 0,
              fileType: remainingReportDoc.fileType || null,
              uploadedAt: remainingReportDoc.createdAt || new Date(),
            };
          } else {
            internship.reportFile = {
              originalName: null,
              fileName: null,
              fileUrl: null,
              fileSize: 0,
              fileType: null,
              uploadedAt: null,
            };
            const finalRep = await InternshipReport.findOne({
              internshipId: targetInternshipId,
              reportType: "FINAL",
            });
            if (finalRep) {
              finalRep.file = null;
              finalRep.status = "DRAFT";
              finalRep.lecturerComment = null;
              finalRep.lecturerScore = null;
              finalRep.reviewedAt = null;
              await finalRep.save();
            }
          }
          await internship.save();
        }
      }
    } catch (syncErr) {
      console.warn("[deleteStudentSubmission] Sync reportFile error:", syncErr.message);
    }
  }

  return { success: true, message: "Đã gỡ file tài liệu nộp thành công" };
};

export default {
  getAllDocuments,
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
