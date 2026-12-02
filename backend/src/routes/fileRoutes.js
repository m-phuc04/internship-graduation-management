import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { verifyAccessToken } from "../utils/token.js";
import AppError from "../utils/AppError.js";
import Student from "../models/Student.js";
import Lecturer from "../models/Lecturer.js";
import Internship from "../models/Internship.js";
import InternshipReport from "../models/InternshipReport.js";
import InternshipDocument from "../models/InternshipDocument.js";
import Thesis from "../models/Thesis.js";
import ThesisProgress from "../models/ThesisProgress.js";
import ThesisDocument from "../models/ThesisDocument.js";
import Council from "../models/Council.js";
import { resolveStudentActiveTerm, sameTerm } from "../utils/termGuard.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_ROOT = path.resolve(__dirname, "../../public/uploads");

const ALLOWED_FOLDERS = new Set([
  "internship-reports",
  "internship-documents",
  "thesis-documents",
  "thesis-progress",
]);

const router = express.Router();

const authenticateFileRequest = (req, res, next) => {
  try {
    let token = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.split(" ")[1];
    } else if (typeof req.query.token === "string" && req.query.token.trim()) {
      token = req.query.token.trim();
    }

    if (!token) {
      return next(new AppError("Vui lòng đăng nhập để truy cập tệp tài liệu.", 401));
    }

    const decoded = verifyAccessToken(token);
    req.user = {
      userId: decoded.userId,
      role: decoded.role,
    };
    return next();
  } catch {
    return next(new AppError("Phiên đăng nhập không hợp lệ hoặc đã hết hạn.", 401));
  }
};

const isLecturerAssignedToThesis = async (thesis, lecIdStr) => {
  if (!thesis || !lecIdStr) return false;
  if (thesis.supervisorId?.toString() === lecIdStr) return true;
  if (thesis.reviewer1Id?.toString() === lecIdStr) return true;
  if (thesis.reviewer2Id?.toString() === lecIdStr) return true;
  if (
    Array.isArray(thesis.reviewers) &&
    thesis.reviewers.some(
      (r) => (r.lecturerId?.toString() || r.lecturerId?._id?.toString()) === lecIdStr
    )
  ) {
    return true;
  }
  if (thesis.councilId) {
    const councilDoc = await Council.findById(thesis.councilId).select("lecturers").lean();
    if (
      councilDoc &&
      Array.isArray(councilDoc.lecturers) &&
      councilDoc.lecturers.some(
        (m) => (m.lecturerId?.toString() || m.lecturerId?._id?.toString()) === lecIdStr
      )
    ) {
      return true;
    }
  }
  return false;
};

const authorizeFileAccess = async (folder, fileUrl, user) => {
  if (user.role === "ADMIN" || user.role === "TBM") {
    return true;
  }

  let student = null;
  let lecturer = null;
  if (user.role === "STUDENT") {
    student = await Student.findOne({ userId: user.userId }).select("_id").lean();
    if (!student) return false;
  } else if (user.role === "LECTURER") {
    lecturer = await Lecturer.findOne({ userId: user.userId }).select("_id").lean();
    if (!lecturer) return false;
  } else {
    return false;
  }

  const studentIdStr = student?._id?.toString();
  const lecIdStr = lecturer?._id?.toString();

  if (folder === "internship-reports") {
    let internship = await Internship.findOne({ "reportFile.fileUrl": fileUrl }).lean();
    if (!internship) {
      const report = await InternshipReport.findOne({ fileUrl }).populate("internshipId").lean();
      internship = report?.internshipId || null;
    }
    if (!internship) return false;

    if (user.role === "STUDENT") {
      const isOwner =
        internship.studentId?.toString() === studentIdStr ||
        internship.secondStudentId?.toString() === studentIdStr;
      if (!isOwner) return false;
      const activeScope = await resolveStudentActiveTerm(null, { required: false });
      return Boolean(activeScope.termId && sameTerm(internship.academicTermId, activeScope.termId));
    }
    return internship.lecturerId?.toString() === lecIdStr;
  }

  if (folder === "internship-documents") {
    const doc = await InternshipDocument.findOne({ fileUrl }).lean();
    if (!doc) return false;

    const docType = doc.documentType || "DEPARTMENT";
    if (docType === "DEPARTMENT") {
      if (user.role === "STUDENT") {
        const activeScope = await resolveStudentActiveTerm(null, { required: false });
        return Boolean(activeScope.termId && sameTerm(doc.academicTermId, activeScope.termId));
      }
      return true;
    }

    if (docType === "GUIDE") {
      if (user.role === "LECTURER") {
        return doc.uploadedBy?.toString() === user.userId?.toString() || doc.lecturerId?.toString() === lecIdStr;
      }
      const activeScope = await resolveStudentActiveTerm(null, { required: false });
      if (!activeScope.termId || !sameTerm(doc.academicTermId, activeScope.termId)) return false;
      const myIntern = await Internship.findOne({
        $or: [{ studentId: student._id }, { secondStudentId: student._id }],
        academicTermId: activeScope.termId,
      })
        .select("lecturerId")
        .lean();
      return Boolean(myIntern && myIntern.lecturerId && doc.lecturerId?.toString() === myIntern.lecturerId.toString());
    }

    // SUBMISSION
    const internship = doc.internshipId ? await Internship.findById(doc.internshipId).lean() : null;
    if (!internship) return false;
    if (user.role === "STUDENT") {
      const isOwner =
        internship.studentId?.toString() === studentIdStr ||
        internship.secondStudentId?.toString() === studentIdStr;
      if (!isOwner) return false;
      const activeScope = await resolveStudentActiveTerm(null, { required: false });
      return Boolean(activeScope.termId && sameTerm(internship.academicTermId, activeScope.termId));
    }
    return internship.lecturerId?.toString() === lecIdStr;
  }

  if (folder === "thesis-progress") {
    const progress = await ThesisProgress.findOne({ fileUrl }).populate("thesisId").lean();
    const thesis = progress?.thesisId || null;
    if (!thesis) return false;

    if (user.role === "STUDENT") {
      const isOwner =
        thesis.studentId?.toString() === studentIdStr ||
        thesis.secondStudentId?.toString() === studentIdStr;
      if (!isOwner) return false;
      const activeScope = await resolveStudentActiveTerm(null, { required: false });
      return Boolean(activeScope.termId && sameTerm(thesis.academicTermId, activeScope.termId));
    }
    return isLecturerAssignedToThesis(thesis, lecIdStr);
  }

  if (folder === "thesis-documents") {
    const doc = await ThesisDocument.findOne({ fileUrl }).lean();
    if (!doc) return false;

    if (doc.documentType === "GUIDE") {
      if (user.role === "LECTURER") {
        return doc.uploadedBy?.toString() === user.userId?.toString() || doc.lecturerId?.toString() === lecIdStr;
      }
      const activeScope = await resolveStudentActiveTerm(null, { required: false });
      if (!activeScope.termId || !sameTerm(doc.academicTermId, activeScope.termId)) return false;
      const myThesis = await Thesis.findOne({
        $or: [{ studentId: student._id }, { secondStudentId: student._id }],
        academicTermId: activeScope.termId,
      })
        .select("supervisorId")
        .lean();
      return Boolean(myThesis && myThesis.supervisorId && doc.lecturerId?.toString() === myThesis.supervisorId.toString());
    }

    // SUBMISSION
    const thesis = doc.thesisId ? await Thesis.findById(doc.thesisId).lean() : null;
    if (!thesis) return false;
    if (user.role === "STUDENT") {
      const isOwner =
        thesis.studentId?.toString() === studentIdStr ||
        thesis.secondStudentId?.toString() === studentIdStr;
      if (!isOwner) return false;
      const activeScope = await resolveStudentActiveTerm(null, { required: false });
      return Boolean(activeScope.termId && sameTerm(thesis.academicTermId, activeScope.termId));
    }
    return isLecturerAssignedToThesis(thesis, lecIdStr);
  }

  return false;
};

router.get("/:folder/:filename", authenticateFileRequest, async (req, res, next) => {
  try {
    const { folder, filename } = req.params;

    if (!ALLOWED_FOLDERS.has(folder)) {
      return next(new AppError("Tài nguyên tệp không hợp lệ.", 403));
    }

    if (
      !filename ||
      filename.includes("..") ||
      filename.includes("/") ||
      filename.includes("\\") ||
      filename.includes("\0")
    ) {
      return next(new AppError("Tên tệp không hợp lệ.", 400));
    }

    const folderDir = path.resolve(UPLOADS_ROOT, folder);
    const resolvedPath = path.resolve(folderDir, filename);
    if (!resolvedPath.startsWith(folderDir + path.sep)) {
      return next(new AppError("Đường dẫn tệp không hợp lệ.", 400));
    }

    const fileUrl = `/uploads/${folder}/${filename}`;
    const allowed = await authorizeFileAccess(folder, fileUrl, req.user);
    if (!allowed) {
      return next(new AppError("Bạn không có quyền truy cập tệp tài liệu này.", 403));
    }

    if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
      return next(new AppError("Không tìm thấy tệp tài liệu.", 404));
    }

    const ext = path.extname(filename).toLowerCase();
    const forceDownload = req.query.download === "1" || ext !== ".pdf";
    const safeDispName = path.basename(filename).replace(/["\r\n]/g, "_");

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader(
      "Content-Disposition",
      `${forceDownload ? "attachment" : "inline"}; filename="${safeDispName}"`
    );

    return res.sendFile(resolvedPath, (err) => {
      if (err && !res.headersSent) {
        next(new AppError("Không thể tải tệp tài liệu.", 500));
      }
    });
  } catch (error) {
    return next(error);
  }
});

// Chặn mọi đường dẫn lạ khác dưới /uploads hoặc /api/files
router.use((req, res, next) => {
  next(new AppError("Không có quyền truy cập tài nguyên này.", 403));
});

export default router;
