import mongoose from "mongoose";
import Council from "../models/Council.js";
import Thesis from "../models/Thesis.js";
import Lecturer from "../models/Lecturer.js";
import Notification from "../models/Notification.js";
import AppError from "../utils/AppError.js";
import { escapeRegex } from "../utils/regexUtils.js";
import notificationService from "./notificationService.js";
import {
  resolveTargetTerm,
  resolveStudentActiveTerm,
  termFilter,
  assertTermIsWritable,
  assertDocTermWritable,
  sameTerm,
} from "../utils/termGuard.js";

/**
 * Kiểm tra xem thời gian bảo vệ của hội đồng đã kết thúc chưa
 */
const isCouncilReportTimeExpired = (council) => {
  if (!council) return false;
  try {
    const now = new Date();

    // 1. Trường hợp có ngày báo cáo riêng (reportDate)
    if (council.reportDate) {
      const dateObj = new Date(council.reportDate);
      if (!isNaN(dateObj.getTime())) {
        let endHour = 23;
        let endMinute = 59;
        if (council.reportEndTime && typeof council.reportEndTime === "string") {
          const [h, m] = council.reportEndTime.split(":").map(Number);
          if (!isNaN(h)) endHour = h;
          if (!isNaN(m)) endMinute = m;
        }
        dateObj.setHours(endHour, endMinute, 59, 999);
        return now > dateObj;
      }
    }

    // 2. Phân tích từ chuỗi reportTime (ví dụ: "08:00 - 11:30, 07/10/2026")
    if (council.reportTime && typeof council.reportTime === "string") {
      const dateMatchVN = council.reportTime.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      const dateMatchISO = council.reportTime.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
      const timeRangeMatch = council.reportTime.match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);

      let year, month, day;
      if (dateMatchVN) {
        day = parseInt(dateMatchVN[1], 10);
        month = parseInt(dateMatchVN[2], 10) - 1;
        year = parseInt(dateMatchVN[3], 10);
      } else if (dateMatchISO) {
        year = parseInt(dateMatchISO[1], 10);
        month = parseInt(dateMatchISO[2], 10) - 1;
        day = parseInt(dateMatchISO[3], 10);
      }

      if (year !== undefined && month !== undefined && day !== undefined) {
        let endHour = 23;
        let endMinute = 59;
        if (timeRangeMatch && timeRangeMatch[2]) {
          const [h, m] = timeRangeMatch[2].split(":").map(Number);
          if (!isNaN(h)) endHour = h;
          if (!isNaN(m)) endMinute = m;
        }
        const endDateTime = new Date(year, month, day, endHour, endMinute, 59, 999);
        return now > endDateTime;
      }
    }
  } catch (err) {
    console.warn("Error checking council expiry on server:", err);
  }
  return false;
};

const isCouncilLockedByStatus = (council) =>
  council && (council.status === "COMPLETED" || council.status === "ARCHIVED");

/**
 * Kiểm tra xem thời gian bắt đầu báo cáo của hội đồng đã đến chưa (giờ VN +07:00)
 */
const isCouncilReportTimeStarted = (council) => {
  if (!council) return false;
  try {
    const now = new Date();
    if (council.reportDate) {
      const dateStr =
        typeof council.reportDate === "string"
          ? council.reportDate.split("T")[0]
          : new Intl.DateTimeFormat("en-CA", {
              timeZone: "Asia/Ho_Chi_Minh",
              year: "numeric",
              month: "2-digit",
              day: "2-digit",
            }).format(new Date(council.reportDate));
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        const startTimeStr =
          council.reportStartTime && /^\d{1,2}:\d{2}$/.test(council.reportStartTime.trim())
            ? council.reportStartTime.trim().padStart(5, "0")
            : "00:00";
        const startDt = new Date(`${dateStr}T${startTimeStr}:00+07:00`);
        if (!isNaN(startDt.getTime())) {
          return now.getTime() >= startDt.getTime();
        }
      }
    }
  } catch (err) {
    console.warn("Error checking council start time:", err);
  }
  return false;
};

const isValidNumScore = (val) =>
  val !== null && val !== undefined && val !== "" && !isNaN(Number(val));

/**
 * Đánh giá tiến độ chấm điểm và điều kiện kết thúc / xóa của phòng hội đồng
 */
const evaluateCouncilProgress = (council, theses = []) => {
  const lecturers = Array.isArray(council?.lecturers) ? council.lecturers : [];
  const lecturerIds = lecturers
    .map((l) => String(l.lecturerId?._id || l.lecturerId?.id || l.lecturerId || ""))
    .filter(Boolean);

  const assignedThesesCount = theses.length;
  const lecturersCount = lecturerIds.length;

  let gradedThesesCount = 0;
  let partiallyGradedThesesCount = 0;
  let ungradedThesesCount = 0;
  let totalExpectedMemberGrades = 0;
  let completedMemberGrades = 0;
  let hasAnyScore = false;
  let hasPublishedScores = false;
  const incompleteTheses = [];

  for (const thesis of theses) {
    const sc = thesis.scores || {};
    const councilLecturerScores = Array.isArray(sc.councilLecturerScores)
      ? sc.councilLecturerScores
      : [];

    if (
      isValidNumScore(sc.councilScore) ||
      isValidNumScore(sc.student1CouncilScore) ||
      isValidNumScore(sc.student2CouncilScore) ||
      councilLecturerScores.some(
        (e) =>
          e &&
          (isValidNumScore(e.score) ||
            isValidNumScore(e.student1Score) ||
            isValidNumScore(e.student2Score))
      )
    ) {
      hasAnyScore = true;
    }

    if (
      thesis.publishedScores?.councilScore ||
      thesis.publishedScores?.finalScore ||
      thesis.scorePublishedAt
    ) {
      hasPublishedScores = true;
    }

    const isTwo = thesis.studentCount === 2 && Boolean(thesis.secondStudentId);
    const needSv1 = !sc.isStudent1Failed;
    const needSv2 = isTwo && !sc.isStudent2Failed;

    let memberGradedForThesis = 0;
    const missingMembers = [];

    for (const lec of lecturers) {
      const lecId = String(lec.lecturerId?._id || lec.lecturerId?.id || lec.lecturerId || "");
      if (!lecId) continue;
      totalExpectedMemberGrades += 1;

      const entry = councilLecturerScores.find(
        (e) => e && String(e.lecturerId?._id || e.lecturerId || "") === lecId
      );

      let entryComplete = false;
      if (entry) {
        const hasS1 = isValidNumScore(entry.student1Score) || isValidNumScore(entry.score);
        const hasS2 = isValidNumScore(entry.student2Score);
        if (isTwo) {
          entryComplete = (!needSv1 || hasS1) && (!needSv2 || hasS2);
        } else {
          entryComplete = !needSv1 || hasS1;
        }
      }

      if (entryComplete) {
        memberGradedForThesis += 1;
        completedMemberGrades += 1;
      } else {
        missingMembers.push(
          lec.lecturerId?.userId?.fullName || lec.fullName || "Giảng viên hội đồng"
        );
      }
    }

    if (lecturersCount > 0 && memberGradedForThesis >= lecturersCount) {
      gradedThesesCount += 1;
    } else if (memberGradedForThesis > 0) {
      partiallyGradedThesesCount += 1;
      incompleteTheses.push({
        thesisId: thesis._id,
        thesisTitle: thesis.thesisTitle,
        gradedMembers: memberGradedForThesis,
        totalMembers: lecturersCount,
        missingMembers,
      });
    } else {
      ungradedThesesCount += 1;
      incompleteTheses.push({
        thesisId: thesis._id,
        thesisTitle: thesis.thesisTitle,
        gradedMembers: 0,
        totalMembers: lecturersCount,
        missingMembers,
      });
    }
  }

  const allEvaluationsCompleted =
    assignedThesesCount > 0 &&
    lecturersCount > 0 &&
    ungradedThesesCount === 0 &&
    partiallyGradedThesesCount === 0;

  const storedStatus = council?.status || "UPCOMING";
  let effectiveStatus = storedStatus;
  if (storedStatus !== "COMPLETED" && storedStatus !== "ARCHIVED") {
    if (hasAnyScore || isCouncilReportTimeStarted(council)) {
      effectiveStatus = "IN_PROGRESS";
    } else {
      effectiveStatus = "UPCOMING";
    }
  }

  const hasSnapshot = Boolean(council?.completionSnapshot?.capturedAt);
  const canDelete =
    assignedThesesCount === 0 &&
    !hasAnyScore &&
    !hasPublishedScores &&
    !hasSnapshot &&
    storedStatus !== "COMPLETED" &&
    storedStatus !== "ARCHIVED";

  return {
    assignedThesesCount,
    lecturersCount,
    gradedThesesCount,
    partiallyGradedThesesCount,
    ungradedThesesCount,
    totalExpectedMemberGrades,
    completedMemberGrades,
    hasAnyScore,
    hasPublishedScores,
    allEvaluationsCompleted,
    canCompleteNormally: allEvaluationsCompleted,
    canDelete,
    effectiveStatus,
    incompleteTheses,
  };
};

// ====================
// 1. Get Councils List
// ====================
const getCouncils = async ({ academicTermId, search, status, type, userRole = null } = {}) => {
  const normalizedTermId = academicTermId === "default" ? "" : academicTermId;
  const scope = await resolveTargetTerm(normalizedTermId, { userRole });
  const query = { ...termFilter(scope) };

  if (type && ["ORAL", "POSTER"].includes(String(type).toUpperCase())) {
    query.type = String(type).toUpperCase();
  }

  if (typeof search === "string" && search.trim()) {
    const regex = new RegExp(escapeRegex(search.trim()), "i");
    query.$or = [{ name: regex }, { room: regex }, { description: regex }];
  }

  const councils = await Council.find(query)
    .sort({ createdAt: 1 })
    .populate({
      path: "lecturers.lecturerId",
      populate: {
        path: "userId",
        select: "fullName email phone avatar",
      },
    })
    .populate("academicTermId", "termName academicYear isCurrent")
    .lean();

  const councilIds = councils.map((c) => c._id);
  const thesesByCouncil = new Map();

  if (councilIds.length > 0) {
    const relatedTheses = await Thesis.find({ councilId: { $in: councilIds } })
      .select(
        "_id thesisTitle councilId studentCount secondStudentId scores publishedScores scorePublishedAt"
      )
      .lean();

    for (const t of relatedTheses) {
      const key = String(t.councilId);
      if (!thesesByCouncil.has(key)) thesesByCouncil.set(key, []);
      thesesByCouncil.get(key).push(t);
    }
  }

  const enriched = councils.map((c) => {
    const assigned = thesesByCouncil.get(String(c._id)) || [];
    const evaluationSummary = evaluateCouncilProgress(c, assigned);
    return {
      ...c,
      status: c.status || "UPCOMING",
      effectiveStatus: evaluationSummary.effectiveStatus,
      evaluationSummary,
    };
  });

  if (status && status !== "ALL") {
    const upper = String(status).toUpperCase();
    if (upper === "ACTIVE") {
      return enriched.filter(
        (c) => c.effectiveStatus === "UPCOMING" || c.effectiveStatus === "IN_PROGRESS"
      );
    }
    return enriched.filter((c) => c.effectiveStatus === upper);
  }

  return enriched;
};

// ====================
// 2. Get Council by ID
// ====================
const getCouncilById = async (id, requestingUser = null) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError("ID phòng hội đồng không hợp lệ", 400);
  }

  const council = await Council.findById(id)
    .populate({
      path: "lecturers.lecturerId",
      populate: {
        path: "userId",
        select: "fullName email phone avatar",
      },
    })
    .populate("academicTermId")
    .lean();

  if (!council) {
    throw new AppError("Không tìm thấy phòng hội đồng", 404);
  }

  if (requestingUser?.role === "STUDENT") {
    await resolveStudentActiveTerm(council.academicTermId, { required: true });
  }

  const relatedTheses = await Thesis.find({ councilId: council._id })
    .select(
      "_id thesisTitle councilId studentCount secondStudentId scores publishedScores scorePublishedAt"
    )
    .lean();
  const evaluationSummary = evaluateCouncilProgress(council, relatedTheses);

  return {
    ...council,
    status: council.status || "UPCOMING",
    effectiveStatus: evaluationSummary.effectiveStatus,
    evaluationSummary,
  };
};

// ====================
// 2b. Get Full Council Detail with Theses, Member Scores & History
// ====================
const getCouncilDetailWithTheses = async (id, requestingUser = null) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError("ID phòng hội đồng không hợp lệ", 400);
  }

  const council = await Council.findById(id)
    .populate({
      path: "lecturers.lecturerId",
      populate: {
        path: "userId",
        select: "fullName email phone avatar",
      },
    })
    .populate("academicTermId")
    .populate("completedBy", "fullName email")
    .populate("archivedBy", "fullName email")
    .populate("restoredBy", "fullName email")
    .populate("statusHistory.performedBy", "fullName email")
    .lean();

  if (!council) {
    throw new AppError("Không tìm thấy phòng hội đồng", 404);
  }

  if (requestingUser?.role === "STUDENT") {
    await resolveStudentActiveTerm(council.academicTermId, { required: true });
  }

  const theses = await Thesis.find({ councilId: council._id })
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email" },
    })
    .populate({
      path: "supervisorId",
      populate: { path: "userId", select: "fullName email" },
    })
    .sort({ createdAt: 1 })
    .lean();

  const evaluationSummary = evaluateCouncilProgress(council, theses);

  return {
    ...council,
    status: council.status || "UPCOMING",
    effectiveStatus: evaluationSummary.effectiveStatus,
    evaluationSummary,
    theses,
  };
};

// ====================
// 3. Create Council
// ====================
const createCouncil = async (data, userId) => {
  const {
    name,
    room,
    type,
    academicTermId,
    reportDate,
    reportStartTime,
    reportEndTime,
    reportTime,
    description,
    lecturers = [],
  } = data;

  if (!name || !name.trim()) {
    throw new AppError("Tên phòng hội đồng là bắt buộc", 400);
  }

  const formattedLecturers = (lecturers || [])
    .map((l) => ({
      lecturerId: l.lecturerId || l._id || l.id,
      role: l.role || "",
      score: l.score ?? null,
    }))
    .filter((l) => Boolean(l.lecturerId) && mongoose.Types.ObjectId.isValid(l.lecturerId));

  const normalizedTermId = academicTermId === "default" ? "" : academicTermId;
  const scope = await resolveTargetTerm(normalizedTermId, {
    allowAll: false,
    allowDefaultActive: true,
    required: true,
  });
  await assertTermIsWritable(scope.termId, "tạo phòng hội đồng");
  const validTermId = scope.termId;

  let parsedReportDate = null;
  if (reportDate) {
    const d = new Date(reportDate);
    if (!isNaN(d.getTime())) {
      parsedReportDate = d;
    }
  }

  const council = await Council.create({
    name: name.trim(),
    room: (room || "").trim(),
    type: type || "ORAL",
    academicTermId: validTermId,
    reportDate: parsedReportDate,
    reportStartTime: reportStartTime || "",
    reportEndTime: reportEndTime || "",
    reportTime: reportTime || "",
    description: (description || "").trim(),
    lecturers: formattedLecturers,
    status: "UPCOMING",
    statusHistory: [
      {
        action: "CREATED",
        fromStatus: null,
        toStatus: "UPCOMING",
        performedBy: userId && mongoose.Types.ObjectId.isValid(userId) ? userId : null,
        performedAt: new Date(),
        note: "Khởi tạo phòng hội đồng",
      },
    ],
    createdBy: userId && mongoose.Types.ObjectId.isValid(userId) ? userId : null,
  });

  // Gửi thông báo cho các giảng viên mới được phân công vào hội đồng
  if (formattedLecturers.length > 0) {
    for (const l of formattedLecturers) {
      try {
        const lec = await Lecturer.findById(l.lecturerId).populate("userId");
        if (lec?.userId?._id) {
          await notificationService.createNotification({
            recipientId: lec.userId._id,
            senderId: userId || null,
            type: "THESIS",
            title: "Phân công Hội đồng đánh giá Khóa luận",
            message: `Bạn đã được phân công vào ${council.name}${council.room ? ` (Phòng ${council.room})` : ""}.`,
            referenceId: council._id,
            referenceModel: "Thesis",
            link: "/lecturer/theses?tab=council",
            priority: "HIGH",
          });
        }
      } catch (err) {
        console.warn("Error notifying council lecturer:", err.message);
      }
    }
  }

  return getCouncilById(council._id);
};

// ====================
// 4. Update Council & Lecturers
// ====================
const updateCouncil = async (id, data, userId) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError("ID phòng hội đồng không hợp lệ", 400);
  }

  const council = await Council.findById(id);
  if (!council) {
    throw new AppError("Không tìm thấy phòng hội đồng", 404);
  }

  await assertDocTermWritable(council, "cập nhật phòng hội đồng");

  if (isCouncilLockedByStatus(council)) {
    throw new AppError("Phòng hội đồng đã kết thúc hoặc đã lưu trữ, không thể chỉnh sửa hoặc thay đổi phân công", 400);
  }

  if (isCouncilReportTimeExpired(council)) {
    throw new AppError("Phòng hội đồng đã kết thúc thời gian báo cáo, không thể chỉnh sửa hoặc thay đổi phân công", 400);
  }

  const oldLecturerIds = (council.lecturers || []).map((l) => String(l.lecturerId));

  if (data.name !== undefined) council.name = data.name.trim();
  if (data.room !== undefined) council.room = (data.room || "").trim();
  if (data.type !== undefined) council.type = data.type;
  if (data.academicTermId !== undefined && data.academicTermId !== "default" && data.academicTermId !== "ALL") {
    if (data.academicTermId && !sameTerm(data.academicTermId, council.academicTermId)) {
      const targetScope = await resolveTargetTerm(data.academicTermId, {
        allowAll: false,
        allowDefaultActive: false,
        required: true,
      });
      await assertTermIsWritable(targetScope.termId, "chuyển học kỳ phòng hội đồng");
      council.academicTermId = targetScope.termId;
    }
  }
  if (data.reportDate !== undefined) {
    if (data.reportDate) {
      const d = new Date(data.reportDate);
      council.reportDate = !isNaN(d.getTime()) ? d : null;
    } else {
      council.reportDate = null;
    }
  }
  if (data.reportStartTime !== undefined) council.reportStartTime = data.reportStartTime || "";
  if (data.reportEndTime !== undefined) council.reportEndTime = data.reportEndTime || "";
  if (data.reportTime !== undefined) council.reportTime = data.reportTime || "";
  if (data.description !== undefined) council.description = (data.description || "").trim();

  if (Array.isArray(data.lecturers)) {
    const formattedLecturers = data.lecturers
      .map((l) => ({
        lecturerId: l.lecturerId || l._id || l.id,
        role: l.role || "",
        score: l.score ?? null,
      }))
      .filter((l) => Boolean(l.lecturerId) && mongoose.Types.ObjectId.isValid(l.lecturerId));

    council.lecturers = formattedLecturers;

    const currentLecturerIds = formattedLecturers.map((l) => String(l.lecturerId));

    // 1. Detect removed lecturers to delete old assignment notifications (chỉ theo referenceId của chính hội đồng này)
    const removedLecturerIds = oldLecturerIds.filter((lId) => !currentLecturerIds.includes(lId));
    for (const lId of removedLecturerIds) {
      try {
        const lec = await Lecturer.findById(lId).populate("userId");
        if (lec?.userId?._id) {
          await Notification.deleteMany({
            recipientId: lec.userId._id,
            referenceId: council._id,
          });
        }
      } catch (err) {
        console.warn("Error removing old council notification:", err.message);
      }
    }

    // 2. Detect newly added lecturers to notify them
    const newLecturerIds = currentLecturerIds.filter((lId) => !oldLecturerIds.includes(lId));
    for (const lId of newLecturerIds) {
      try {
        const lec = await Lecturer.findById(lId).populate("userId");
        if (lec?.userId?._id) {
          await notificationService.createNotification({
            recipientId: lec.userId._id,
            senderId: userId || null,
            type: "THESIS",
            title: "Phân công Hội đồng đánh giá Khóa luận",
            message: `Bạn đã được phân công vào ${council.name}${council.room ? ` (Phòng ${council.room})` : ""}.`,
            referenceId: council._id,
            referenceModel: "Thesis",
            link: "/lecturer/theses?tab=council",
            priority: "HIGH",
          });
        }
      } catch (err) {
        console.warn("Error notifying updated council lecturer:", err.message);
      }
    }
  }

  await council.save();
  return getCouncilById(council._id);
};

// ====================
// 5. Delete Council (Chỉ cho phép xóa cứng khi chưa có đề tài, chưa có điểm & chưa có dữ liệu lịch sử)
// ====================
const deleteCouncil = async (id) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError("ID phòng hội đồng không hợp lệ", 400);
  }

  const council = await Council.findById(id);
  if (!council) {
    throw new AppError("Không tìm thấy phòng hội đồng", 404);
  }

  await assertDocTermWritable(council, "xóa phòng hội đồng");

  if (isCouncilLockedByStatus(council) || council.completionSnapshot?.capturedAt) {
    throw new AppError(
      "Phòng hội đồng đã kết thúc hoặc có dữ liệu lịch sử cần bảo toàn, không thể xóa cứng. Vui lòng sử dụng chức năng Lưu trữ phòng.",
      400
    );
  }

  const assignedTheses = await Thesis.find({ councilId: council._id })
    .select("_id scores publishedScores scorePublishedAt")
    .lean();

  if (assignedTheses.length > 0) {
    throw new AppError(
      `Phòng hội đồng hiện đang có ${assignedTheses.length} đề tài được phân công, không thể xóa cứng. Vui lòng kết thúc và lưu trữ phòng để bảo toàn dữ liệu.`,
      400
    );
  }

  if (isCouncilReportTimeExpired(council)) {
    throw new AppError("Phòng hội đồng đã kết thúc thời gian báo cáo, không thể xóa cứng", 400);
  }

  // CHỈ xóa thông báo có referenceId thuộc chính hội đồng này
  await Notification.deleteMany({
    referenceId: council._id,
  });

  await Council.findByIdAndDelete(id);

  return { message: "Xóa phòng hội đồng thành công" };
};

// ====================
// 5b. Complete Council (Kết thúc phòng & tạo bản chụp bảo toàn dữ liệu lịch sử)
// ====================
const completeCouncil = async (id, { forceComplete = false, note = "" } = {}, userId = null) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError("ID phòng hội đồng không hợp lệ", 400);
  }

  const council = await Council.findById(id).populate({
    path: "lecturers.lecturerId",
    populate: { path: "userId", select: "fullName email" },
  });

  if (!council) {
    throw new AppError("Không tìm thấy phòng hội đồng", 404);
  }

  await assertDocTermWritable(council, "kết thúc phòng hội đồng");

  if (council.status === "COMPLETED") {
    throw new AppError("Phòng hội đồng này đã ở trạng thái Đã kết thúc", 400);
  }
  if (council.status === "ARCHIVED") {
    throw new AppError("Phòng hội đồng này đã được lưu trữ", 400);
  }

  const theses = await Thesis.find({ councilId: council._id })
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email" },
    })
    .populate({
      path: "supervisorId",
      populate: { path: "userId", select: "fullName email" },
    })
    .lean();

  const summary = evaluateCouncilProgress(council, theses);

  if (!summary.allEvaluationsCompleted) {
    const trimmedNote = (note || "").trim();
    if (!forceComplete) {
      let reason = "";
      if (summary.assignedThesesCount === 0) {
        reason = "Phòng hội đồng chưa có đề tài nào được phân công.";
      } else if (summary.lecturersCount === 0) {
        reason = "Phòng hội đồng chưa có thành viên giảng viên nào.";
      } else {
        reason = `Vẫn còn ${summary.ungradedThesesCount + summary.partiallyGradedThesesCount}/${summary.assignedThesesCount} đề tài chưa hoàn tất điểm từ tất cả thành viên hội đồng (${summary.completedMemberGrades}/${summary.totalExpectedMemberGrades} lượt chấm).`;
      }
      throw new AppError(
        `Không thể kết thúc phòng: ${reason} Nếu cần kết thúc ngoại lệ, vui lòng xác nhận và nhập lý do rõ ràng.`,
        400
      );
    }

    if (trimmedNote.length < 5) {
      throw new AppError(
        "Kết thúc phòng khi chưa hoàn tất toàn bộ đánh giá bắt buộc phải nhập lý do ngoại lệ (tối thiểu 5 ký tự).",
        400
      );
    }
  }

  const performedBy = userId && mongoose.Types.ObjectId.isValid(userId) ? userId : null;
  const now = new Date();
  const prevEffectiveStatus = summary.effectiveStatus;

  // Chụp bản sao bất biến toàn bộ thông tin phòng, thành viên và điểm số đề tài để làm minh chứng
  const snapshotLecturers = (council.lecturers || []).map((l) => ({
    lecturerId: l.lecturerId?._id || l.lecturerId || null,
    fullName: l.lecturerId?.userId?.fullName || "",
    academicTitle: l.lecturerId?.academicTitle || "",
    lecturerCode: l.lecturerId?.lecturerCode || "",
    email: l.lecturerId?.userId?.email || "",
    role: l.role || "",
  }));

  const snapshotTheses = theses.map((t) => {
    const sc = t.scores || {};
    return {
      thesisId: t._id,
      thesisTitle: t.thesisTitle || "",
      studentCount: t.studentCount || 1,
      student1: t.studentId
        ? {
            studentId: t.studentId._id,
            studentCode: t.studentId.studentCode || "",
            fullName: t.studentId.userId?.fullName || "",
          }
        : { studentId: null, studentCode: "", fullName: "" },
      student2: t.secondStudentId
        ? {
            studentId: t.secondStudentId._id,
            studentCode: t.secondStudentId.studentCode || "",
            fullName: t.secondStudentId.userId?.fullName || "",
          }
        : { studentId: null, studentCode: "", fullName: "" },
      supervisorName: t.supervisorId?.userId?.fullName || "",
      councilScore: sc.councilScore ?? null,
      student1CouncilScore: sc.student1CouncilScore ?? null,
      student2CouncilScore: sc.student2CouncilScore ?? null,
      finalScore: sc.finalScore ?? null,
      student1FinalScore: sc.student1FinalScore ?? null,
      student2FinalScore: sc.student2FinalScore ?? null,
      reviewer2Comment: t.reviewer2Comment || null,
      publishedScores: t.publishedScores ? { ...t.publishedScores } : null,
      scorePublishedAt: t.scorePublishedAt || null,
      councilLecturerScores: Array.isArray(sc.councilLecturerScores)
        ? sc.councilLecturerScores.map((e) => ({
            lecturerId: e.lecturerId || null,
            lecturerName: e.lecturerName || "",
            student1Score: e.student1Score ?? null,
            student2Score: e.student2Score ?? null,
            score: e.score ?? null,
            comment: e.comment ?? null,
            gradedAt: e.gradedAt || null,
          }))
        : [],
    };
  });

  council.status = "COMPLETED";
  council.completedAt = now;
  council.completedBy = performedBy;
  council.completionNote = (note || "").trim();
  council.completionSnapshot = {
    capturedAt: now,
    capturedBy: performedBy,
    roomInfo: {
      name: council.name || "",
      room: council.room || "",
      type: council.type || "ORAL",
      reportDate: council.reportDate || null,
      reportStartTime: council.reportStartTime || "",
      reportEndTime: council.reportEndTime || "",
      reportTime: council.reportTime || "",
      description: council.description || "",
    },
    lecturers: snapshotLecturers,
    theses: snapshotTheses,
  };

  council.statusHistory = Array.isArray(council.statusHistory) ? council.statusHistory : [];
  council.statusHistory.push({
    action: forceComplete && !summary.allEvaluationsCompleted ? "FORCE_COMPLETED" : "COMPLETED",
    fromStatus: prevEffectiveStatus,
    toStatus: "COMPLETED",
    performedBy,
    performedAt: now,
    note:
      (note || "").trim() ||
      `Hoàn tất kết thúc phòng (${summary.gradedThesesCount}/${summary.assignedThesesCount} đề tài đã đủ điểm hội đồng)`,
  });

  await council.save();
  return getCouncilDetailWithTheses(council._id);
};

// ====================
// 5c. Archive Council (Lưu trữ phòng sau khi đã kết thúc — bảo toàn 100% dữ liệu)
// ====================
const archiveCouncil = async (id, { note = "" } = {}, userId = null) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError("ID phòng hội đồng không hợp lệ", 400);
  }

  const council = await Council.findById(id);
  if (!council) {
    throw new AppError("Không tìm thấy phòng hội đồng", 404);
  }

  await assertDocTermWritable(council, "lưu trữ phòng hội đồng");

  if (council.status === "ARCHIVED") {
    throw new AppError("Phòng hội đồng này đã được lưu trữ trước đó", 400);
  }

  if (council.status !== "COMPLETED") {
    throw new AppError(
      "Chỉ được phép lưu trữ phòng hội đồng sau khi đã thực hiện Kết thúc phòng.",
      400
    );
  }

  const performedBy = userId && mongoose.Types.ObjectId.isValid(userId) ? userId : null;
  const now = new Date();

  council.previousStatus = council.status;
  council.status = "ARCHIVED";
  council.archivedAt = now;
  council.archivedBy = performedBy;
  council.statusHistory = Array.isArray(council.statusHistory) ? council.statusHistory : [];
  council.statusHistory.push({
    action: "ARCHIVED",
    fromStatus: "COMPLETED",
    toStatus: "ARCHIVED",
    performedBy,
    performedAt: now,
    note: (note || "").trim() || "Lưu trữ phòng hội đồng để bảo toàn minh chứng",
  });

  await council.save();
  return getCouncilDetailWithTheses(council._id);
};

// ====================
// 5d. Restore Archived Council (Khôi phục phòng đã lưu trữ)
// ====================
const restoreCouncil = async (id, { note = "" } = {}, userId = null) => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError("ID phòng hội đồng không hợp lệ", 400);
  }

  const council = await Council.findById(id);
  if (!council) {
    throw new AppError("Không tìm thấy phòng hội đồng", 404);
  }

  await assertDocTermWritable(council, "khôi phục phòng hội đồng");

  if (council.status !== "ARCHIVED") {
    throw new AppError("Chỉ có thể khôi phục phòng hội đồng đang ở trạng thái Đã lưu trữ", 400);
  }

  const performedBy = userId && mongoose.Types.ObjectId.isValid(userId) ? userId : null;
  const now = new Date();
  const targetStatus = council.previousStatus || "COMPLETED";

  council.status = targetStatus;
  council.restoredAt = now;
  council.restoredBy = performedBy;
  council.statusHistory = Array.isArray(council.statusHistory) ? council.statusHistory : [];
  council.statusHistory.push({
    action: "RESTORED",
    fromStatus: "ARCHIVED",
    toStatus: targetStatus,
    performedBy,
    performedAt: now,
    note: (note || "").trim() || "Khôi phục phòng hội đồng từ kho lưu trữ",
  });

  await council.save();
  return getCouncilDetailWithTheses(council._id);
};

// ====================
// 6. Gán hội đồng cho đề tài KLTN
// ====================
const toValidScore = (val) =>
  val !== null && val !== undefined && !isNaN(Number(val)) ? Number(val) : null;

const computeStudentAvgPB = (pb1Raw, pb2Raw, revRaw) => {
  const pb1 = toValidScore(pb1Raw);
  const pb2 = toValidScore(pb2Raw);
  if (pb1 !== null && pb2 !== null) return (pb1 + pb2) / 2;
  if (pb1 !== null) return pb1;
  if (pb2 !== null) return pb2;
  return toValidScore(revRaw);
};

const evaluateStudentCouncilEligibility = ({ supScore, pb1, pb2, revAvg, isFailed }) => {
  if (isFailed) return { eligible: false, reason: "đã bị đánh rớt" };
  const hd = toValidScore(supScore);
  if (hd !== null && hd < 4.0) {
    return { eligible: false, reason: "có điểm GVHD < 4.0 (Không đạt)" };
  }
  const avgPB = computeStudentAvgPB(pb1, pb2, revAvg);
  if (avgPB !== null && avgPB === 0) {
    return { eligible: false, reason: "có điểm phản biện kín bằng 0 (Không đạt)" };
  }
  return { eligible: true, reason: null };
};

const assertThesisEligibleForCouncil = (thesis, council) => {
  if (thesis.supervisorId) {
    const supId = String(thesis.supervisorId);
    const hasConflict = (council.lecturers || []).some(
      (l) => String(l.lecturerId) === supId
    );
    if (hasConflict) {
      throw new AppError(
        `Đề tài "${thesis.thesisTitle}" có GVHD là thành viên hội đồng ${council.name}, không thể phân công!`,
        400
      );
    }
  }

  const sc = thesis.scores || {};
  const isTwoStudentGroup = Boolean(thesis.studentCount === 2 && thesis.secondStudentId);

  if (isTwoStudentGroup) {
    // Đánh giá độc lập SV1 và SV2 — KHÔNG dùng điểm trung bình nhóm (BUG-022)
    const sv1 = evaluateStudentCouncilEligibility({
      supScore: sc.student1SupervisorScore,
      pb1: sc.student1Reviewer1Score,
      pb2: sc.student1Reviewer2Score,
      revAvg: sc.student1ReviewerScore,
      isFailed: Boolean(sc.isStudent1Failed),
    });
    const sv2 = evaluateStudentCouncilEligibility({
      supScore: sc.student2SupervisorScore,
      pb1: sc.student2Reviewer1Score,
      pb2: sc.student2Reviewer2Score,
      revAvg: sc.student2ReviewerScore,
      isFailed: Boolean(sc.isStudent2Failed),
    });

    if (!sv1.eligible && !sv2.eligible) {
      throw new AppError(
        `Đề tài "${thesis.thesisTitle}" không còn sinh viên nào đủ điều kiện bảo vệ hội đồng (SV1 ${sv1.reason}, SV2 ${sv2.reason}).`,
        400
      );
    }
    return;
  }

  const sv1 = evaluateStudentCouncilEligibility({
    supScore: sc.student1SupervisorScore ?? sc.supervisorScore,
    pb1: sc.student1Reviewer1Score ?? sc.reviewer1Score,
    pb2: sc.student1Reviewer2Score ?? sc.reviewer2Score,
    revAvg: sc.student1ReviewerScore ?? sc.reviewerScore,
    isFailed: Boolean(sc.isStudent1Failed),
  });
  if (!sv1.eligible) {
    throw new AppError(
      `Đề tài "${thesis.thesisTitle}" ${sv1.reason}, không thể phân công vào hội đồng.`,
      400
    );
  }
};

const assignCouncilToThesis = async ({ thesisId, councilId }) => {
  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  await assertDocTermWritable(thesis, "phân công hội đồng cho đề tài");

  if (thesis.councilId) {
    const currentCouncil = await Council.findById(thesis.councilId);
    if (currentCouncil) {
      await assertDocTermWritable(currentCouncil, "thay đổi phân công hội đồng");
      if (isCouncilLockedByStatus(currentCouncil)) {
        throw new AppError("Phòng hội đồng hiện tại đã kết thúc hoặc đã lưu trữ, không thể thay đổi phân công", 400);
      }
      if (isCouncilReportTimeExpired(currentCouncil)) {
        throw new AppError("Phòng hội đồng hiện tại đã kết thúc thời gian báo cáo, không thể thay đổi phân công", 400);
      }
    }
  }

  if (councilId) {
    const council = await Council.findById(councilId);
    if (!council) {
      throw new AppError("Không tìm thấy phòng hội đồng để gán", 404);
    }
    await assertDocTermWritable(council, "phân công đề tài vào hội đồng");
    if (!sameTerm(thesis.academicTermId, council.academicTermId)) {
      throw new AppError(
        "Không thể gán đề tài vào phòng hội đồng thuộc học kỳ khác.",
        400,
        "TERM_MISMATCH",
      );
    }
    if (isCouncilLockedByStatus(council)) {
      throw new AppError("Phòng hội đồng đã kết thúc hoặc đã lưu trữ, không thể phân công đề tài", 400);
    }
    if (isCouncilReportTimeExpired(council)) {
      throw new AppError("Phòng hội đồng đã kết thúc thời gian báo cáo, không thể phân công đề tài", 400);
    }

    const currentCount = await Thesis.countDocuments({
      councilId: council._id,
      _id: { $ne: thesis._id },
    });
    if (currentCount >= 5) {
      throw new AppError("Mỗi phòng hội đồng chỉ được phép chứa tối đa 5 đề tài!", 400);
    }

    assertThesisEligibleForCouncil(thesis, council);

    thesis.councilId = council._id;
  } else {
    thesis.councilId = null;
  }

  await thesis.save();
  return thesis;
};

// ====================
// 7. Clear All Councils (CHỈ xóa các phòng trống chưa có đề tài/điểm/lịch sử — bảo toàn phòng có dữ liệu)
// ====================
const clearAllCouncils = async ({ academicTermId } = {}) => {
  const normalizedTermId = academicTermId === "default" ? "" : academicTermId;
  const scope = await resolveTargetTerm(normalizedTermId, {
    allowAll: false,
    allowDefaultActive: false,
    required: true,
  });
  await assertTermIsWritable(scope.termId, "xóa phòng hội đồng trống của học kỳ");

  const councils = await Council.find({ academicTermId: scope.termId }).lean();
  const deletableIds = [];
  let preservedCount = 0;

  for (const c of councils) {
    if (isCouncilLockedByStatus(c) || c.completionSnapshot?.capturedAt) {
      preservedCount += 1;
      continue;
    }
    const thesisCount = await Thesis.countDocuments({ councilId: c._id });
    if (thesisCount > 0) {
      preservedCount += 1;
      continue;
    }
    deletableIds.push(c._id);
  }

  if (deletableIds.length > 0) {
    await Notification.deleteMany({
      referenceId: { $in: deletableIds },
    });
    await Council.deleteMany({ _id: { $in: deletableIds }, academicTermId: scope.termId });
  }

  if (deletableIds.length === 0 && preservedCount > 0) {
    throw new AppError(
      `Không có phòng trống nào để xóa (${preservedCount} phòng đã có đề tài hoặc dữ liệu lịch sử được bảo toàn). Vui lòng kết thúc và lưu trữ thay vì xóa.`,
      400
    );
  }

  return {
    message:
      preservedCount > 0
        ? `Đã xóa ${deletableIds.length} phòng trống. Bảo toàn ${preservedCount} phòng đã có đề tài/dữ liệu lịch sử.`
        : `Đã xóa ${deletableIds.length} phòng hội đồng trống của học kỳ thành công.`,
    deletedCount: deletableIds.length,
    preservedCount,
  };
};

// ====================
// 8. Bulk Update Report Date for All Councils (BẮT BUỘC theo học kỳ cụ thể)
// ====================
const bulkUpdateReportDate = async (
  { academicTermId, reportDate, reportStartTime, reportEndTime, reportTime },
  userId
) => {
  if (!reportDate) {
    throw new AppError("Ngày báo cáo là bắt buộc", 400);
  }

  const normalizedTermId = academicTermId === "default" ? "" : academicTermId;
  const scope = await resolveTargetTerm(normalizedTermId, {
    allowAll: false,
    allowDefaultActive: false,
    required: true,
  });
  await assertTermIsWritable(scope.termId, "cập nhật lịch bảo vệ hội đồng hàng loạt");

  const query = {
    academicTermId: scope.termId,
    status: { $nin: ["COMPLETED", "ARCHIVED"] },
  };

  const dateObj = new Date(reportDate);
  if (isNaN(dateObj.getTime())) {
    throw new AppError("Định dạng ngày báo cáo không hợp lệ", 400);
  }

  const parts = typeof reportDate === "string" ? reportDate.split("-") : [];
  const datePartVN =
    parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : "";

  const councils = await Council.find(query);
  for (const c of councils) {
    c.reportDate = dateObj;
    if (reportStartTime) c.reportStartTime = reportStartTime;
    if (reportEndTime) c.reportEndTime = reportEndTime;

    let sTime = reportStartTime || c.reportStartTime || "08:00";
    let eTime = reportEndTime || c.reportEndTime || "11:30";
    if (reportTime) {
      c.reportTime = reportTime;
    } else if (datePartVN) {
      c.reportTime = `${sTime} - ${eTime}, ${datePartVN}`;
    }
    await c.save();
  }

  return getCouncils({ academicTermId: scope.termId });
};

// ====================
// 9. Batch Assign Theses to Council (Max 5 theses rule + kiểm tra cùng học kỳ & CLOSED)
// ====================
const batchAssignTheses = async ({ councilId, thesisIds = [] }, userId) => {
  if (!mongoose.Types.ObjectId.isValid(councilId)) {
    throw new AppError("ID phòng hội đồng không hợp lệ", 400);
  }

  const council = await Council.findById(councilId);
  if (!council) {
    throw new AppError("Không tìm thấy phòng hội đồng", 404);
  }

  await assertDocTermWritable(council, "phân công đề tài vào hội đồng");

  if (isCouncilLockedByStatus(council)) {
    throw new AppError(
      "Phòng hội đồng đã kết thúc hoặc đã lưu trữ, không thể thay đổi phân công",
      400
    );
  }

  if (isCouncilReportTimeExpired(council)) {
    throw new AppError(
      "Phòng hội đồng đã kết thúc thời gian báo cáo, không thể thay đổi phân công",
      400
    );
  }

  const uniqueThesisIds = [...new Set((thesisIds || []).map((id) => String(id)).filter((id) => mongoose.Types.ObjectId.isValid(id)))];

  // Ràng buộc 1: Giới hạn tối đa 5 đề tài / phòng
  if (uniqueThesisIds.length > 5) {
    throw new AppError(
      "Mỗi phòng hội đồng chỉ được phép chứa tối đa 5 đề tài!",
      400
    );
  }

  // Kiểm tra trước toàn bộ đề tài trước khi thay đổi DB
  const thesesToAssign = [];
  for (const tid of uniqueThesisIds) {
    const thesis = await Thesis.findById(tid);
    if (!thesis) continue;

    await assertDocTermWritable(thesis, "phân công đề tài vào hội đồng");
    if (!sameTerm(thesis.academicTermId, council.academicTermId)) {
      throw new AppError(
        `Đề tài "${thesis.thesisTitle}" không thuộc cùng học kỳ với phòng hội đồng ${council.name}.`,
        400,
        "TERM_MISMATCH",
      );
    }

    if (thesis.councilId && String(thesis.councilId) !== String(council._id)) {
      const existingCouncil = await Council.findById(thesis.councilId);
      if (existingCouncil && (isCouncilLockedByStatus(existingCouncil) || isCouncilReportTimeExpired(existingCouncil))) {
        throw new AppError(
          `Đề tài "${thesis.thesisTitle}" đang thuộc phòng hội đồng đã kết thúc hoặc lưu trữ, không thể điều chuyển.`,
          400,
        );
      }
    }

    assertThesisEligibleForCouncil(thesis, council);

    thesesToAssign.push(thesis);
  }

  // 1. Unassign all theses currently assigned to this council in the same term that are not in the new list
  await Thesis.updateMany(
    { councilId: council._id, academicTermId: council.academicTermId, _id: { $nin: uniqueThesisIds } },
    { $set: { councilId: null } }
  );

  // 2. Save validated theses
  for (const thesis of thesesToAssign) {
    thesis.councilId = council._id;
    await thesis.save();
  }

  return { message: "Phân công đề tài vào hội đồng thành công" };
};

export default {
  getCouncils,
  getCouncilById,
  getCouncilDetailWithTheses,
  createCouncil,
  updateCouncil,
  deleteCouncil,
  completeCouncil,
  archiveCouncil,
  restoreCouncil,
  assignCouncilToThesis,
  clearAllCouncils,
  bulkUpdateReportDate,
  batchAssignTheses,
  evaluateCouncilProgress,
};
