import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { fileURLToPath } from "url";
import AppError from "../utils/AppError.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Đảm bảo các thư mục tải lên tồn tại
const thesisProgressDir = path.join(__dirname, "../../public/uploads/thesis-progress");
const internshipReportsDir = path.join(__dirname, "../../public/uploads/internship-reports");
const internshipDocumentsDir = path.join(__dirname, "../../public/uploads/internship-documents");
const thesisDocumentsDir = path.join(__dirname, "../../public/uploads/thesis-documents");

for (const dir of [
  thesisProgressDir,
  internshipReportsDir,
  internshipDocumentsDir,
  thesisDocumentsDir,
]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

const MAX_BASENAME_LENGTH = 80;

const buildSafeFilename = (originalname) => {
  const safeOriginal = path.basename(String(originalname || "file"));
  const ext = path.extname(safeOriginal).toLowerCase();
  const rawBase = path.basename(safeOriginal, ext).replace(/[^a-zA-Z0-9_-]/g, "_");
  const cleanBaseName = (rawBase || "file").slice(0, MAX_BASENAME_LENGTH);
  const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
  return `${cleanBaseName}-${uniqueSuffix}${ext}`;
};

const createDiskStorage = (destDir) =>
  multer.diskStorage({
    destination: function (req, file, cb) {
      cb(null, destDir);
    },
    filename: function (req, file, cb) {
      cb(null, buildSafeFilename(file.originalname));
    },
  });

const storageThesisProgress = createDiskStorage(thesisProgressDir);
const storageInternshipDocuments = createDiskStorage(internshipDocumentsDir);
const storageThesisDocuments = createDiskStorage(thesisDocumentsDir);
const storageInternshipReports = createDiskStorage(internshipReportsDir);

// Bản đồ ánh xạ chặt chẽ giữa phần mở rộng và MIME type hợp lệ (từ chối HTML, SVG, JS, EXE...)
const DOCUMENT_EXTENSION_MIME_MAP = {
  ".pdf": ["application/pdf"],
  ".doc": ["application/msword"],
  ".docx": [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
  ".xls": [
    "application/vnd.ms-excel",
    "application/x-excel",
    "application/x-msexcel",
    "application/excel",
    "application/wps-office.xls",
  ],
  ".xlsx": [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/wps-office.xlsx",
  ],
  ".ppt": ["application/vnd.ms-powerpoint"],
  ".pptx": [
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ],
};

const EXCEL_EXTENSION_MIME_MAP = {
  ".xls": DOCUMENT_EXTENSION_MIME_MAP[".xls"],
  ".xlsx": DOCUMENT_EXTENSION_MIME_MAP[".xlsx"],
};

// Magic bytes theo định dạng:
// - PDF: %PDF- (25 50 44 46 2D)
// - OLE2 (.doc, .xls, .ppt): D0 CF 11 E0 A1 B1 1A E1
// - OOXML ZIP (.docx, .xlsx, .pptx): 50 4B 03 04 | 50 4B 05 06 | 50 4B 07 08
const PDF_SIGNATURE = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]);
const OLE2_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP_SIGNATURES = [
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from([0x50, 0x4b, 0x05, 0x06]),
  Buffer.from([0x50, 0x4b, 0x07, 0x08]),
];

const DANGEROUS_TEXT_SNIPPET_RE = /<\s*(?:!doctype\s+html|html|svg|script|iframe|object|embed)\b/i;

export const verifyFileSignature = (buffer, ext) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    return false;
  }

  // Từ chối tuyệt đối nội dung HTML / SVG / Script ẩn trong phần đầu file
  const headText = buffer.subarray(0, Math.min(buffer.length, 512)).toString("utf8");
  if (DANGEROUS_TEXT_SNIPPET_RE.test(headText)) {
    return false;
  }

  const lowerExt = String(ext || "").toLowerCase();
  if (lowerExt === ".pdf") {
    return buffer.length >= PDF_SIGNATURE.length && buffer.subarray(0, PDF_SIGNATURE.length).equals(PDF_SIGNATURE);
  }
  if (lowerExt === ".doc" || lowerExt === ".xls" || lowerExt === ".ppt") {
    return buffer.length >= OLE2_SIGNATURE.length && buffer.subarray(0, OLE2_SIGNATURE.length).equals(OLE2_SIGNATURE);
  }
  if (lowerExt === ".docx" || lowerExt === ".xlsx" || lowerExt === ".pptx") {
    return ZIP_SIGNATURES.some(
      (sig) => buffer.length >= sig.length && buffer.subarray(0, sig.length).equals(sig)
    );
  }
  return false;
};

const cleanupUploadedFile = (file) => {
  if (file?.path) {
    try {
      if (fs.existsSync(file.path)) {
        fs.unlinkSync(file.path);
      }
    } catch {
      // ignore cleanup error
    }
  }
};

const readHeaderBytes = (file, maxBytes = 512) => {
  if (file?.buffer && Buffer.isBuffer(file.buffer)) {
    return file.buffer.subarray(0, Math.min(file.buffer.length, maxBytes));
  }
  if (file?.path && fs.existsSync(file.path)) {
    const fd = fs.openSync(file.path, "r");
    try {
      const buf = Buffer.alloc(maxBytes);
      const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
      return buf.subarray(0, bytesRead);
    } finally {
      fs.closeSync(fd);
    }
  }
  return null;
};

const createStrictFileFilter = (extMimeMap, errorMessage) => (req, file, cb) => {
  const safeName = path.basename(String(file.originalname || ""));
  const ext = path.extname(safeName).toLowerCase();
  const allowedMimesForExt = extMimeMap[ext];
  const clientMime = String(file.mimetype || "").toLowerCase().trim();

  // BẮT BUỘC khớp ĐỒNG THỜI (&&) cả extension và MIME tương ứng
  if (allowedMimesForExt && allowedMimesForExt.includes(clientMime)) {
    return cb(null, true);
  }
  return cb(new AppError(errorMessage, 400), false);
};

const documentFileFilter = createStrictFileFilter(
  DOCUMENT_EXTENSION_MIME_MAP,
  "Chỉ chấp nhận các tệp tài liệu hợp lệ: .pdf, .doc, .docx, .xls, .xlsx, .ppt, .pptx"
);

const excelFileFilter = createStrictFileFilter(
  EXCEL_EXTENSION_MIME_MAP,
  "Định dạng file không hợp lệ. Vui lòng tải lên tệp bảng tính Excel (.xlsx, .xls)."
);

/**
 * Bọc Multer instance để tự động kiểm tra chữ ký file (magic bytes) sau khi upload.
 * Nếu sai chữ ký (ví dụ .html/.svg giả mạo .pdf), xóa ngay file tạm và trả về 400.
 */
const wrapWithSignatureCheck = (multerInstance) => ({
  single: (fieldName) => [
    multerInstance.single(fieldName),
    (req, res, next) => {
      if (!req.file) return next();
      const ext = path.extname(path.basename(String(req.file.originalname || ""))).toLowerCase();
      try {
        const header = readHeaderBytes(req.file, 512);
        if (!verifyFileSignature(header, ext)) {
          cleanupUploadedFile(req.file);
          req.file = undefined;
          return next(
            new AppError(
              "Nội dung tệp không khớp với định dạng cho phép hoặc chứa mã không an toàn.",
              400
            )
          );
        }
        return next();
      } catch {
        cleanupUploadedFile(req.file);
        req.file = undefined;
        return next(new AppError("Không thể xác thực định dạng tệp tải lên.", 400));
      }
    },
  ],
});

export const uploadProgressFile = wrapWithSignatureCheck(
  multer({
    storage: storageThesisProgress,
    limits: { fileSize: 15 * 1024 * 1024 },
    fileFilter: documentFileFilter,
  })
);

export const uploadInternshipReportFile = wrapWithSignatureCheck(
  multer({
    storage: storageInternshipReports,
    limits: { fileSize: 15 * 1024 * 1024 },
    fileFilter: documentFileFilter,
  })
);

export const uploadInternshipDocumentFile = wrapWithSignatureCheck(
  multer({
    storage: storageInternshipDocuments,
    limits: { fileSize: 30 * 1024 * 1024 },
    fileFilter: documentFileFilter,
  })
);

export const uploadThesisDocumentFile = wrapWithSignatureCheck(
  multer({
    storage: storageThesisDocuments,
    limits: { fileSize: 30 * 1024 * 1024 },
    fileFilter: documentFileFilter,
  })
);

export const uploadExcelFile = wrapWithSignatureCheck(
  multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: excelFileFilter,
  })
);

export default uploadProgressFile;
