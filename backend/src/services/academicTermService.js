import mongoose from "mongoose";
import AcademicTerm, { calculateInternshipGradingDates } from "../models/AcademicTerm.js";
import Internship from "../models/Internship.js";
import Thesis from "../models/Thesis.js";
import AppError from "../utils/AppError.js";
import { escapeRegex } from "../utils/regexUtils.js";

const isValidObjectId = (id) => {
  if (!id) return false;
  return mongoose.Types.ObjectId.isValid(String(id));
};

// ====================
// Helper dùng chung: Chuẩn hóa & xác thực academicTermId cho truy vấn
// ====================
const resolveTargetTermId = async (
  rawTermId,
  {
    allowAll = false,
    allowDefaultActive = false,
    required = true,
    verifyExists = true,
    userRole = null,
    allowedAllRoles = ["ADMIN", "TBM"],
  } = {},
) => {
  const normalized =
    rawTermId && typeof rawTermId === "object" && rawTermId._id
      ? String(rawTermId._id).trim()
      : rawTermId !== null && rawTermId !== undefined
        ? String(rawTermId).trim()
        : "";

  // Trường hợp truyền tường minh "ALL"
  if (normalized.toUpperCase() === "ALL") {
    if (!allowAll) {
      throw new AppError(
        "API này không hỗ trợ truy vấn tất cả học kỳ. Vui lòng chọn một học kỳ cụ thể.",
        400,
        "ACADEMIC_TERM_ALL_NOT_ALLOWED",
      );
    }
    if (userRole && Array.isArray(allowedAllRoles) && allowedAllRoles.length > 0 && !allowedAllRoles.includes(userRole)) {
      throw new AppError(
        "Bạn không có quyền xem dữ liệu của tất cả học kỳ.",
        403,
        "FORBIDDEN_ALL_TERMS",
      );
    }
    return { isAll: true, termId: null, term: null };
  }

  // Trường hợp thiếu / rỗng / "null" / "undefined"
  if (!normalized || normalized === "null" || normalized === "undefined") {
    if (allowDefaultActive) {
      const activeTerm = await AcademicTerm.findOne({ status: "ACTIVE" }).lean();
      if (activeTerm) {
        return { isAll: false, termId: activeTerm._id, term: activeTerm };
      }
      if (required) {
        throw new AppError(
          "Hiện không có học kỳ nào đang hoạt động. Vui lòng chọn học kỳ hoặc liên hệ quản trị viên.",
          404,
          "NO_ACTIVE_ACADEMIC_TERM",
        );
      }
      return { isAll: false, termId: null, term: null };
    }

    if (required) {
      throw new AppError(
        "Thiếu thông tin học kỳ (academicTermId).",
        400,
        "ACADEMIC_TERM_REQUIRED",
      );
    }
    return { isAll: false, termId: null, term: null };
  }

  // Kiểm tra định dạng ObjectId
  if (!isValidObjectId(normalized)) {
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
    return { isAll: false, termId: term._id, term };
  }

  return { isAll: false, termId: new mongoose.Types.ObjectId(normalized), term: null };
};

// ====================
// Helper dùng chung: Kiểm tra học kỳ có cho phép ghi dữ liệu hay không (Chặn CLOSED)
// ====================
const assertTermIsWritable = async (
  termIdOrObj,
  { requireActive = false, actionName = "thực hiện thao tác này" } = {},
) => {
  const id =
    termIdOrObj && typeof termIdOrObj === "object" && termIdOrObj._id
      ? String(termIdOrObj._id).trim()
      : termIdOrObj !== null && termIdOrObj !== undefined
        ? String(termIdOrObj).trim()
        : "";

  if (!id || !isValidObjectId(id)) {
    throw new AppError(
      "Không xác định được học kỳ hợp lệ để thực hiện thao tác.",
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
      `Học kỳ ${term.code || term.name} đã đóng. Không thể ${actionName}.`,
      403,
      "TERM_CLOSED",
    );
  }

  if (requireActive && term.status !== "ACTIVE") {
    throw new AppError(
      `Học kỳ ${term.code || term.name} hiện không ở trạng thái đang hoạt động (ACTIVE). Không thể ${actionName}.`,
      403,
      "TERM_NOT_ACTIVE",
    );
  }

  return term;
};

// ====================
// 1. Lấy danh sách tất cả học kỳ
// ====================
const getAllTerms = async ({ status = "", academicYear = "", search = "" } = {}) => {
  const query = {};

  if (status && status !== "ALL") {
    query.status = status;
  }

  if (academicYear && academicYear !== "ALL") {
    query.academicYear = academicYear;
  }

  if (typeof search === "string" && search.trim()) {
    const term = escapeRegex(search.trim());
    const regex = new RegExp(term, "i");
    query.$or = [{ name: regex }, { code: regex }, { academicYear: regex }];
  }

  const terms = await AcademicTerm.find(query)
    .sort({ startDate: -1, createdAt: -1 })
    .populate({ path: "createdBy", select: "fullName email role" })
    .lean();

  // Đính kèm thống kê cơ bản (số lượng hồ sơ TTDN và đề tài KLTN)
  const termIds = terms.map((t) => t._id);
  const [internshipCounts, thesisCounts] = await Promise.all([
    Internship.aggregate([
      { $match: { academicTermId: { $in: termIds } } },
      { $group: { _id: "$academicTermId", count: { $sum: 1 } } },
    ]),
    Thesis.aggregate([
      { $match: { academicTermId: { $in: termIds } } },
      { $group: { _id: "$academicTermId", count: { $sum: 1 } } },
    ]),
  ]);

  const internshipMap = {};
  internshipCounts.forEach((i) => {
    internshipMap[i._id.toString()] = i.count;
  });

  const thesisMap = {};
  thesisCounts.forEach((t) => {
    thesisMap[t._id.toString()] = t.count;
  });

  return terms.map((t) => ({
    ...t,
    internshipCount: internshipMap[t._id.toString()] || 0,
    thesisCount: thesisMap[t._id.toString()] || 0,
  }));
};

// ====================
// 2. Lấy học kỳ hiện tại (Ưu tiên tuyệt đối trạng thái ACTIVE, không bao giờ trả CLOSED)
// ====================
const getCurrentAcademicTerm = async () => {
  const activeTerm = await AcademicTerm.findOne({ status: "ACTIVE" })
    .sort({ updatedAt: -1 })
    .populate({ path: "createdBy", select: "fullName email role" })
    .lean();

  if (activeTerm) {
    return activeTerm;
  }

  throw new AppError(
    "Hiện không có học kỳ nào đang hoạt động. Vui lòng liên hệ quản trị viên.",
    404,
    "NO_ACTIVE_ACADEMIC_TERM",
  );
};

// ====================
// 2b. Lấy học kỳ đang kích hoạt (ACTIVE)
// ====================
const getActiveTerm = async () => {
  const activeTerm = await AcademicTerm.findOne({ status: "ACTIVE" })
    .sort({ updatedAt: -1 })
    .populate({ path: "createdBy", select: "fullName email role" })
    .lean();

  return activeTerm;
};

// ====================
// 3. Lấy thông tin chi tiết học kỳ theo ID
// ====================
const getTermById = async (id) => {
  const term = await AcademicTerm.findById(id)
    .populate({ path: "createdBy", select: "fullName email role" })
    .lean();

  if (!term) {
    throw new AppError("Không tìm thấy học kỳ yêu cầu", 404);
  }

  const [internshipCount, thesisCount] = await Promise.all([
    Internship.countDocuments({ academicTermId: term._id }),
    Thesis.countDocuments({ academicTermId: term._id }),
  ]);

  return {
    ...term,
    internshipCount,
    thesisCount,
  };
};

// ====================
// 4. Tạo mới học kỳ
// ====================
const createTerm = async (data, userId) => {
  const {
    name,
    academicYear,
    code,
    startDate,
    endDate,
    status = "DRAFT",
    description = null,
    internship = {},
    thesis = {},
  } = data;

  if (!name || !name.trim()) {
    throw new AppError("Tên học kỳ là bắt buộc", 400, "VALIDATION_ERROR");
  }
  if (!academicYear || !academicYear.trim()) {
    throw new AppError("Năm học là bắt buộc", 400, "VALIDATION_ERROR");
  }
  if (!code || !code.trim()) {
    throw new AppError("Mã học kỳ là bắt buộc", 400, "VALIDATION_ERROR");
  }
  if (!startDate || !endDate) {
    throw new AppError("Ngày bắt đầu và ngày kết thúc học kỳ là bắt buộc", 400, "VALIDATION_ERROR");
  }

  const startD = new Date(startDate);
  const endD = new Date(endDate);
  if (endD <= startD) {
    throw new AppError("Ngày kết thúc học kỳ phải sau ngày bắt đầu", 400, "INVALID_DATE_RANGE");
  }

  const cleanCode = code.trim().toUpperCase();

  // Kiểm tra tính duy nhất của mã
  const existingCode = await AcademicTerm.findOne({ code: cleanCode });
  if (existingCode) {
    throw new AppError(`Mã học kỳ "${cleanCode}" đã tồn tại. Vui lòng sử dụng mã khác.`, 409, "ACADEMIC_TERM_CODE_EXISTS");
  }

  // Kiểm tra tính duy nhất của tên và năm học
  const existingTermNameYear = await AcademicTerm.findOne({
    name: name.trim(),
    academicYear: academicYear.trim(),
  });
  if (existingTermNameYear) {
    throw new AppError(`Học kỳ "${name.trim()}" trong năm học "${academicYear.trim()}" đã tồn tại. Vui lòng kiểm tra lại.`, 409, "ACADEMIC_TERM_EXISTS");
  }

  // Kiểm tra tính hợp lệ của các mốc thời gian TTDN nếu có
  if (internship.registrationStart && internship.registrationEnd) {
    if (new Date(internship.registrationEnd) < new Date(internship.registrationStart)) {
      throw new AppError("Hạn chót đăng ký TTDN phải sau ngày bắt đầu đăng ký", 400, "INVALID_DATE_RANGE");
    }
  }
  if (internship.reportStart && internship.reportDeadline) {
    if (new Date(internship.reportDeadline) < new Date(internship.reportStart)) {
      throw new AppError("Hạn chót nộp báo cáo TTDN phải sau ngày bắt đầu nộp", 400, "INVALID_DATE_RANGE");
    }
  }
  if (internship.gradingStart && internship.gradingEnd) {
    if (new Date(internship.gradingEnd) < new Date(internship.gradingStart)) {
      throw new AppError("Hạn chót chấm điểm TTDN phải sau ngày bắt đầu chấm điểm", 400, "INVALID_DATE_RANGE");
    }
  }

  // Kiểm tra tính hợp lệ của các mốc thời gian KLTN nếu có
  if (thesis.registrationStart && thesis.registrationEnd) {
    if (new Date(thesis.registrationEnd) < new Date(thesis.registrationStart)) {
      throw new AppError("Hạn chót đăng ký KLTN phải sau ngày bắt đầu đăng ký", 400, "INVALID_DATE_RANGE");
    }
  }
  if (thesis.assignmentStart && thesis.assignmentEnd) {
    if (new Date(thesis.assignmentEnd) < new Date(thesis.assignmentStart)) {
      throw new AppError("Hạn chót phân công GVHD/PB phải sau ngày bắt đầu phân công", 400, "INVALID_DATE_RANGE");
    }
  }
  if (thesis.defenseStart && thesis.defenseEnd) {
    if (new Date(thesis.defenseEnd) < new Date(thesis.defenseStart)) {
      throw new AppError("Hạn chót bảo vệ khóa luận phải sau ngày bắt đầu bảo vệ", 400, "INVALID_DATE_RANGE");
    }
  }

  // Nếu trạng thái là ACTIVE, đóng học kỳ đang hoạt động trước (quy tắc duy nhất một học kỳ kích hoạt)
  if (status === "ACTIVE") {
    await AcademicTerm.updateMany({ status: "ACTIVE" }, { status: "CLOSED" });
  }

  let autoGradingStart = internship.gradingStart ? new Date(internship.gradingStart) : null;
  let autoGradingEnd = internship.gradingEnd ? new Date(internship.gradingEnd) : null;
  if (internship.registrationEnd && (!autoGradingStart || !autoGradingEnd)) {
    const dates = calculateInternshipGradingDates(internship.registrationEnd);
    if (!autoGradingStart) autoGradingStart = dates.gradingStart;
    if (!autoGradingEnd) autoGradingEnd = dates.gradingEnd;
  }

  const newTerm = await AcademicTerm.create({
    name: name.trim(),
    academicYear: academicYear.trim(),
    code: cleanCode,
    startDate: startD,
    endDate: endD,
    status,
    description: description ? description.trim() : null,
    internship: {
      registrationStart: internship.registrationStart ? new Date(internship.registrationStart) : null,
      registrationEnd: internship.registrationEnd ? new Date(internship.registrationEnd) : null,
      reportStart: internship.reportStart ? new Date(internship.reportStart) : null,
      reportDeadline: internship.reportDeadline ? new Date(internship.reportDeadline) : null,
      gradingStart: autoGradingStart,
      gradingEnd: autoGradingEnd,
    },
    thesis: {
      registrationStart: thesis.registrationStart ? new Date(thesis.registrationStart) : null,
      registrationEnd: thesis.registrationEnd ? new Date(thesis.registrationEnd) : null,
      assignmentStart: thesis.assignmentStart ? new Date(thesis.assignmentStart) : null,
      assignmentEnd: thesis.assignmentEnd ? new Date(thesis.assignmentEnd) : null,
      defenseStart: thesis.defenseStart ? new Date(thesis.defenseStart) : null,
      defenseEnd: thesis.defenseEnd ? new Date(thesis.defenseEnd) : null,
    },
    createdBy: userId || null,
  });

  return newTerm;
};

// ====================
// 5. Cập nhật thông tin học kỳ
// ====================
const updateTerm = async (id, data, userRole = null) => {
  const term = await AcademicTerm.findById(id);
  if (!term) {
    throw new AppError("Không tìm thấy học kỳ", 404);
  }

  const {
    name,
    academicYear,
    code,
    startDate,
    endDate,
    status,
    description,
    internship,
    thesis,
  } = data;

  if (code && code.trim()) {
    const cleanCode = code.trim().toUpperCase();
    if (cleanCode !== term.code) {
      const existing = await AcademicTerm.findOne({ code: cleanCode, _id: { $ne: term._id } });
      if (existing) {
        throw new AppError(`Mã học kỳ "${cleanCode}" đã được sử dụng bởi học kỳ khác.`, 409, "ACADEMIC_TERM_CODE_EXISTS");
      }
      term.code = cleanCode;
    }
  }

  if (name !== undefined) term.name = name.trim();
  if (academicYear !== undefined) term.academicYear = academicYear.trim();
  if (startDate !== undefined) term.startDate = new Date(startDate);
  if (endDate !== undefined) term.endDate = new Date(endDate);

  if (term.endDate <= term.startDate) {
    throw new AppError("Ngày kết thúc học kỳ phải sau ngày bắt đầu", 400, "INVALID_DATE_RANGE");
  }

  if (description !== undefined) term.description = description ? description.trim() : null;

  if (status !== undefined && status !== term.status) {
    if (userRole !== "ADMIN") {
      throw new AppError(
        "Chỉ Quản trị viên (ADMIN) mới có quyền thay đổi trạng thái học kỳ.",
        403,
        "FORBIDDEN_TERM_STATUS_CHANGE",
      );
    }
    if (status === "ACTIVE") {
      // Tự động đóng các học kỳ đang mở khác
      await AcademicTerm.updateMany({ _id: { $ne: term._id }, status: "ACTIVE" }, { status: "CLOSED" });
    }
    term.status = status;
  }

  if (internship) {
    const regStart = internship.registrationStart !== undefined
      ? (internship.registrationStart ? new Date(internship.registrationStart) : null)
      : term.internship?.registrationStart;

    const regEnd = internship.registrationEnd !== undefined
      ? (internship.registrationEnd ? new Date(internship.registrationEnd) : null)
      : term.internship?.registrationEnd;

    if (regStart && regEnd && regEnd < regStart) {
      throw new AppError("Hạn chót đăng ký TTDN phải sau ngày bắt đầu đăng ký", 400, "INVALID_DATE_RANGE");
    }

    // Tự động tính mốc thời gian chấm điểm TTDN nếu TBM chưa cung cấp thủ công
    let finalGradingStart = internship.gradingStart !== undefined
      ? (internship.gradingStart ? new Date(internship.gradingStart) : null)
      : term.internship?.gradingStart;
    let finalGradingEnd = internship.gradingEnd !== undefined
      ? (internship.gradingEnd ? new Date(internship.gradingEnd) : null)
      : term.internship?.gradingEnd;

    // Nếu có registrationEnd mà TBM chưa thiết lập ngày chấm điểm -> tự động tính
    if (regEnd && (!finalGradingStart || !finalGradingEnd)) {
      const dates = calculateInternshipGradingDates(regEnd);
      if (!finalGradingStart) finalGradingStart = dates.gradingStart;
      if (!finalGradingEnd) finalGradingEnd = dates.gradingEnd;
    }

    if (finalGradingStart && finalGradingEnd && finalGradingEnd < finalGradingStart) {
      throw new AppError("Hạn chót chấm điểm TTDN phải sau ngày bắt đầu chấm điểm", 400, "INVALID_DATE_RANGE");
    }

    const rStart = internship.reportStart !== undefined
      ? (internship.reportStart ? new Date(internship.reportStart) : null)
      : term.internship?.reportStart;
    const rEnd = internship.reportDeadline !== undefined
      ? (internship.reportDeadline ? new Date(internship.reportDeadline) : null)
      : term.internship?.reportDeadline;

    term.internship = {
      ...(term.internship?.toObject ? term.internship.toObject() : (term.internship || {})),
      registrationStart: regStart,
      registrationEnd: regEnd,
      reportStart: rStart,
      reportDeadline: rEnd,
      gradingStart: finalGradingStart,
      gradingEnd: finalGradingEnd,
    };
  }

  if (thesis) {
    term.thesis = {
      registrationStart: thesis.registrationStart !== undefined ? (thesis.registrationStart ? new Date(thesis.registrationStart) : null) : term.thesis?.registrationStart,
      registrationEnd: thesis.registrationEnd !== undefined ? (thesis.registrationEnd ? new Date(thesis.registrationEnd) : null) : term.thesis?.registrationEnd,
      assignmentStart: thesis.assignmentStart !== undefined ? (thesis.assignmentStart ? new Date(thesis.assignmentStart) : null) : term.thesis?.assignmentStart,
      assignmentEnd: thesis.assignmentEnd !== undefined ? (thesis.assignmentEnd ? new Date(thesis.assignmentEnd) : null) : term.thesis?.assignmentEnd,
      defenseStart: thesis.defenseStart !== undefined ? (thesis.defenseStart ? new Date(thesis.defenseStart) : null) : term.thesis?.defenseStart,
      defenseEnd: thesis.defenseEnd !== undefined ? (thesis.defenseEnd ? new Date(thesis.defenseEnd) : null) : term.thesis?.defenseEnd,
    };
  }

  await term.save();
  return term;
};

// ====================
// 6. Kích hoạt học kỳ (Chuyển sang ACTIVE)
// ====================
const activateTerm = async (id) => {
  const term = await AcademicTerm.findById(id);
  if (!term) {
    throw new AppError("Không tìm thấy học kỳ", 404);
  }

  // Chuyển toàn bộ học kỳ ACTIVE khác về CLOSED
  await AcademicTerm.updateMany({ _id: { $ne: term._id }, status: "ACTIVE" }, { status: "CLOSED" });

  term.status = "ACTIVE";
  try {
    await term.save();
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError(
        "Đang có một yêu cầu kích hoạt học kỳ khác diễn ra đồng thời. Vui lòng thử lại.",
        409,
        "CONCURRENT_ACTIVE_TERM_CONFLICT",
      );
    }
    throw err;
  }

  return term;
};

// ====================
// 7. Đóng học kỳ (Chuyển sang CLOSED)
// ====================
const closeTerm = async (id) => {
  const term = await AcademicTerm.findById(id);
  if (!term) {
    throw new AppError("Không tìm thấy học kỳ", 404);
  }

  term.status = "CLOSED";
  await term.save();

  return term;
};

// ====================
// 8. Xóa học kỳ an toàn (Kiểm tra dữ liệu liên kết)
// ====================
const deleteTerm = async (id) => {
  const term = await AcademicTerm.findById(id);
  if (!term) {
    throw new AppError("Không tìm thấy học kỳ", 404);
  }

  // Kiểm tra nếu có dữ liệu hồ sơ hoặc đề tài đã liên kết
  const [internshipCount, thesisCount] = await Promise.all([
    Internship.countDocuments({ academicTermId: term._id }),
    Thesis.countDocuments({ academicTermId: term._id }),
  ]);

  if (internshipCount > 0 || thesisCount > 0) {
    throw new AppError(
      `Không thể xóa học kỳ đã phát sinh dữ liệu (${internshipCount} hồ sơ TTDN, ${thesisCount} đề tài KLTN). Bạn có thể chuyển sang trạng thái ĐÃ ĐÓNG (CLOSED) để bảo toàn lịch sử.`,
      400,
    );
  }

  await AcademicTerm.findByIdAndDelete(term._id);
  return { message: "Đã xóa học kỳ thành công" };
};

// ====================
// 8b. Đóng / Mở khóa đăng ký đề tài KLTN (TBM / ADMIN)
// ====================
const toggleThesisRegistrationLock = async (id, { isLocked, newDeadline = null, userId = null }) => {
  const term = await AcademicTerm.findById(id);
  if (!term) {
    throw new AppError("Không tìm thấy học kỳ", 404);
  }
  if (term.status === "CLOSED") {
    throw new AppError(
      `Học kỳ ${term.code || term.name} đã đóng. Không thể thay đổi trạng thái khóa đăng ký KLTN.`,
      403,
      "TERM_CLOSED",
    );
  }

  if (!term.thesis) {
    term.thesis = {};
  }

  const shouldLock = Boolean(isLocked);
  term.thesis.isRegistrationLocked = shouldLock;

  if (shouldLock) {
    term.thesis.lockedAt = new Date();
    term.thesis.lockedBy = userId || null;
  } else {
    term.thesis.reopenedAt = new Date();
    term.thesis.reopenedBy = userId || null;

    if (newDeadline) {
      const deadlineDate = new Date(newDeadline);
      if (isNaN(deadlineDate.getTime())) {
        throw new AppError("Hạn chót mới không hợp lệ", 400);
      }
      term.thesis.registrationEnd = deadlineDate;
    } else if (term.thesis.registrationEnd && new Date() > new Date(term.thesis.registrationEnd)) {
      // Khi mở lại nếu đã quá hạn mà không chỉ định hạn mới -> gia hạn thêm 7 ngày
      const extendedDate = new Date();
      extendedDate.setDate(extendedDate.getDate() + 7);
      extendedDate.setHours(23, 59, 59, 999);
      term.thesis.registrationEnd = term.endDate && term.endDate > extendedDate ? extendedDate : term.endDate;
    }
  }

  await term.save();

  return await AcademicTerm.findById(term._id)
    .populate({ path: "thesis.lockedBy", select: "fullName email role" })
    .populate({ path: "thesis.reopenedBy", select: "fullName email role" })
    .populate({ path: "createdBy", select: "fullName email role" });
};

// ====================
// 9. Khởi tạo dữ liệu học kỳ mặc định ban đầu (Chỉ khi DB chưa có học kỳ nào; KHÔNG tự mở lại học kỳ đã đóng)
// ====================
const ensureDefaultActiveTerm = async () => {
  try {
    const existingCount = await AcademicTerm.countDocuments();

    if (existingCount === 0) {
      const hk1 = await AcademicTerm.create({
        name: "Học kỳ 1",
        academicYear: "2026-2027",
        code: "HK1-2026-2027",
        startDate: new Date("2026-08-01"),
        endDate: new Date("2027-01-15"),
        status: "ACTIVE",
        description: "Học kỳ 1 năm học 2026-2027 (Đang diễn ra)",
        internship: {
          registrationStart: new Date("2026-08-01"),
          registrationEnd: new Date("2026-09-30"),
          reportStart: new Date("2026-10-01"),
          reportDeadline: new Date("2026-12-31"),
        },
        thesis: {
          registrationStart: new Date("2026-08-01"),
          registrationEnd: new Date("2026-09-30"),
          assignmentStart: new Date("2026-10-01"),
          assignmentEnd: new Date("2026-11-15"),
          defenseStart: new Date("2026-12-15"),
          defenseEnd: new Date("2027-01-10"),
        },
      });
      console.log("Created default AcademicTerm: HK1-2026-2027 (ACTIVE)");

      await AcademicTerm.create({
        name: "Học kỳ 2",
        academicYear: "2026-2027",
        code: "HK2-2026-2027",
        startDate: new Date("2027-01-16"),
        endDate: new Date("2027-06-30"),
        status: "UPCOMING",
        description: "Học kỳ 2 năm học 2026-2027 (Sắp diễn ra)",
        internship: {
          registrationStart: new Date("2027-01-16"),
          registrationEnd: new Date("2027-02-28"),
          reportStart: new Date("2027-03-01"),
          reportDeadline: new Date("2027-05-30"),
        },
        thesis: {
          registrationStart: new Date("2027-01-16"),
          registrationEnd: new Date("2027-02-28"),
          assignmentStart: new Date("2027-03-01"),
          assignmentEnd: new Date("2027-04-15"),
          defenseStart: new Date("2027-05-15"),
          defenseEnd: new Date("2027-06-10"),
        },
      });
      console.log("Created default AcademicTerm: HK2-2026-2027 (UPCOMING)");

      return hk1;
    }

    const activeTerm = await AcademicTerm.findOne({ status: "ACTIVE" }).lean();
    if (!activeTerm) {
      console.warn(
        "AcademicTerm notice: Hiện không có học kỳ nào ở trạng thái ACTIVE. Hệ thống không tự kích hoạt lại học kỳ đã đóng.",
      );
      return null;
    }

    return activeTerm;
  } catch (err) {
    console.error("AcademicTerm startup sync warning:", err.message);
    return null;
  }
};

export { isValidObjectId, resolveTargetTermId, assertTermIsWritable };

export default {
  isValidObjectId,
  resolveTargetTermId,
  assertTermIsWritable,
  getAllTerms,
  getCurrentAcademicTerm,
  getActiveTerm,
  getTermById,
  createTerm,
  updateTerm,
  activateTerm,
  closeTerm,
  deleteTerm,
  toggleThesisRegistrationLock,
  ensureDefaultActiveTerm,
};
