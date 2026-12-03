import AppError from "./AppError.js";
import Student from "../models/Student.js";
import Internship from "../models/Internship.js";
import Lecturer from "../models/Lecturer.js";
import { resolveStudentActiveTerm, termFilter } from "./termGuard.js";

/**
 * Danh sách trạng thái hồ sơ TTDN đã được TBM duyệt (có thể truy cập tài liệu
 * khi đã được TBM phân công Giảng viên Giám sát hợp lệ).
 * Lưu ý nghiệp vụ:
 * - TBM phân công GVGS có hiệu lực ngay (kể cả khi status là PENDING_SUPERVISOR_ACCEPTANCE),
 *   không yêu cầu GVGS phải xác nhận tiếp nhận lần nữa.
 * - Trạng thái APPROVED nhưng chưa có lecturerId vẫn KHÔNG được phép truy cập.
 */
export const ALLOWED_INTERNSHIP_DOCUMENT_STATUSES = [
  "APPROVED",
  "PENDING_SUPERVISOR_ACCEPTANCE",
  "INTERNING",
  "COMPLETED",
];

const extractObjectIdString = (val) => {
  if (!val) return null;
  if (typeof val === "object" && val._id) {
    return val._id.toString();
  }
  return val.toString();
};

/**
 * Đánh giá quyền truy cập chức năng Tài liệu Thực tập (xem/tải/nộp/xóa)
 * dựa trên hồ sơ TTDN trong học kỳ hiện tại.
 */
export const evaluateInternshipDocumentAccess = (internship) => {
  if (!internship) {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "INTERNSHIP_NOT_REGISTERED",
      reason: "NO_INTERNSHIP",
      message:
        "Bạn chưa đăng ký hồ sơ Thực tập Doanh nghiệp trong học kỳ hiện tại.",
    };
  }

  const status = internship.status;

  if (status === "REJECTED" || internship.rejectedAt) {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "INTERNSHIP_DOCUMENTS_LOCKED",
      reason: "REJECTED",
      message:
        "Hồ sơ thực tập của bạn đã bị từ chối. Bạn không có quyền truy cập tài liệu thực tập.",
    };
  }

  if (status === "CANCELLED") {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "INTERNSHIP_DOCUMENTS_LOCKED",
      reason: "CANCELLED",
      message:
        "Hồ sơ thực tập của bạn đã bị hủy. Bạn không có quyền truy cập tài liệu thực tập.",
    };
  }

  if (status === "PENDING") {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "INTERNSHIP_DOCUMENTS_LOCKED",
      reason: "PENDING",
      message:
        "Hồ sơ thực tập của bạn đang chờ Trưởng Bộ Môn xét duyệt.",
    };
  }

  if (!ALLOWED_INTERNSHIP_DOCUMENT_STATUSES.includes(status)) {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "INTERNSHIP_DOCUMENTS_LOCKED",
      reason: status || "INVALID_STATUS",
      message:
        "Hồ sơ thực tập của bạn chưa ở trạng thái hợp lệ để sử dụng chức năng tài liệu.",
    };
  }

  const supervisorId = extractObjectIdString(internship.lecturerId);
  if (!supervisorId) {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "INTERNSHIP_NO_SUPERVISOR",
      reason: "NO_SUPERVISOR",
      message:
        "Hồ sơ thực tập đã được duyệt nhưng chưa được phân công Giảng viên Giám sát.",
    };
  }

  return {
    allowed: true,
    statusCode: 200,
    errorCode: null,
    reason: null,
    message: null,
    supervisorId,
  };
};

export const canStudentAccessInternshipDocuments = (internship) =>
  evaluateInternshipDocumentAccess(internship).allowed;

export const assertInternshipDocumentAccess = (internship) => {
  const result = evaluateInternshipDocumentAccess(internship);
  if (!result.allowed) {
    throw new AppError(result.message, result.statusCode, result.errorCode);
  }
  return result;
};

/**
 * Hàm kiểm tra điều kiện truy cập Tài liệu TTDN dùng chung cho sinh viên:
 * 1. Lấy Student tương ứng với tài khoản đăng nhập.
 * 2. Xác định học kỳ đang hoạt động (ACTIVE) — không fallback sang học kỳ cũ.
 * 3. Lấy hồ sơ Internship mới nhất của sinh viên trong học kỳ hiện tại.
 * 4. Kiểm tra trạng thái hồ sơ đã được TBM duyệt và chưa bị từ chối/hủy.
 * 5. Kiểm tra GVGS đã được TBM phân công hợp lệ và tồn tại trong hệ thống.
 * 6. Từ chối truy cập (403) nếu không đáp ứng đầy đủ điều kiện.
 */
export const resolveStudentInternshipDocumentAccess = async (
  userId,
  {
    academicTermId = null,
    populate = false,
    populateStudentUser = false,
    verifySupervisorExists = true,
  } = {},
) => {
  if (!userId) {
    throw new AppError("Vui lòng đăng nhập để truy cập tài liệu thực tập.", 401);
  }

  let studentQuery = Student.findOne({ userId });
  if (populateStudentUser) {
    studentQuery = studentQuery.populate("userId", "fullName");
  }
  const student = await studentQuery;
  if (!student) {
    throw new AppError(
      "Không tìm thấy thông tin sinh viên.",
      403,
      "STUDENT_NOT_FOUND",
    );
  }

  const scope = await resolveStudentActiveTerm(academicTermId, {
    required: false,
  });
  if (!scope.termId) {
    throw new AppError(
      "Hiện tại hệ thống chưa xác định được học kỳ đang hoạt động.",
      403,
      "ACTIVE_TERM_NOT_FOUND",
    );
  }

  let internshipQuery = Internship.findOne({
    $or: [{ studentId: student._id }, { secondStudentId: student._id }],
    ...termFilter(scope),
  }).sort({ createdAt: -1 });

  if (populate) {
    internshipQuery = internshipQuery
      .populate({
        path: "lecturerId",
        populate: { path: "userId", select: "fullName email phone" },
        select: "academicTitle userId lecturerCode",
      })
      .populate("companyId", "name code address");
  }

  const internship = await internshipQuery;
  const evalResult = assertInternshipDocumentAccess(internship);

  if (verifySupervisorExists) {
    const isPopulatedLecturer =
      populate &&
      internship.lecturerId &&
      typeof internship.lecturerId === "object" &&
      Boolean(internship.lecturerId._id);

    if (!isPopulatedLecturer) {
      const lecturerExists = await Lecturer.exists({
        _id: evalResult.supervisorId,
      });
      if (!lecturerExists) {
        throw new AppError(
          "Hồ sơ thực tập đã được duyệt nhưng chưa được phân công Giảng viên Giám sát hợp lệ.",
          403,
          "INTERNSHIP_NO_SUPERVISOR",
        );
      }
    }
  }

  return {
    student,
    scope,
    internship,
    supervisorId: evalResult.supervisorId,
  };
};

export default {
  ALLOWED_INTERNSHIP_DOCUMENT_STATUSES,
  evaluateInternshipDocumentAccess,
  canStudentAccessInternshipDocuments,
  assertInternshipDocumentAccess,
  resolveStudentInternshipDocumentAccess,
};
