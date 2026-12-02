import Thesis from "../models/Thesis.js";
import AcademicTerm from "../models/AcademicTerm.js";
import AppError from "../utils/AppError.js";
import { logActivity } from "./logService.js";

export const AUTO_FAIL_WINDOW_HOURS = 72;
export const AUTO_FAIL_WINDOW_MS = AUTO_FAIL_WINDOW_HOURS * 60 * 60 * 1000;
export const AUTO_FAIL_REASON =
  "Không hoàn thiện đủ ba cột điểm trong thời hạn quy định";

/**
 * Kiểm tra một giá trị điểm KLTN có hợp lệ không.
 * - null / undefined / "" / boolean / NaN / ngoài [0, 10] -> false (thiếu hoặc không hợp lệ).
 * - 0 -> true (điểm hợp lệ, KHÔNG bị coi là thiếu).
 */
export const isValidThesisScoreValue = (val) => {
  if (val === null || val === undefined || val === "") return false;
  if (typeof val === "boolean") return false;
  const num = Number(val);
  if (!Number.isFinite(num)) return false;
  return num >= 0 && num <= 10;
};

/**
 * Đánh giá độc lập 3 cột điểm bắt buộc của 1 sinh viên trong đề tài KLTN:
 * 1. Điểm GVHD (50%)
 * 2. Điểm phản biện kín (30%)
 * 3. Điểm hội đồng (20%)
 * Không fallback sang điểm nhóm hoặc điểm của sinh viên còn lại đối với đề tài 2 sinh viên.
 */
export const evaluateStudentThreeScoreColumns = (thesis, studentIndex = 1) => {
  const s = thesis?.scores || {};
  const isTwoStudentGroup = Boolean(thesis?.studentCount === 2 && thesis?.secondStudentId);
  const idx = Number(studentIndex) === 2 ? 2 : 1;

  // 1. Điểm GVHD (50%)
  let rawSup = idx === 2 ? s.student2SupervisorScore : s.student1SupervisorScore;
  if (!isValidThesisScoreValue(rawSup) && !isTwoStudentGroup && idx === 1) {
    rawSup = s.supervisorScore;
  }
  const hasSupervisor = isValidThesisScoreValue(rawSup);
  const supervisorScore = hasSupervisor ? Number(rawSup) : null;

  // 2. Điểm phản biện kín (30%)
  let rawRev = idx === 2 ? s.student2ReviewerScore : s.student1ReviewerScore;
  if (!isValidThesisScoreValue(rawRev)) {
    const r1 = idx === 2 ? s.student2Reviewer1Score : s.student1Reviewer1Score;
    const r2 = idx === 2 ? s.student2Reviewer2Score : s.student1Reviewer2Score;
    const hasR1 = isValidThesisScoreValue(r1);
    const hasR2 = isValidThesisScoreValue(r2);
    if (hasR1 && hasR2) {
      rawRev = Number(((Number(r1) + Number(r2)) / 2).toFixed(2));
    } else if (hasR1) {
      rawRev = Number(r1);
    } else if (hasR2) {
      rawRev = Number(r2);
    } else if (!isTwoStudentGroup && idx === 1) {
      if (isValidThesisScoreValue(s.reviewerScore)) {
        rawRev = s.reviewerScore;
      } else if (isValidThesisScoreValue(s.reviewer1Score)) {
        rawRev = s.reviewer1Score;
      }
    }
  }
  const hasReviewer = isValidThesisScoreValue(rawRev);
  const reviewerScore = hasReviewer ? Number(rawRev) : null;

  // 3. Điểm hội đồng (20%)
  let rawCouncil = idx === 2 ? s.student2CouncilScore : s.student1CouncilScore;
  if (!isValidThesisScoreValue(rawCouncil) && Array.isArray(s.councilLecturerScores) && s.councilLecturerScores.length > 0) {
    const entryScores = s.councilLecturerScores
      .map((entry) => {
        if (!entry) return null;
        const v = idx === 2 ? entry.student2Score : entry.student1Score;
        if (isValidThesisScoreValue(v)) return Number(v);
        if (!isTwoStudentGroup && idx === 1 && isValidThesisScoreValue(entry.score)) {
          return Number(entry.score);
        }
        return null;
      })
      .filter((v) => v !== null);
    if (entryScores.length > 0) {
      rawCouncil = Number(
        (entryScores.reduce((acc, v) => acc + v, 0) / entryScores.length).toFixed(2),
      );
    }
  }
  if (!isValidThesisScoreValue(rawCouncil) && !isTwoStudentGroup && idx === 1) {
    rawCouncil = s.councilScore;
  }
  const hasCouncil = isValidThesisScoreValue(rawCouncil);
  const councilScore = hasCouncil ? Number(rawCouncil) : null;

  const missingColumns = [];
  if (!hasSupervisor) missingColumns.push("Điểm GVHD (50%)");
  if (!hasReviewer) missingColumns.push("Điểm phản biện kín (30%)");
  if (!hasCouncil) missingColumns.push("Điểm hội đồng (20%)");

  return {
    studentIndex: idx,
    hasSupervisor,
    hasReviewer,
    hasCouncil,
    supervisorScore,
    reviewerScore,
    councilScore,
    presentColumns: {
      supervisorScore,
      reviewerScore,
      councilScore,
    },
    missingColumns,
    isComplete: hasSupervisor && hasReviewer && hasCouncil,
  };
};

/**
 * Xác định hồ sơ KLTN (hoặc sinh viên cụ thể) có thuộc học kỳ cũ đã công bố và bị khóa chỉnh sửa hay không.
 * Dựa hoàn toàn trên trạng thái của academicTermId trong DB (status !== "ACTIVE"), không dựa vào tên học kỳ.
 */
export const checkThesisOldTermPublishedLock = async (thesis, { studentIndex = null } = {}) => {
  if (!thesis || !thesis.academicTermId) {
    return { isLocked: false, isOldTerm: false, isPublished: false, term: null };
  }

  let term = null;
  if (typeof thesis.academicTermId === "object" && thesis.academicTermId.status) {
    term = thesis.academicTermId;
  } else {
    term = await AcademicTerm.findById(thesis.academicTermId)
      .select("_id code name academicYear status")
      .lean();
  }

  const isOldTerm = Boolean(term && term.status !== "ACTIVE");
  if (!isOldTerm) {
    return { isLocked: false, isOldTerm: false, isPublished: false, term };
  }

  const isTwoStudentGroup = Boolean(thesis.studentCount === 2 && thesis.secondStudentId);
  const s1Status = thesis.studentScoreStatus?.student1?.status || "UNGRADED";
  const s2Status = thesis.studentScoreStatus?.student2?.status || "UNGRADED";
  const s1Pub = s1Status === "PUBLISHED";
  const s2Pub = s2Status === "PUBLISHED";
  const thesisLevelPub = Boolean(thesis.publishedScores?.finalScore || thesis.scorePublishedAt);

  let isPublished = false;
  if (Number(studentIndex) === 1) {
    isPublished = s1Pub || (thesisLevelPub && (!isTwoStudentGroup || (!s2Pub && s1Status === "UNGRADED")));
  } else if (Number(studentIndex) === 2) {
    isPublished = s2Pub || (thesisLevelPub && !s1Pub && s2Status === "UNGRADED");
  } else {
    isPublished = s1Pub || s2Pub || thesisLevelPub;
  }

  return {
    isLocked: isOldTerm && isPublished,
    isOldTerm,
    isPublished,
    term,
  };
};

/**
 * Ném HTTP 403 OLD_TERM_PUBLISHED_LOCKED nếu hồ sơ KLTN thuộc học kỳ cũ và đã công bố kết quả.
 */
export const assertThesisNotLockedByOldTerm = async (
  thesis,
  { studentIndex = null, actionName = "chỉnh sửa điểm khóa luận" } = {},
) => {
  const lockInfo = await checkThesisOldTermPublishedLock(thesis, { studentIndex });
  if (lockInfo.isLocked) {
    throw new AppError(
      `Hồ sơ KLTN thuộc học kỳ cũ (${lockInfo.term?.code || lockInfo.term?.name || "không còn ACTIVE"}) đã công bố kết quả. Không thể ${actionName}.`,
      403,
      "OLD_TERM_PUBLISHED_LOCKED",
    );
  }
  return lockInfo;
};

/**
 * Xử lý tự động FAIL cho các sinh viên KLTN đã công bố quá 72 giờ nhưng còn thiếu ít nhất 1 trong 3 cột điểm bắt buộc.
 * - An toàn concurrency bằng cập nhật điều kiện atomic (autoFailProcessed !== true).
 * - Không tạo điểm 0 để lấp cột thiếu, không thay đổi các cột điểm đã nhập.
 * - Xử lý độc lập cho SV1 và SV2.
 */
let isJobRunning = false;

export const processOverdueIncompleteTheses = async ({ now = new Date() } = {}) => {
  if (isJobRunning) {
    return { skippedDueToLock: true, checkedCount: 0, autoFailedCount: 0, completedCount: 0, processed: [] };
  }
  isJobRunning = true;
  const runTime = now instanceof Date ? now : new Date(now);

  try {
    const candidates = await Thesis.find({
      status: { $ne: "REJECTED" },
      $or: [
        {
          "studentScoreStatus.student1.completionDeadlineAt": { $lte: runTime },
          "studentScoreStatus.student1.autoFailProcessed": { $ne: true },
        },
        {
          "studentScoreStatus.student2.completionDeadlineAt": { $lte: runTime },
          "studentScoreStatus.student2.autoFailProcessed": { $ne: true },
        },
        {
          scoreCompletionDeadlineAt: { $lte: runTime },
          $or: [
            { "studentScoreStatus.student1.autoFailProcessed": { $ne: true } },
            { "studentScoreStatus.student2.autoFailProcessed": { $ne: true } },
          ],
        },
      ],
    }).lean();

    let autoFailedCount = 0;
    let completedCount = 0;
    const processed = [];

    for (const thesis of candidates) {
      const isTwoStudentGroup = Boolean(thesis.studentCount === 2 && thesis.secondStudentId);
      const studentIndices = isTwoStudentGroup ? [1, 2] : [1];

      for (const idx of studentIndices) {
        const key = idx === 2 ? "student2" : "student1";
        const stuStatus = thesis.studentScoreStatus?.[key] || {};

        if (stuStatus.autoFailProcessed === true) continue;

        const publishedAt = stuStatus.publishedAt || thesis.scorePublishedAt || null;
        const deadlineAt =
          stuStatus.completionDeadlineAt ||
          thesis.scoreCompletionDeadlineAt ||
          (publishedAt ? new Date(new Date(publishedAt).getTime() + AUTO_FAIL_WINDOW_MS) : null);

        // Chưa công bố hoặc chưa hết 72 giờ -> KHÔNG xử lý
        if (!publishedAt || !deadlineAt || runTime.getTime() < new Date(deadlineAt).getTime()) {
          continue;
        }

        const evalResult = evaluateStudentThreeScoreColumns(thesis, idx);
        const studentId = idx === 2 ? thesis.secondStudentId : thesis.studentId;

        if (evalResult.isComplete) {
          // Đủ cả 3 cột điểm hợp lệ (bao gồm điểm 0) -> đánh dấu đã kiểm tra, KHÔNG FAIL
          await Thesis.updateOne(
            { _id: thesis._id, [`studentScoreStatus.${key}.autoFailProcessed`]: { $ne: true } },
            {
              $set: {
                [`studentScoreStatus.${key}.autoFailProcessed`]: true,
                [`studentScoreStatus.${key}.missingScoreColumns`]: [],
                [`studentScoreStatus.${key}.presentScoreColumns`]: evalResult.presentColumns,
              },
            },
          );
          completedCount++;
          continue;
        }

        // Thiếu ít nhất 1 cột điểm sau 72h -> Atomic conditional update để chống xử lý trùng lặp
        const failFlagField = idx === 2 ? "scores.isStudent2Failed" : "scores.isStudent1Failed";
        const failReasonField = idx === 2 ? "scores.student2FailReason" : "scores.student1FailReason";
        const failStageField = idx === 2 ? "scores.student2FailedStage" : "scores.student1FailedStage";
        const failAtField = idx === 2 ? "scores.student2FailedAt" : "scores.student1FailedAt";
        const prevFinalScore =
          idx === 2 ? (thesis.scores?.student2FinalScore ?? null) : (thesis.scores?.student1FinalScore ?? null);

        const historyEntry = {
          studentId: studentId || null,
          studentIndex: idx,
          action: "AUTO_FAIL_MISSING_SCORES",
          performedBy: null,
          performedRole: "SYSTEM/AUTOMATION",
          performedAt: runTime,
          previousScore: prevFinalScore,
          newScore: null,
          previousStatus: stuStatus.result || stuStatus.status || "PUBLISHED",
          newStatus: "FAIL",
          reason: AUTO_FAIL_REASON,
          details: {
            thesisId: String(thesis._id),
            academicTermId: thesis.academicTermId ? String(thesis.academicTermId) : null,
            presentScores: evalResult.presentColumns,
            missingColumns: evalResult.missingColumns,
            publishedAt,
            deadlineAt,
            autoFailedAt: runTime,
          },
        };

        const updated = await Thesis.findOneAndUpdate(
          {
            _id: thesis._id,
            [`studentScoreStatus.${key}.autoFailProcessed`]: { $ne: true },
          },
          {
            $set: {
              [failFlagField]: true,
              [failReasonField]: AUTO_FAIL_REASON,
              [failStageField]: "AUTO_72H_MISSING_SCORES",
              [failAtField]: runTime,
              [`studentScoreStatus.${key}.result`]: "FAIL",
              [`studentScoreStatus.${key}.publishedAt`]: publishedAt,
              [`studentScoreStatus.${key}.completionDeadlineAt`]: deadlineAt,
              [`studentScoreStatus.${key}.autoFailedAt`]: runTime,
              [`studentScoreStatus.${key}.autoFailReason`]: AUTO_FAIL_REASON,
              [`studentScoreStatus.${key}.autoFailProcessed`]: true,
              [`studentScoreStatus.${key}.missingScoreColumns`]: evalResult.missingColumns,
              [`studentScoreStatus.${key}.presentScoreColumns`]: evalResult.presentColumns,
            },
            $push: {
              scoreHistory: historyEntry,
            },
          },
          { new: true },
        );

        if (updated) {
          autoFailedCount++;
          processed.push({
            thesisId: String(thesis._id),
            studentId: studentId ? String(studentId) : null,
            studentIndex: idx,
            academicTermId: thesis.academicTermId ? String(thesis.academicTermId) : null,
            presentScores: evalResult.presentColumns,
            missingColumns: evalResult.missingColumns,
            publishedAt,
            deadlineAt,
            autoFailedAt: runTime,
            reason: AUTO_FAIL_REASON,
          });

          await logActivity(null, {
            role: "SYSTEM",
            action: "Tự động FAIL KLTN do thiếu điểm sau 72 giờ",
            module: "THESIS",
            description: `Hệ thống tự động xác định FAIL cho SV${idx} (đề tài ${thesis._id}) do quá hạn 72 giờ kể từ thời điểm công bố nhưng thiếu: ${evalResult.missingColumns.join(", ")}`,
            targetId: thesis._id,
            targetModel: "Thesis",
            status: "SUCCESS",
            metadata: {
              thesisId: String(thesis._id),
              academicTermId: thesis.academicTermId ? String(thesis.academicTermId) : null,
              studentId: studentId ? String(studentId) : null,
              studentIndex: idx,
              operationType: "AUTO_FAIL_MISSING_SCORES",
              performedRole: "SYSTEM/AUTOMATION",
              presentScores: evalResult.presentColumns,
              missingColumns: evalResult.missingColumns,
              publishedAt,
              deadlineAt,
              autoFailedAt: runTime,
              reason: AUTO_FAIL_REASON,
            },
          });
        }
      }
    }

    return {
      skippedDueToLock: false,
      checkedCount: candidates.length,
      autoFailedCount,
      completedCount,
      processed,
    };
  } finally {
    isJobRunning = false;
  }
};

let schedulerInterval = null;

export const startThesisAutoFailScheduler = (intervalMs = 5 * 60 * 1000) => {
  // Chạy ngay một lần khi khởi động để xử lý các hồ sơ quá hạn trong lúc hệ thống tắt
  processOverdueIncompleteTheses().catch((err) => {
    console.warn("[ThesisAutoFailScheduler] Startup run error:", err.message);
  });

  if (schedulerInterval) clearInterval(schedulerInterval);
  schedulerInterval = setInterval(() => {
    processOverdueIncompleteTheses().catch((err) => {
      console.warn("[ThesisAutoFailScheduler] Periodic run error:", err.message);
    });
  }, intervalMs);

  // Không giữ process sống nếu server đang shutdown
  if (typeof schedulerInterval.unref === "function") {
    schedulerInterval.unref();
  }
  return schedulerInterval;
};

export const stopThesisAutoFailScheduler = () => {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
};

export default {
  AUTO_FAIL_WINDOW_HOURS,
  AUTO_FAIL_WINDOW_MS,
  AUTO_FAIL_REASON,
  isValidThesisScoreValue,
  evaluateStudentThreeScoreColumns,
  checkThesisOldTermPublishedLock,
  assertThesisNotLockedByOldTerm,
  processOverdueIncompleteTheses,
  startThesisAutoFailScheduler,
  stopThesisAutoFailScheduler,
};
