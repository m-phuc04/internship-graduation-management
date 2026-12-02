import Evaluation from "../models/Evaluation.js";
import AppError from "./AppError.js";
import {
  evaluateInternshipRecordOutcome,
  evaluateThesisStudentOutcome,
} from "../services/eligibilityService.js";
import { isInternshipScorePublished } from "./scoreSanitizer.js";

export const LOCKED_ACTIVITY_MESSAGE =
  "Hoạt động đã hoàn thành và kết quả đã được công bố. Không thể thực hiện thao tác chỉnh sửa.";

/**
 * Kiểm tra hồ sơ Thực tập doanh nghiệp (TTDN) đã bị khóa READ-ONLY đối với sinh viên hay chưa.
 * Chỉ khóa khi:
 * 1) Hồ sơ đã có kết quả cuối cùng được xác nhận/chốt (outcome.isFinalized === true:
 *    evaluation.status === "CONFIRMED" hoặc internship.status === "COMPLETED" kèm điểm số hợp lệ), VÀ
 * 2) Kết quả đã được công bố cho sinh viên (isInternshipScorePublished === true và không bị HIDDEN).
 */
export const isInternshipReadOnlyForStudent = (internship, evaluation) => {
  if (!internship || !evaluation) return false;
  const outcome = evaluateInternshipRecordOutcome(internship, evaluation);
  const isPublished = isInternshipScorePublished(evaluation, internship);
  return Boolean(outcome.isFinalized && isPublished);
};

export const checkInternshipReadOnlyForStudent = async (internship, evaluation = null) => {
  if (!internship) return false;
  let evalDoc = evaluation;
  if (!evalDoc) {
    evalDoc = await Evaluation.findOne({
      evaluationType: "INTERNSHIP",
      targetId: internship._id,
    })
      .sort({ createdAt: -1 })
      .lean();
  }
  return isInternshipReadOnlyForStudent(internship, evalDoc);
};

export const assertInternshipEditableByStudent = async (internship, evaluation = null) => {
  const isLocked = await checkInternshipReadOnlyForStudent(internship, evaluation);
  if (isLocked) {
    throw new AppError(LOCKED_ACTIVITY_MESSAGE, 403, "ACTIVITY_LOCKED");
  }
};

/**
 * Kiểm tra hồ sơ Khóa luận tốt nghiệp (KLTN) đã bị khóa READ-ONLY đối với một sinh viên cụ thể hay chưa.
 * Kiểm tra ĐỘC LẬP cho từng sinh viên (SV1 / SV2):
 * 1) Sinh viên đó đã có kết quả cuối cùng (outcome.isFinalized === true:
 *    status GRADED/COMPLETED kèm điểm tổng kết cá nhân, hoặc cờ đánh rớt cá nhân), VÀ
 * 2) Điểm tổng kết đã được công bố (thesis.publishedScores?.finalScore === true).
 * Không dùng trạng thái/điểm của SV1 để khóa SV2 và ngược lại.
 */
export const isThesisReadOnlyForStudent = (thesis, studentId) => {
  if (!thesis || !studentId) return false;
  const outcome = evaluateThesisStudentOutcome(thesis, studentId);
  const isFinalScorePublished = Boolean(thesis.publishedScores?.finalScore);
  return Boolean(outcome.isFinalized && isFinalScorePublished);
};

export const assertThesisEditableByStudent = (thesis, studentId) => {
  if (isThesisReadOnlyForStudent(thesis, studentId)) {
    throw new AppError(LOCKED_ACTIVITY_MESSAGE, 403, "ACTIVITY_LOCKED");
  }
};

export default {
  LOCKED_ACTIVITY_MESSAGE,
  isInternshipReadOnlyForStudent,
  checkInternshipReadOnlyForStudent,
  assertInternshipEditableByStudent,
  isThesisReadOnlyForStudent,
  assertThesisEditableByStudent,
};
