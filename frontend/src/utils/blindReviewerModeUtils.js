export const BLIND_REVIEWER_MODE_STORAGE_KEY = 'tbm_blind_reviewer_mode_map';

export const readBlindReviewerModeMap = () => {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(BLIND_REVIEWER_MODE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

export const writeBlindReviewerModeMap = (nextMap) => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      BLIND_REVIEWER_MODE_STORAGE_KEY,
      JSON.stringify(nextMap || {})
    );
  } catch {
    // Ignore storage quota / private mode errors
  }
};

export const setBlindReviewerModeForThesis = (thesisId, count) => {
  if (!thesisId) return readBlindReviewerModeMap();
  const normalized = Number(count) === 1 ? 1 : 2;
  const current = readBlindReviewerModeMap();
  const next = { ...current, [String(thesisId)]: normalized };
  writeBlindReviewerModeMap(next);
  return next;
};

export const removeBlindReviewerModesForTheses = (thesisIds = []) => {
  const current = readBlindReviewerModeMap();
  if (!Array.isArray(thesisIds) || thesisIds.length === 0) return current;
  const next = { ...current };
  for (const id of thesisIds) {
    if (id) delete next[String(id)];
  }
  writeBlindReviewerModeMap(next);
  return next;
};

export const hasBlindReviewer1 = (thesis) =>
  Boolean(
    thesis?.reviewer1Id ||
      (Array.isArray(thesis?.reviewers) &&
        thesis.reviewers.some((r) => r?.isPrivateReviewer && r?.lecturerId))
  );

export const hasBlindReviewer2 = (thesis) =>
  Boolean(
    thesis?.reviewer2Id ||
      (Array.isArray(thesis?.reviewers) &&
        thesis.reviewers.some((r) => r?.isCouncilReviewer && r?.lecturerId))
  );

/**
 * Xác định chế độ số lượng giảng viên phản biện kín của đề tài (1 GV hoặc 2 GV).
 * - Nếu đề tài đang có GVPB 2 -> luôn là 2 GV.
 * - Nếu đề tài có trường reviewerCount (1 | 2) từ backend -> ưu tiên dùng giá trị này.
 * - Nếu có lưu trong modeMap phía client -> dùng giá trị đã cấu hình.
 * - Với dữ liệu cũ chưa có reviewerCount: nếu đã có GVPB 1 và không có GVPB 2 -> coi là 1 GV.
 * - Mặc định cho đề tài chưa phân công: 2 GV.
 */
export const getBlindReviewerCountMode = (thesis, modeMap = null) => {
  if (!thesis) return 2;

  const hasPB1 = hasBlindReviewer1(thesis);
  const hasPB2 = hasBlindReviewer2(thesis);

  if (hasPB2) return 2;

  const dbCount = Number(thesis.reviewerCount);
  if (dbCount === 1 || dbCount === 2) {
    return dbCount;
  }

  const id = thesis._id ? String(thesis._id) : '';
  const effectiveMap = modeMap || readBlindReviewerModeMap();
  const cachedCount = id ? Number(effectiveMap?.[id]) : NaN;
  if (cachedCount === 1 || cachedCount === 2) {
    return cachedCount;
  }

  if (hasPB1 && !hasPB2) {
    return 1;
  }

  return 2;
};

/**
 * Kiểm tra đề tài đã hoàn tất phân công giảng viên phản biện kín hay chưa:
 * - Chế độ 1 GV: hoàn tất khi đã phân công GVPB 1.
 * - Chế độ 2 GV: hoàn tất khi đã phân công đủ cả GVPB 1 và GVPB 2.
 */
export const isBlindReviewerAssignmentComplete = (thesis, modeMap = null) => {
  if (!thesis) return false;
  const hasPB1 = hasBlindReviewer1(thesis);
  const hasPB2 = hasBlindReviewer2(thesis);
  const mode = getBlindReviewerCountMode(thesis, modeMap);

  if (mode === 1) {
    return hasPB1;
  }
  return hasPB1 && hasPB2;
};
