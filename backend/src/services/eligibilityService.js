import Internship from "../models/Internship.js";
import Evaluation from "../models/Evaluation.js";
import Thesis from "../models/Thesis.js";
import AcademicTerm from "../models/AcademicTerm.js";
import { extractTermId, sameTerm } from "../utils/termGuard.js";

export const INTERNSHIP_PASS_SCORE = 5.0;
export const THESIS_PASS_SCORE = 4.0;

const formatTermLabel = (termDoc) => {
  if (!termDoc) return "học kỳ trước";
  if (typeof termDoc === "object") {
    if (termDoc.name && termDoc.academicYear) {
      return `${termDoc.name} năm học ${termDoc.academicYear}`;
    }
    return termDoc.name || termDoc.code || "học kỳ trước";
  }
  return "học kỳ trước";
};

const getTermCode = (termDoc) => {
  if (!termDoc || typeof termDoc !== "object") return null;
  return termDoc.code || null;
};

/**
 * Xác định kết quả cuối cùng của một hồ sơ Thực tập doanh nghiệp (TTDN).
 * Quy tắc đã chốt:
 * - Chỉ xét điểm cuối cùng đã được xác nhận/chốt (evaluation.status === "CONFIRMED" hoặc internship.status === "COMPLETED").
 * - Không phụ thuộc vào isScorePublished / scorePublishStatus.
 * - Điểm cuối cùng >= 5.0 -> PASS.
 * - Điểm cuối cùng < 5.0 -> FAIL.
 * - Điểm đang nhập dở / DRAFT / SUBMITTED chưa chốt hoặc chưa có điểm -> PENDING.
 * - Hồ sơ REJECTED / CANCELLED -> INACTIVE (không khóa đăng ký).
 */
export const evaluateInternshipRecordOutcome = (internship, evaluation) => {
  if (!internship) {
    return { outcome: "NONE", finalScore: null, isFinalized: false };
  }

  if (internship.status === "REJECTED" || internship.status === "CANCELLED") {
    return { outcome: "INACTIVE", finalScore: null, isFinalized: false };
  }

  const rawScore = evaluation?.score;
  const hasNumericScore =
    rawScore !== null && rawScore !== undefined && !isNaN(Number(rawScore));
  const numericScore = hasNumericScore ? Number(rawScore) : null;

  // Điểm được coi là điểm cuối cùng đã chốt khi:
  // 1) Phiếu đánh giá đã được xác nhận (CONFIRMED), HOẶC
  // 2) Hồ sơ thực tập đã được chốt hoàn thành (COMPLETED) kèm điểm hợp lệ
  // Lưu ý: Không phụ thuộc isScorePublished / scorePublishStatus (chưa công bố hoặc đang ẩn vẫn là điểm cuối cùng).
  const isFinalized = Boolean(
    hasNumericScore &&
      (evaluation?.status === "CONFIRMED" || internship.status === "COMPLETED"),
  );

  if (!isFinalized) {
    return { outcome: "PENDING", finalScore: null, isFinalized: false };
  }

  if (numericScore >= INTERNSHIP_PASS_SCORE) {
    return { outcome: "PASS", finalScore: numericScore, isFinalized: true };
  }

  return { outcome: "FAIL", finalScore: numericScore, isFinalized: true };
};

/**
 * Xác định kết quả cuối cùng của một sinh viên cụ thể trong một hồ sơ Khóa luận tốt nghiệp (KLTN).
 * Quy tắc đã chốt:
 * - Xác định độc lập cho SV1 (student1FinalScore / isStudent1Failed) và SV2 (student2FinalScore / isStudent2Failed).
 * - Không dùng điểm của SV1 để kết luận cho SV2 và ngược lại.
 * - Không phụ thuộc publishedScores.
 * - Có cờ đánh rớt cá nhân -> FAIL.
 * - Trạng thái GRADED hoặc COMPLETED có điểm cuối cùng cá nhân >= 4.0 (và không bị đánh rớt) -> PASS.
 * - Trạng thái GRADED hoặc COMPLETED có điểm cuối cùng cá nhân < 4.0 -> FAIL.
 * - Trạng thái REJECTED (từ chối đăng ký hoặc rớt do quá hạn) -> INACTIVE (cho phép đăng ký lại).
 * - Các trạng thái đang thực hiện / chưa có điểm cuối cùng -> PENDING.
 */
export const evaluateThesisStudentOutcome = (thesis, studentId) => {
  if (!thesis || !studentId) {
    return { outcome: "NONE", finalScore: null, isFailedFlag: false, isFinalized: false, studentRole: null };
  }

  const sid = String(studentId);
  const s1Id = extractTermId(thesis.studentId);
  const s2Id = extractTermId(thesis.secondStudentId);

  const isStudent1 = s1Id === sid;
  const isStudent2 = s2Id === sid;

  if (!isStudent1 && !isStudent2) {
    return { outcome: "NONE", finalScore: null, isFailedFlag: false, isFinalized: false, studentRole: null };
  }

  const studentRole = isStudent1 ? "STUDENT_1" : "STUDENT_2";

  if (thesis.status === "REJECTED") {
    return {
      outcome: "INACTIVE",
      finalScore: null,
      isFailedFlag: false,
      isFinalized: false,
      studentRole,
    };
  }

  const scores = thesis.scores || {};
  const isFailedFlag = isStudent1
    ? Boolean(scores.isStudent1Failed)
    : Boolean(scores.isStudent2Failed);

  // Chỉ lấy điểm cá nhân của đúng sinh viên đó.
  // Chỉ fallback sang scores.finalScore đối với đề tài 1 sinh viên khi student1FinalScore chưa được ghi.
  let rawScore = null;
  if (isStudent1) {
    if (scores.student1FinalScore !== null && scores.student1FinalScore !== undefined) {
      rawScore = scores.student1FinalScore;
    } else if (
      thesis.studentCount === 1 &&
      !thesis.secondStudentId &&
      scores.finalScore !== null &&
      scores.finalScore !== undefined
    ) {
      rawScore = scores.finalScore;
    }
  } else if (isStudent2) {
    if (scores.student2FinalScore !== null && scores.student2FinalScore !== undefined) {
      rawScore = scores.student2FinalScore;
    }
  }

  const hasNumericScore =
    rawScore !== null && rawScore !== undefined && !isNaN(Number(rawScore));
  const numericScore = hasNumericScore ? Number(rawScore) : null;

  // Nếu bị đánh rớt độc lập bằng cờ cá nhân -> FAIL
  if (isFailedFlag) {
    return {
      outcome: "FAIL",
      finalScore: numericScore !== null ? numericScore : 0,
      isFailedFlag: true,
      isFinalized: true,
      studentRole,
    };
  }

  // Điểm cuối cùng của KLTN được chốt khi đề tài đã ở trạng thái GRADED hoặc COMPLETED và có điểm cá nhân
  const isFinalizedStatus = thesis.status === "COMPLETED" || thesis.status === "GRADED";
  if (isFinalizedStatus && hasNumericScore) {
    if (numericScore >= THESIS_PASS_SCORE) {
      return {
        outcome: "PASS",
        finalScore: numericScore,
        isFailedFlag: false,
        isFinalized: true,
        studentRole,
      };
    }
    return {
      outcome: "FAIL",
      finalScore: numericScore,
      isFailedFlag: false,
      isFinalized: true,
      studentRole,
    };
  }

  // Chưa có kết quả cuối cùng
  return {
    outcome: "PENDING",
    finalScore: null,
    isFailedFlag: false,
    isFinalized: false,
    studentRole,
  };
};

/**
 * Kiểm tra quyền đăng ký Thực tập doanh nghiệp (TTDN) của một sinh viên cho học kỳ mục tiêu.
 * Nguồn chân lý duy nhất ở Backend — kiểm tra lịch sử toàn bộ học kỳ (cả studentId & secondStudentId).
 */
export const checkInternshipEligibility = async (studentId, targetTermId = null) => {
  if (!studentId) {
    return {
      canRegister: false,
      status: "INVALID_STUDENT",
      code: "STUDENT_NOT_FOUND",
      reason: "Không tìm thấy thông tin sinh viên.",
      academicTermId: null,
      academicTermCode: null,
      academicTermName: null,
      finalScore: null,
      sourceRecordId: null,
    };
  }

  let resolvedTermId = extractTermId(targetTermId);
  let targetTermDoc = null;
  if (resolvedTermId) {
    targetTermDoc = await AcademicTerm.findById(resolvedTermId).lean();
  } else {
    targetTermDoc = await AcademicTerm.findOne({ status: "ACTIVE" }).lean();
    resolvedTermId = targetTermDoc ? String(targetTermDoc._id) : "";
  }

  // Lấy toàn bộ lịch sử hồ sơ TTDN của sinh viên (cả vai trò SV1 và SV2) trên mọi học kỳ
  const internships = await Internship.find({
    $or: [{ studentId }, { secondStudentId: studentId }],
  })
    .sort({ createdAt: -1 })
    .populate("academicTermId")
    .lean();

  const internshipIds = internships.map((i) => i._id);
  const evaluations =
    internshipIds.length > 0
      ? await Evaluation.find({
          evaluationType: "INTERNSHIP",
          targetId: { $in: internshipIds },
        })
          .sort({ createdAt: -1 })
          .lean()
      : [];

  const evalByInternshipId = new Map();
  for (const ev of evaluations) {
    const key = String(ev.targetId);
    if (!evalByInternshipId.has(key)) {
      evalByInternshipId.set(key, ev);
    }
  }

  const evaluatedRecords = internships.map((intern) => {
    const ev = evalByInternshipId.get(String(intern._id)) || null;
    const result = evaluateInternshipRecordOutcome(intern, ev);
    return { intern, ev, ...result };
  });

  // 1. Ưu tiên cao nhất: Đã ĐẠT TTDN ở bất kỳ học kỳ nào (>= 5.0, đã chốt)
  const passedRecord = evaluatedRecords.find((r) => r.outcome === "PASS");
  if (passedRecord) {
    const termDoc = passedRecord.intern.academicTermId;
    const termLabel = formatTermLabel(termDoc);
    return {
      canRegister: false,
      status: "PASSED",
      code: "INTERNSHIP_ALREADY_PASSED",
      reason: `Bạn đã hoàn thành và đạt Thực tập doanh nghiệp ở ${termLabel}. Bạn không cần đăng ký lại học phần này.`,
      academicTermId: extractTermId(termDoc) || null,
      academicTermCode: getTermCode(termDoc),
      academicTermName: termLabel,
      finalScore: passedRecord.finalScore,
      sourceRecordId: String(passedRecord.intern._id),
    };
  }

  // 2. Đã có hồ sơ hoạt động trong học kỳ mục tiêu (không phải REJECTED/CANCELLED)
  if (resolvedTermId) {
    const activeInTargetTerm = evaluatedRecords.find(
      (r) =>
        sameTerm(r.intern.academicTermId, resolvedTermId) &&
        r.intern.status !== "REJECTED" &&
        r.intern.status !== "CANCELLED",
    );
    if (activeInTargetTerm) {
      const termDoc = activeInTargetTerm.intern.academicTermId || targetTermDoc;
      const termLabel = formatTermLabel(termDoc);
      return {
        canRegister: false,
        status: "ACTIVE_IN_TERM",
        code: "INTERNSHIP_ALREADY_REGISTERED",
        reason: `Bạn đã có hồ sơ Thực tập doanh nghiệp (${activeInTargetTerm.intern.status}) trong ${termLabel}. Không thể đăng ký thêm hồ sơ mới.`,
        academicTermId: resolvedTermId,
        academicTermCode: getTermCode(termDoc),
        academicTermName: termLabel,
        finalScore: activeInTargetTerm.finalScore,
        sourceRecordId: String(activeInTargetTerm.intern._id),
      };
    }
  }

  // 3. Còn hồ sơ ở học kỳ trước đang thực hiện / chưa có kết quả cuối cùng -> TẠM CHẶN
  const pendingPrevious = evaluatedRecords.find(
    (r) =>
      r.outcome === "PENDING" &&
      (!resolvedTermId || !sameTerm(r.intern.academicTermId, resolvedTermId)),
  );
  if (pendingPrevious) {
    const termDoc = pendingPrevious.intern.academicTermId;
    const termLabel = formatTermLabel(termDoc);
    return {
      canRegister: false,
      status: "PENDING_PREVIOUS_RESULT",
      code: "INTERNSHIP_PENDING_PREVIOUS_RESULT",
      reason: `Hồ sơ Thực tập doanh nghiệp của bạn ở ${termLabel} chưa có kết quả cuối cùng. Vui lòng chờ kết quả trước khi đăng ký học kỳ mới.`,
      academicTermId: extractTermId(termDoc) || null,
      academicTermCode: getTermCode(termDoc),
      academicTermName: termLabel,
      finalScore: null,
      sourceRecordId: String(pendingPrevious.intern._id),
    };
  }

  // 4. Kiểm tra có học kỳ ACTIVE mục tiêu không
  if (!targetTermDoc) {
    return {
      canRegister: false,
      status: "TERM_NOT_OPEN",
      code: "ACTIVE_TERM_NOT_FOUND",
      reason: "Hiện tại hệ thống chưa xác định được học kỳ đang hoạt động. Vui lòng liên hệ quản trị viên.",
      academicTermId: null,
      academicTermCode: null,
      academicTermName: null,
      finalScore: null,
      sourceRecordId: null,
    };
  }

  // 5. Đã RỚT TTDN ở học kỳ trước -> ĐƯỢC PHÉP đăng ký lại
  const failedPrevious = evaluatedRecords.find((r) => r.outcome === "FAIL");
  if (failedPrevious) {
    const termDoc = failedPrevious.intern.academicTermId;
    const termLabel = formatTermLabel(termDoc);
    return {
      canRegister: true,
      status: "FAILED",
      code: null,
      reason: `Bạn chưa đạt Thực tập doanh nghiệp ở ${termLabel}. Bạn có thể đăng ký lại ở học kỳ hiện tại nếu cổng đăng ký đang mở.`,
      academicTermId: extractTermId(termDoc) || null,
      academicTermCode: getTermCode(termDoc),
      academicTermName: termLabel,
      finalScore: failedPrevious.finalScore,
      sourceRecordId: String(failedPrevious.intern._id),
    };
  }

  // 6. Chưa từng đăng ký hoặc chỉ có hồ sơ bị từ chối/hủy -> ĐỦ ĐIỀU KIỆN
  return {
    canRegister: true,
    status: "ELIGIBLE",
    code: null,
    reason: null,
    academicTermId: resolvedTermId || null,
    academicTermCode: getTermCode(targetTermDoc),
    academicTermName: formatTermLabel(targetTermDoc),
    finalScore: null,
    sourceRecordId: null,
  };
};

/**
 * Kiểm tra quyền đăng ký Khóa luận tốt nghiệp (KLTN) của một sinh viên cho học kỳ mục tiêu.
 * Nguồn chân lý duy nhất ở Backend — kiểm tra lịch sử toàn bộ học kỳ và kết quả cá nhân SV1/SV2 độc lập.
 */
export const checkThesisEligibility = async (
  studentId,
  targetTermId = null,
  { excludeThesisId = null } = {},
) => {
  if (!studentId) {
    return {
      canRegister: false,
      status: "INVALID_STUDENT",
      code: "STUDENT_NOT_FOUND",
      reason: "Không tìm thấy thông tin sinh viên.",
      academicTermId: null,
      academicTermCode: null,
      academicTermName: null,
      finalScore: null,
      isFailedFlag: false,
      sourceRecordId: null,
    };
  }

  let resolvedTermId = extractTermId(targetTermId);
  let targetTermDoc = null;
  if (resolvedTermId) {
    targetTermDoc = await AcademicTerm.findById(resolvedTermId).lean();
  } else {
    targetTermDoc = await AcademicTerm.findOne({ status: "ACTIVE" }).lean();
    resolvedTermId = targetTermDoc ? String(targetTermDoc._id) : "";
  }

  const query = {
    $or: [{ studentId }, { secondStudentId: studentId }],
  };
  if (excludeThesisId) {
    query._id = { $ne: excludeThesisId };
  }

  const theses = await Thesis.find(query)
    .sort({ createdAt: -1 })
    .populate("academicTermId")
    .lean();

  const evaluatedRecords = theses.map((thesis) => {
    const result = evaluateThesisStudentOutcome(thesis, studentId);
    return { thesis, ...result };
  });

  // 1. Ưu tiên cao nhất: Đã ĐẠT KLTN ở bất kỳ học kỳ nào (>= 4.0, không bị đánh rớt)
  const passedRecord = evaluatedRecords.find((r) => r.outcome === "PASS");
  if (passedRecord) {
    const termDoc = passedRecord.thesis.academicTermId;
    const termLabel = formatTermLabel(termDoc);
    return {
      canRegister: false,
      status: "PASSED",
      code: "THESIS_ALREADY_PASSED",
      reason: `Bạn đã hoàn thành và đạt Khóa luận tốt nghiệp ở ${termLabel}. Bạn không cần đăng ký lại học phần này.`,
      academicTermId: extractTermId(termDoc) || null,
      academicTermCode: getTermCode(termDoc),
      academicTermName: termLabel,
      finalScore: passedRecord.finalScore,
      isFailedFlag: false,
      sourceRecordId: String(passedRecord.thesis._id),
    };
  }

  // 2. Đã có đề tài hoạt động trong học kỳ mục tiêu (không phải REJECTED)
  if (resolvedTermId) {
    const activeInTargetTerm = evaluatedRecords.find(
      (r) =>
        sameTerm(r.thesis.academicTermId, resolvedTermId) &&
        r.thesis.status !== "REJECTED",
    );
    if (activeInTargetTerm) {
      const termDoc = activeInTargetTerm.thesis.academicTermId || targetTermDoc;
      const termLabel = formatTermLabel(termDoc);
      return {
        canRegister: false,
        status: "ACTIVE_IN_TERM",
        code: "THESIS_ALREADY_REGISTERED",
        reason: `Bạn đã tham gia đề tài Khóa luận tốt nghiệp ("${activeInTargetTerm.thesis.thesisTitle}") trong ${termLabel}.`,
        academicTermId: resolvedTermId,
        academicTermCode: getTermCode(termDoc),
        academicTermName: termLabel,
        finalScore: activeInTargetTerm.finalScore,
        isFailedFlag: activeInTargetTerm.isFailedFlag,
        sourceRecordId: String(activeInTargetTerm.thesis._id),
      };
    }
  }

  // 3. Còn đề tài ở học kỳ trước đang thực hiện / chưa có kết quả cuối cùng -> TẠM CHẶN
  const pendingPrevious = evaluatedRecords.find(
    (r) =>
      r.outcome === "PENDING" &&
      (!resolvedTermId || !sameTerm(r.thesis.academicTermId, resolvedTermId)),
  );
  if (pendingPrevious) {
    const termDoc = pendingPrevious.thesis.academicTermId;
    const termLabel = formatTermLabel(termDoc);
    return {
      canRegister: false,
      status: "PENDING_PREVIOUS_RESULT",
      code: "THESIS_PENDING_PREVIOUS_RESULT",
      reason: `Hồ sơ Khóa luận tốt nghiệp của bạn ở ${termLabel} chưa có kết quả cuối cùng. Vui lòng chờ kết quả trước khi đăng ký học kỳ mới.`,
      academicTermId: extractTermId(termDoc) || null,
      academicTermCode: getTermCode(termDoc),
      academicTermName: termLabel,
      finalScore: null,
      isFailedFlag: false,
      sourceRecordId: String(pendingPrevious.thesis._id),
    };
  }

  // 4. Kiểm tra có học kỳ ACTIVE mục tiêu không
  if (!targetTermDoc) {
    return {
      canRegister: false,
      status: "TERM_NOT_OPEN",
      code: "ACTIVE_TERM_NOT_FOUND",
      reason: "Hiện tại hệ thống chưa xác định được học kỳ đang hoạt động. Vui lòng liên hệ quản trị viên.",
      academicTermId: null,
      academicTermCode: null,
      academicTermName: null,
      finalScore: null,
      isFailedFlag: false,
      sourceRecordId: null,
    };
  }

  // 5. Đã RỚT KLTN ở học kỳ trước -> ĐƯỢC PHÉP đăng ký lại
  const failedPrevious = evaluatedRecords.find((r) => r.outcome === "FAIL");
  if (failedPrevious) {
    const termDoc = failedPrevious.thesis.academicTermId;
    const termLabel = formatTermLabel(termDoc);
    return {
      canRegister: true,
      status: "FAILED",
      code: null,
      reason: `Bạn chưa đạt Khóa luận tốt nghiệp ở ${termLabel}. Bạn có thể đăng ký lại ở học kỳ hiện tại nếu cổng đăng ký đang mở.`,
      academicTermId: extractTermId(termDoc) || null,
      academicTermCode: getTermCode(termDoc),
      academicTermName: termLabel,
      finalScore: failedPrevious.finalScore,
      isFailedFlag: failedPrevious.isFailedFlag,
      sourceRecordId: String(failedPrevious.thesis._id),
    };
  }

  // 6. Chưa từng đăng ký hoặc chỉ có đề tài bị từ chối -> ĐỦ ĐIỀU KIỆN
  return {
    canRegister: true,
    status: "ELIGIBLE",
    code: null,
    reason: null,
    academicTermId: resolvedTermId || null,
    academicTermCode: getTermCode(targetTermDoc),
    academicTermName: formatTermLabel(targetTermDoc),
    finalScore: null,
    isFailedFlag: false,
    sourceRecordId: null,
  };
};

export default {
  INTERNSHIP_PASS_SCORE,
  THESIS_PASS_SCORE,
  evaluateInternshipRecordOutcome,
  evaluateThesisStudentOutcome,
  checkInternshipEligibility,
  checkThesisEligibility,
};
