import AppError from "./AppError.js";

/**
 * Danh sách trạng thái hồ sơ KLTN đã được duyệt và được phép truy cập tài liệu / nộp file.
 * Đồng bộ với vòng đời trạng thái trong Thesis model và thesisProgressService.
 */
export const ALLOWED_THESIS_DOCUMENT_STATUSES = [
  "APPROVED",
  "ASSIGNED_REVIEWERS",
  "IN_PROGRESS",
  "SUBMITTED",
  "GRADED",
  "COMPLETED",
];

export const PENDING_SUPERVISOR_APPROVAL_STATUSES = [
  "PENDING_SUPERVISOR_APPROVAL",
  "PENDING_SUPERVISOR_ACCEPTANCE",
];

export const PENDING_SUPERVISOR_APPROVAL_MESSAGE =
  "Đề tài đang chờ Giảng viên hướng dẫn duyệt. Bạn có thể sử dụng chức năng tài liệu và nộp file sau khi đề tài được duyệt.";

export const evaluateThesisDocumentAccess = (thesis) => {
  if (!thesis) {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "THESIS_NOT_FOUND",
      reason: "NO_THESIS",
      message: "Bạn chưa có đề tài khóa luận hợp lệ trong học kỳ này.",
    };
  }

  const status = thesis.status;

  if (status === "WAITING_FOR_STUDENT2_CONFIRMATION") {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "THESIS_DOCUMENTS_LOCKED",
      reason: status,
      message:
        "Đề tài đang chờ Sinh viên 2 xác nhận tham gia nhóm. Bạn chỉ có thể sử dụng chức năng tài liệu và nộp file sau khi đề tài được Giảng viên hướng dẫn duyệt.",
    };
  }

  if (status === "WAITING_FOR_SUPERVISOR_REQUEST") {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "THESIS_DOCUMENTS_LOCKED",
      reason: status,
      message:
        "Nhóm chưa gửi yêu cầu đến Giảng viên hướng dẫn. Bạn chỉ có thể sử dụng chức năng tài liệu và nộp file sau khi đề tài được duyệt.",
    };
  }

  if (PENDING_SUPERVISOR_APPROVAL_STATUSES.includes(status)) {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "THESIS_DOCUMENTS_LOCKED",
      reason: status,
      message: PENDING_SUPERVISOR_APPROVAL_MESSAGE,
    };
  }

  if (status === "PENDING_TBM_APPROVAL") {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "THESIS_DOCUMENTS_LOCKED",
      reason: status,
      message:
        "Đề tài đang chờ Trưởng bộ môn duyệt. Bạn chỉ có thể sử dụng chức năng tài liệu và nộp file sau khi đề tài được duyệt.",
    };
  }

  if (status === "REJECTED" || status === "CANCELLED") {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "THESIS_DOCUMENTS_LOCKED",
      reason: status,
      message:
        "Đề tài khóa luận đã bị từ chối hoặc không còn hiệu lực. Bạn không thể truy cập tài liệu hoặc nộp file cho đề tài này.",
    };
  }

  if (!ALLOWED_THESIS_DOCUMENT_STATUSES.includes(status)) {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "THESIS_DOCUMENTS_LOCKED",
      reason: status || "INVALID_STATUS",
      message: "Hồ sơ khóa luận chưa ở trạng thái được phép sử dụng chức năng tài liệu và nộp file.",
    };
  }

  // Trường hợp nhóm 2 sinh viên nhưng SV2 chưa xác nhận (phòng dữ liệu bất nhất)
  if (
    thesis.secondStudentId &&
    thesis.student2Status &&
    thesis.student2Status !== "ACCEPTED"
  ) {
    return {
      allowed: false,
      statusCode: 403,
      errorCode: "THESIS_DOCUMENTS_LOCKED",
      reason: "STUDENT2_NOT_ACCEPTED",
      message:
        "Sinh viên 2 chưa xác nhận tham gia nhóm đề tài. Không thể sử dụng chức năng tài liệu và nộp file.",
    };
  }

  return {
    allowed: true,
    statusCode: 200,
    errorCode: null,
    reason: null,
    message: null,
  };
};

export const canStudentAccessThesisDocuments = (thesis) =>
  evaluateThesisDocumentAccess(thesis).allowed;

export const assertThesisDocumentAccess = (thesis) => {
  const result = evaluateThesisDocumentAccess(thesis);
  if (!result.allowed) {
    throw new AppError(result.message, result.statusCode, result.errorCode);
  }
  return true;
};

export default {
  ALLOWED_THESIS_DOCUMENT_STATUSES,
  PENDING_SUPERVISOR_APPROVAL_STATUSES,
  PENDING_SUPERVISOR_APPROVAL_MESSAGE,
  evaluateThesisDocumentAccess,
  canStudentAccessThesisDocuments,
  assertThesisDocumentAccess,
};
