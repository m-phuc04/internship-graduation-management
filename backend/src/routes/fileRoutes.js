import crypto from "crypto";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { verifyAccessToken } from "../utils/token.js";
import AppError from "../utils/AppError.js";
import User from "../models/User.js";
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
import {
  ALLOWED_THESIS_DOCUMENT_STATUSES,
  canStudentAccessThesisDocuments,
} from "../utils/thesisDocumentAccess.js";
import { canStudentAccessInternshipDocuments } from "../utils/internshipDocumentAccess.js";
import {
  buildContentDispositionHeader,
  decodeOriginalFilename,
} from "../utils/internshipFilenameUtils.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_ROOT = path.resolve(__dirname, "../../public/uploads");

const ALLOWED_FOLDERS = new Set([
  "internship-reports",
  "internship-documents",
  "thesis-documents",
  "thesis-progress",
]);

// One-time short-lived ticket store for opening PDFs in a new browser tab
// without exposing long-lived JWT access tokens in query strings.
const FILE_TICKET_TTL_MS = 45 * 1000;
const fileTicketStore = new Map();

const pruneExpiredTickets = () => {
  const now = Date.now();
  for (const [key, entry] of fileTicketStore.entries()) {
    if (!entry || entry.expiresAt <= now) {
      fileTicketStore.delete(key);
    }
  }
};

const verifyDbUserStatus = async (userId, expectedRole) => {
  const dbUser = await User.findById(userId).select("isActive role").lean();
  if (!dbUser) {
    throw new AppError("Tài khoản không tồn tại hoặc đã bị xóa.", 401);
  }
  if (dbUser.isActive === false) {
    throw new AppError("Tài khoản đã bị khóa hoặc ngừng hoạt động.", 401);
  }
  if (expectedRole && dbUser.role !== expectedRole) {
    throw new AppError(
      "Quyền truy cập của tài khoản đã thay đổi. Vui lòng đăng nhập lại.",
      401
    );
  }
  return {
    userId: dbUser._id.toString(),
    role: dbUser.role,
  };
};

const parseAndValidateFileTarget = (folder, filename) => {
  if (!ALLOWED_FOLDERS.has(folder)) {
    throw new AppError("Tài nguyên tệp không hợp lệ.", 403);
  }

  if (
    !filename ||
    filename.includes("..") ||
    filename.includes("/") ||
    filename.includes("\\") ||
    filename.includes("\0")
  ) {
    throw new AppError("Tên tệp không hợp lệ.", 400);
  }

  const folderDir = path.resolve(UPLOADS_ROOT, folder);
  const resolvedPath = path.resolve(folderDir, filename);
  if (!resolvedPath.startsWith(folderDir + path.sep)) {
    throw new AppError("Đường dẫn tệp không hợp lệ.", 400);
  }

  return {
    folder,
    filename,
    resolvedPath,
    fileUrl: `/uploads/${folder}/${filename}`,
  };
};

const extractFolderAndFilenameFromUrl = (rawUrl) => {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new AppError("Đường dẫn tệp không hợp lệ.", 400);
  }
  let clean = rawUrl.trim().split("?")[0].split("#")[0];
  try {
    if (clean.startsWith("http://") || clean.startsWith("https://")) {
      clean = new URL(clean).pathname;
    }
  } catch {
    throw new AppError("Đường dẫn tệp không hợp lệ.", 400);
  }

  const match = clean.match(/^\/(?:uploads|api\/files)\/([^/]+)\/([^/]+)$/);
  if (!match) {
    throw new AppError("Đường dẫn tệp không hợp lệ.", 400);
  }

  const folder = decodeURIComponent(match[1]);
  const filename = decodeURIComponent(match[2]);
  return parseAndValidateFileTarget(folder, filename);
};

const router = express.Router();

const authenticateBearerRequest = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return next(new AppError("Vui lòng đăng nhập để truy cập tệp tài liệu.", 401));
    }

    const token = authHeader.split(" ")[1];
    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch {
      return next(new AppError("Phiên đăng nhập không hợp lệ hoặc đã hết hạn.", 401));
    }

    req.user = await verifyDbUserStatus(decoded.userId, decoded.role);
    return next();
  } catch (error) {
    return next(error);
  }
};

const authenticateFileRequest = async (req, res, next) => {
  try {
    if (typeof req.query.token === "string" && req.query.token.trim()) {
      return next(
        new AppError("Không hỗ trợ xác thực qua token trên URL. Vui lòng sử dụng phương thức tải an toàn.", 401)
      );
    }

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      let decoded;
      try {
        decoded = verifyAccessToken(token);
      } catch {
        return next(new AppError("Phiên đăng nhập không hợp lệ hoặc đã hết hạn.", 401));
      }
      req.user = await verifyDbUserStatus(decoded.userId, decoded.role);
      return next();
    }

    if (typeof req.query.ticket === "string" && req.query.ticket.trim()) {
      pruneExpiredTickets();
      const ticket = req.query.ticket.trim();
      const entry = fileTicketStore.get(ticket);
      // One-time use: consume immediately
      fileTicketStore.delete(ticket);

      if (!entry || entry.expiresAt <= Date.now()) {
        return next(new AppError("Liên kết xem tệp đã hết hạn hoặc đã được sử dụng.", 401));
      }

      const expectedFileUrl = `/uploads/${req.params.folder}/${req.params.filename}`;
      if (entry.fileUrl !== expectedFileUrl) {
        return next(new AppError("Liên kết xem tệp không khớp với tài nguyên yêu cầu.", 403));
      }

      req.user = await verifyDbUserStatus(entry.userId, entry.role);
      return next();
    }

    return next(new AppError("Vui lòng đăng nhập để truy cập tệp tài liệu.", 401));
  } catch (error) {
    return next(error);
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

    if (user.role === "STUDENT") {
      // Sinh viên CHỈ được phép xem/tải tài liệu TTDN khi:
      // 1. Tài liệu thuộc học kỳ ACTIVE hiện tại
      // 2. Sinh viên có hồ sơ TTDN trong học kỳ ACTIVE, đã được TBM duyệt và phân công GVGS hợp lệ
      const activeScope = await resolveStudentActiveTerm(null, { required: false });
      if (!activeScope.termId || !sameTerm(doc.academicTermId, activeScope.termId)) {
        return false;
      }

      const myIntern = await Internship.findOne({
        $or: [{ studentId: student._id }, { secondStudentId: student._id }],
        academicTermId: activeScope.termId,
      })
        .select("_id lecturerId status rejectedAt academicTermId")
        .sort({ createdAt: -1 })
        .lean();

      if (!myIntern || !canStudentAccessInternshipDocuments(myIntern)) {
        return false;
      }

      const supervisorExists = await Lecturer.exists({ _id: myIntern.lecturerId });
      if (!supervisorExists) {
        return false;
      }

      if (docType === "DEPARTMENT") {
        return true;
      }

      if (docType === "GUIDE") {
        const docSupervisorId = doc.supervisorId?.toString();
        if (docSupervisorId && docSupervisorId !== myIntern.lecturerId.toString()) {
          return false;
        }
        if (doc.scope === "SPECIFIC") {
          const matchesInternship = Boolean(
            doc.internshipId && doc.internshipId.toString() === myIntern._id.toString()
          );
          const matchesStudent = Boolean(
            doc.studentId && doc.studentId.toString() === studentIdStr
          );
          return matchesInternship || matchesStudent;
        }
        return true;
      }

      // SUBMISSION: chỉ cho phép tải file thuộc chính hồ sơ TTDN hợp lệ trong học kỳ hiện tại của sinh viên
      return Boolean(
        doc.internshipId && doc.internshipId.toString() === myIntern._id.toString()
      );
    }

    // Phía LECTURER
    if (docType === "DEPARTMENT") {
      return true;
    }

    if (docType === "GUIDE") {
      const docSupervisorId = doc.supervisorId?.toString();
      if (doc.uploadedBy) {
        return doc.uploadedBy.toString() === user.userId?.toString();
      }
      return Boolean(docSupervisorId && docSupervisorId === lecIdStr);
    }

    // SUBMISSION (LECTURER)
    const internship = doc.internshipId ? await Internship.findById(doc.internshipId).lean() : null;
    if (!internship) return false;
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
      const docSupervisorId = doc.supervisorId?.toString();
      if (user.role === "LECTURER") {
        return (
          doc.uploadedBy?.toString() === user.userId?.toString() ||
          Boolean(docSupervisorId && docSupervisorId === lecIdStr)
        );
      }

      const activeScope = await resolveStudentActiveTerm(null, { required: false });
      if (!activeScope.termId || !sameTerm(doc.academicTermId, activeScope.termId)) return false;

      const myThesis = await Thesis.findOne({
        $or: [{ studentId: student._id }, { secondStudentId: student._id }],
        academicTermId: activeScope.termId,
        status: { $in: ALLOWED_THESIS_DOCUMENT_STATUSES },
      })
        .select("_id supervisorId status secondStudentId student2Status")
        .sort({ updatedAt: -1 })
        .lean();

      if (!myThesis || !canStudentAccessThesisDocuments(myThesis)) return false;

      const matchesSupervisor = Boolean(
        myThesis.supervisorId &&
          docSupervisorId &&
          docSupervisorId === myThesis.supervisorId.toString()
      );
      if (!matchesSupervisor) return false;

      if (doc.scope === "SPECIFIC") {
        const matchesThesis = Boolean(
          doc.thesisId && doc.thesisId.toString() === myThesis._id.toString()
        );
        const matchesStudent = Boolean(
          doc.studentId && doc.studentId.toString() === studentIdStr
        );
        return matchesThesis || matchesStudent;
      }
      return true;
    }

    // SUBMISSION
    const thesis = doc.thesisId ? await Thesis.findById(doc.thesisId).lean() : null;
    if (!thesis) return false;
    if (user.role === "STUDENT") {
      const isOwner =
        thesis.studentId?.toString() === studentIdStr ||
        thesis.secondStudentId?.toString() === studentIdStr;
      if (!isOwner) return false;
      if (!canStudentAccessThesisDocuments(thesis)) return false;
      const activeScope = await resolveStudentActiveTerm(null, { required: false });
      return Boolean(activeScope.termId && sameTerm(thesis.academicTermId, activeScope.termId));
    }
    return isLecturerAssignedToThesis(thesis, lecIdStr);
  }

  return false;
};

// Cấp ticket dùng một lần, thời hạn ngắn để mở xem PDF ở tab mới (không đưa JWT lên URL)
router.post("/ticket", authenticateBearerRequest, async (req, res, next) => {
  try {
    const target = extractFolderAndFilenameFromUrl(req.body?.fileUrl);
    const allowed = await authorizeFileAccess(target.folder, target.fileUrl, req.user);
    if (!allowed) {
      return next(new AppError("Bạn không có quyền truy cập tệp tài liệu này.", 403));
    }

    if (!fs.existsSync(target.resolvedPath) || !fs.statSync(target.resolvedPath).isFile()) {
      return next(new AppError("Không tìm thấy tệp tài liệu.", 404));
    }

    pruneExpiredTickets();
    const ticket = crypto.randomBytes(24).toString("hex");
    fileTicketStore.set(ticket, {
      userId: req.user.userId,
      role: req.user.role,
      fileUrl: target.fileUrl,
      expiresAt: Date.now() + FILE_TICKET_TTL_MS,
    });

    return res.status(200).json({
      success: true,
      data: {
        ticket,
        expiresIn: Math.floor(FILE_TICKET_TTL_MS / 1000),
      },
    });
  } catch (error) {
    return next(error);
  }
});

router.get("/:folder/:filename", authenticateFileRequest, async (req, res, next) => {
  try {
    const target = parseAndValidateFileTarget(req.params.folder, req.params.filename);

    const allowed = await authorizeFileAccess(target.folder, target.fileUrl, req.user);
    if (!allowed) {
      return next(new AppError("Bạn không có quyền truy cập tệp tài liệu này.", 403));
    }

    if (!fs.existsSync(target.resolvedPath) || !fs.statSync(target.resolvedPath).isFile()) {
      return next(new AppError("Không tìm thấy tệp tài liệu.", 404));
    }

    const ext = path.extname(target.filename).toLowerCase();
    const forceDownload = req.query.download === "1" || ext !== ".pdf";

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");

    // Strictly TTDN-scoped UTF-8 Content-Disposition (RFC 5987 filename* + ASCII fallback)
    if (target.folder === "internship-documents" || target.folder === "internship-reports") {
      let resolvedOriginalName = null;
      if (target.folder === "internship-documents") {
        const doc = await InternshipDocument.findOne({ fileUrl: target.fileUrl })
          .select("fileName title")
          .lean();
        resolvedOriginalName = doc?.fileName || doc?.title || null;
      } else {
        const intern = await Internship.findOne({ "reportFile.fileUrl": target.fileUrl })
          .select("reportFile.originalName reportFile.fileName")
          .lean();
        if (intern?.reportFile?.originalName || intern?.reportFile?.fileName) {
          resolvedOriginalName = intern.reportFile.originalName || intern.reportFile.fileName;
        } else {
          const rep = await InternshipReport.findOne({
            $or: [{ fileUrl: target.fileUrl }, { "file.fileUrl": target.fileUrl }],
          })
            .select("file.originalName file.fileName")
            .lean();
          resolvedOriginalName = rep?.file?.originalName || rep?.file?.fileName || null;
        }
      }

      const displayFileName = decodeOriginalFilename(resolvedOriginalName || target.filename);
      res.setHeader(
        "Content-Disposition",
        buildContentDispositionHeader(displayFileName, { inline: !forceDownload })
      );
    } else {
      const safeDispName = path.basename(target.filename).replace(/["\r\n]/g, "_");
      res.setHeader(
        "Content-Disposition",
        `${forceDownload ? "attachment" : "inline"}; filename="${safeDispName}"`
      );
    }

    return res.sendFile(target.resolvedPath, { acceptRanges: false }, (err) => {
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
