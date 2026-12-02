/**
 * Helpers sanitize điểm chưa công bố cho role STUDENT ở Backend (BUG-014).
 * Không ảnh hưởng logic kiểm tra điều kiện đăng ký lại (eligibilityService).
 */

const toPlain = (doc) => {
  if (!doc) return null;
  return typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
};

export const isInternshipScorePublished = (evaluation, internship = null) => {
  if (!evaluation) return false;
  if (evaluation.scorePublishStatus === "HIDDEN") return false;
  if (internship?.scorePublishStatus === "HIDDEN") return false;
  return Boolean(evaluation.isScorePublished || internship?.isScorePublished);
};

export const sanitizeInternshipEvaluationForStudent = (evaluation, internship = null) => {
  if (!evaluation) return null;
  const obj = toPlain(evaluation);
  if (isInternshipScorePublished(obj, internship)) {
    return obj;
  }
  return {
    ...obj,
    score: null,
    comment: null,
    feedback: null,
    criteriaScores: Array.isArray(obj.criteriaScores) ? [] : obj.criteriaScores,
  };
};

export const sanitizeThesisForStudent = (thesis) => {
  if (!thesis) return null;
  const obj = toPlain(thesis);
  const pub = obj.publishedScores || {};

  const isSupPub = Boolean(pub.supervisorScore);
  const isRev1Pub = Boolean(pub.reviewer1Score || pub.reviewerScore);
  const isRev2Pub = Boolean(pub.reviewer2Score || pub.reviewerScore);
  const isRevPub = Boolean(pub.reviewerScore);
  const isCounPub = Boolean(pub.councilScore);
  const isFinalPub = Boolean(pub.finalScore);

  if (obj.scores) {
    const s = { ...obj.scores };
    if (!isSupPub) {
      s.supervisorScore = null;
      s.student1SupervisorScore = null;
      s.student2SupervisorScore = null;
    }
    if (!isRev1Pub) {
      s.reviewer1Score = null;
      s.student1Reviewer1Score = null;
      s.student2Reviewer1Score = null;
    }
    if (!isRev2Pub) {
      s.reviewer2Score = null;
      s.student1Reviewer2Score = null;
      s.student2Reviewer2Score = null;
    }
    if (!isRevPub) {
      s.reviewerScore = null;
      s.student1ReviewerScore = null;
      s.student2ReviewerScore = null;
    }
    if (!isCounPub) {
      s.councilScore = null;
      s.student1CouncilScore = null;
      s.student2CouncilScore = null;
      s.councilLecturerScores = [];
    }
    if (!isFinalPub) {
      s.finalScore = null;
      s.student1FinalScore = null;
      s.student2FinalScore = null;
    }
    obj.scores = s;
  }

  if (!isSupPub) {
    obj.supervisorComment = null;
    if (Array.isArray(obj.criteriaEvaluations)) {
      obj.criteriaEvaluations = [];
    }
  }
  if (!isRev1Pub) {
    obj.reviewer1Comment = null;
  }
  if (!isRev2Pub) {
    obj.reviewer2Comment = null;
  }

  return obj;
};

export const sanitizeEligibilityForStudent = (eligibility) => {
  if (!eligibility || typeof eligibility !== "object") return eligibility;
  // Luôn ẩn finalScore khỏi payload eligibility của STUDENT để tránh rò rỉ điểm chưa công bố/ẩn.
  // Trạng thái canRegister / status / reason vẫn phản ánh chính xác kết quả đã chốt.
  return {
    ...eligibility,
    finalScore: null,
  };
};

export default {
  isInternshipScorePublished,
  sanitizeInternshipEvaluationForStudent,
  sanitizeThesisForStudent,
  sanitizeEligibilityForStudent,
};
