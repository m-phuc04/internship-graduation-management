import mongoose from "mongoose";
import AcademicTerm from "../models/AcademicTerm.js";
import AppError from "./AppError.js";

export const extractTermId = (val) => {
  if (!val) return "";
  if (typeof val === "object" && val._id) return String(val._id).trim();
  return String(val).trim();
};

export const isValidTermId = (id) => {
  const s = extractTermId(id);
  return Boolean(s) && mongoose.Types.ObjectId.isValid(s);
};

export const sameTerm = (a, b) => {
  const idA = extractTermId(a);
  const idB = extractTermId(b);
  if (!idA || !idB) return false;
  return idA === idB;
};

/**
 * Chuẩn hóa & kiểm soát học kỳ bắt buộc cho tài khoản role STUDENT.
 * Quy tắc:
 * - STUDENT chỉ được phép truy cập học kỳ đang hoạt động (status === "ACTIVE").
 * - Không tin tưởng rawTermId do client gửi lên nếu khác học kỳ ACTIVE (ném 403 TERM_ACCESS_DENIED).
 * - Nếu hệ thống chưa có học kỳ ACTIVE:
 *   + Khi required = true: ném 404 ACTIVE_TERM_NOT_FOUND.
 *   + Khi required = false: trả empty (không fallback sang CLOSED hay UPCOMING).
 */
export const resolveStudentActiveTerm = async (
  rawTermId = null,
  { required = true } = {},
) => {
  const activeTerm = await AcademicTerm.findOne({ status: "ACTIVE" }).lean();
  if (!activeTerm) {
    if (required) {
      throw new AppError(
        "Hiện tại hệ thống chưa xác định được học kỳ đang hoạt động. Vui lòng liên hệ quản trị viên.",
        404,
        "ACTIVE_TERM_NOT_FOUND",
      );
    }
    return { isAll: false, termId: null, term: null, empty: true };
  }

  const normalized = extractTermId(rawTermId);
  if (normalized && normalized !== "null" && normalized !== "undefined") {
    if (
      normalized.toUpperCase() === "ALL" ||
      !mongoose.Types.ObjectId.isValid(normalized) ||
      String(activeTerm._id) !== normalized
    ) {
      throw new AppError(
        "Bạn chỉ được phép truy cập dữ liệu của học kỳ hiện tại.",
        403,
        "TERM_ACCESS_DENIED",
      );
    }
  }

  return {
    isAll: false,
    termId: activeTerm._id,
    term: activeTerm,
    empty: false,
  };
};

/**
 * Chuẩn hóa & xác thực academicTermId cho truy vấn.
 * Quy tắc:
 * - Với userRole === "STUDENT": luôn bắt buộc dùng học kỳ ACTIVE qua resolveStudentActiveTerm.
 * - Không bao giờ coi chuỗi rỗng / null / undefined là ALL.
 * - Chỉ cho phép "ALL" khi allowAll = true (và kiểm tra role nếu có).
 * - Nếu thiếu academicTermId:
 *   + Khi allowDefaultActive = true (mặc định cho GET nghiệp vụ hiện tại): dùng học kỳ ACTIVE; nếu không có ACTIVE và required = false thì trả empty (termFilter trả {$in: []}).
 *   + Khi allowDefaultActive = false & required = true (bắt buộc cho thao tác hàng loạt/ghi): ném 400 ACADEMIC_TERM_REQUIRED.
 */
export const resolveTargetTerm = async (
  rawTermId,
  {
    allowAll = false,
    allowDefaultActive = true,
    required = false,
    verifyExists = true,
    userRole = null,
    allowedAllRoles = ["ADMIN", "TBM"],
  } = {},
) => {
  if (userRole === "STUDENT") {
    return resolveStudentActiveTerm(rawTermId, { required });
  }

  const normalized = extractTermId(rawTermId);

  if (normalized.toUpperCase() === "ALL") {
    if (!allowAll) {
      throw new AppError(
        "API này không hỗ trợ truy vấn tất cả học kỳ. Vui lòng chọn một học kỳ cụ thể.",
        400,
        "ACADEMIC_TERM_ALL_NOT_ALLOWED",
      );
    }
    if (
      userRole &&
      Array.isArray(allowedAllRoles) &&
      allowedAllRoles.length > 0 &&
      !allowedAllRoles.includes(userRole)
    ) {
      throw new AppError(
        "Bạn không có quyền xem dữ liệu của tất cả học kỳ.",
        403,
        "FORBIDDEN_ALL_TERMS",
      );
    }
    return { isAll: true, termId: null, term: null, empty: false };
  }

  if (!normalized || normalized === "null" || normalized === "undefined") {
    if (allowDefaultActive) {
      const activeTerm = await AcademicTerm.findOne({ status: "ACTIVE" }).lean();
      if (activeTerm) {
        return { isAll: false, termId: activeTerm._id, term: activeTerm, empty: false };
      }
      if (required) {
        throw new AppError(
          "Hiện không có học kỳ nào đang hoạt động. Vui lòng chọn học kỳ hoặc liên hệ quản trị viên.",
          404,
          "NO_ACTIVE_ACADEMIC_TERM",
        );
      }
      return { isAll: false, termId: null, term: null, empty: true };
    }

    if (required) {
      throw new AppError(
        "Thiếu thông tin học kỳ (academicTermId).",
        400,
        "ACADEMIC_TERM_REQUIRED",
      );
    }
    return { isAll: false, termId: null, term: null, empty: true };
  }

  if (!mongoose.Types.ObjectId.isValid(normalized)) {
    throw new AppError(
      "Mã học kỳ (academicTermId) không hợp lệ.",
      400,
      "INVALID_ACADEMIC_TERM_ID",
    );
  }

  if (verifyExists) {
    const term = await AcademicTerm.findById(normalized).lean();
    if (!term) {
      throw new AppError("Không tìm thấy học kỳ yêu cầu.", 404, "ACADEMIC_TERM_NOT_FOUND");
    }
    return { isAll: false, termId: term._id, term, empty: false };
  }

  return {
    isAll: false,
    termId: new mongoose.Types.ObjectId(normalized),
    term: null,
    empty: false,
  };
};

/**
 * Tạo điều kiện lọc MongoDB từ kết quả resolveTargetTerm.
 * Không bao giờ trả {} trừ khi scope.isAll === true.
 */
export const termFilter = (scope, field = "academicTermId") => {
  if (scope?.isAll) return {};
  if (scope?.termId) return { [field]: scope.termId };
  return { [field]: { $in: [] } };
};

/**
 * Kiểm tra học kỳ trong DB có cho phép ghi dữ liệu không (chặn CLOSED với 403 TERM_CLOSED).
 */
export const assertTermIsWritable = async (termIdOrObj, actionOrOptions = {}) => {
  const opts =
    typeof actionOrOptions === "string"
      ? { actionName: actionOrOptions }
      : actionOrOptions || {};
  const { requireActive = false, actionName = "thực hiện thao tác này" } = opts;

  const id = extractTermId(termIdOrObj);
  if (!id || !mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(
      `Không xác định được học kỳ hợp lệ để ${actionName}.`,
      400,
      "ACADEMIC_TERM_REQUIRED",
    );
  }

  const term = await AcademicTerm.findById(id).lean();
  if (!term) {
    throw new AppError("Không tìm thấy học kỳ liên quan.", 404, "ACADEMIC_TERM_NOT_FOUND");
  }

  if (term.status === "CLOSED") {
    throw new AppError(
      `Học kỳ ${term.code || term.name} đã đóng (CLOSED). Không thể ${actionName}.`,
      403,
      "TERM_CLOSED",
    );
  }

  if (requireActive && term.status !== "ACTIVE") {
    throw new AppError(
      `Học kỳ ${term.code || term.name} không ở trạng thái đang hoạt động (ACTIVE). Không thể ${actionName}.`,
      403,
      "TERM_NOT_ACTIVE",
    );
  }

  return term;
};

/**
 * Kiểm tra bản ghi cha (Internship / Thesis / Council / ...) có thuộc học kỳ được phép ghi không.
 */
export const assertDocTermWritable = async (
  doc,
  actionName = "thực hiện thao tác này",
  options = {},
) => {
  if (!doc || !doc.academicTermId) {
    throw new AppError(
      `Bản ghi chưa gắn với học kỳ hợp lệ nên không thể ${actionName}.`,
      400,
      "ACADEMIC_TERM_REQUIRED",
    );
  }
  return assertTermIsWritable(doc.academicTermId, { ...options, actionName });
};

export default {
  extractTermId,
  isValidTermId,
  sameTerm,
  resolveStudentActiveTerm,
  resolveTargetTerm,
  termFilter,
  assertTermIsWritable,
  assertDocTermWritable,
};
