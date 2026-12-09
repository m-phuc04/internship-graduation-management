import ThesisProgress from "../models/ThesisProgress.js";
import Thesis from "../models/Thesis.js";
import Student from "../models/Student.js";
import Lecturer from "../models/Lecturer.js";
import Council from "../models/Council.js";
import AcademicTerm from "../models/AcademicTerm.js";
import notificationService from "./notificationService.js";
import AppError from "../utils/AppError.js";
import {
  resolveTargetTerm,
  resolveStudentActiveTerm,
  assertDocTermWritable,
  sameTerm,
} from "../utils/termGuard.js";
import { sanitizeThesisForStudent } from "../utils/scoreSanitizer.js";
import {
  assertThesisEditableByStudent,
  isThesisReadOnlyForStudent,
} from "../utils/activityLockGuard.js";

const sanitizeProgressDocForStudent = (doc) => {
  if (!doc) return doc;
  const obj = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  if (obj.thesisId && typeof obj.thesisId === "object" && !obj.thesisId._bsontype) {
    obj.thesisId = sanitizeThesisForStudent(obj.thesisId);
  }
  return obj;
};

// ====================
// Allowed Thesis Statuses For Progress / Diary
// ====================
const ALLOWED_THESIS_STATUSES_FOR_PROGRESS = [
  "APPROVED",
  "ASSIGNED_REVIEWERS",
  "IN_PROGRESS",
  "SUBMITTED",
  "GRADED",
  "COMPLETED",
];

const checkThesisEligibilityForProgress = (thesis, student) => {
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận hợp lệ đang thực hiện", 404);
  }

  // 1. Verify Student membership (SV1 or SV2)
  const studentMongoId = student?._id?.toString() || student?.toString();
  const isSV1 = (thesis.studentId?._id || thesis.studentId)?.toString() === studentMongoId;
  const isSV2 =
    thesis.secondStudentId &&
    (thesis.secondStudentId._id || thesis.secondStudentId)?.toString() === studentMongoId;

  if (!isSV1 && !isSV2) {
    throw new AppError("Bạn không thuộc đề tài khóa luận này", 403);
  }

  // 2. If group of 2 students, SV2 MUST be ACCEPTED
  if (thesis.studentCount === 2 || thesis.secondStudentId) {
    if (thesis.status === "WAITING_FOR_STUDENT2_CONFIRMATION" || thesis.student2Status !== "ACCEPTED") {
      throw new AppError("Sinh viên 2 chưa xác nhận tham gia nhóm đề tài. Không thể tạo hoặc gửi nhật ký.", 400);
    }
  }

  // 3. Check supervisor request & approval
  if (thesis.status === "WAITING_FOR_SUPERVISOR_REQUEST") {
    throw new AppError("Nhóm chưa gửi yêu cầu đến Giảng viên hướng dẫn. Không thể tạo hoặc gửi nhật ký.", 400);
  }

  if (["PENDING_SUPERVISOR_APPROVAL", "PENDING_SUPERVISOR_ACCEPTANCE", "PENDING_TBM_APPROVAL"].includes(thesis.status)) {
    throw new AppError("Giảng viên hướng dẫn chưa duyệt nhận hướng dẫn đề tài. Không thể tạo hoặc gửi nhật ký.", 400);
  }

  if (thesis.status === "REJECTED") {
    throw new AppError("Đề tài đã bị từ chối hoặc hủy. Không thể tạo hoặc gửi nhật ký.", 400);
  }

  if (!ALLOWED_THESIS_STATUSES_FOR_PROGRESS.includes(thesis.status)) {
    throw new AppError(`Đề tài đang ở trạng thái "${thesis.status}", chưa đủ điều kiện để tạo hoặc nộp nhật ký.`, 400);
  }

  return true;
};

// ====================
// 1. Student Creates Thesis Progress / Diary (Weekly)
// ====================
const createProgress = async ({
  userId,
  studentId: explicitStudentId,
  thesisId: explicitThesisId,
  academicTermId: rawTermId,
  progressType = "WEEKLY",
  weekNumber = null,
  weekStartDate = null,
  weekEndDate = null,
  monthNumber = null,
  title,
  description,
  completionPercentage = 0,
  file = null,
  status = "SUBMITTED",
}) => {
  // 1. Identify Student
  let student = null;
  if (userId) {
    student = await Student.findOne({ userId }).populate("userId");
  } else if (explicitStudentId) {
    student = await Student.findById(explicitStudentId).populate("userId");
  }

  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  // 2. Identify Active Thesis
  const populateFields = "studentId secondStudentId supervisorId academicTermId";
  let thesis = null;
  if (explicitThesisId) {
    thesis = await Thesis.findById(explicitThesisId).populate(populateFields);
    if (thesis && rawTermId) {
      const scope = await resolveTargetTerm(rawTermId);
      if (!sameTerm(thesis.academicTermId, scope.termId)) {
        throw new AppError("Đề tài không thuộc học kỳ đã chọn", 400);
      }
    }
  } else {
    const scope = await resolveTargetTerm(rawTermId);
    const candidates = await Thesis.find({
      $or: [{ studentId: student._id }, { secondStudentId: student._id }],
      academicTermId: scope.termId,
      status: { $in: ALLOWED_THESIS_STATUSES_FOR_PROGRESS },
    })
      .sort({ createdAt: -1 })
      .populate(populateFields);
    if (candidates.length !== 1) {
      throw new AppError(
        candidates.length === 0
          ? "Không tìm thấy đề tài khóa luận hợp lệ trong học kỳ đã chọn"
          : "Có nhiều đề tài trong học kỳ này, vui lòng chỉ định thesisId",
        400,
      );
    }
    thesis = candidates[0];
  }

  // 3. Strict Verification of Eligibility
  checkThesisEligibilityForProgress(thesis, student);
  await assertDocTermWritable(thesis, "tạo nhật ký khóa luận", { requireActive: true });
  assertThesisEditableByStudent(thesis, student._id);

  // 5. Validate Progress Type & Numbers
  let validWeek = null;
  let validMonth = null;

  if (progressType === "WEEKLY") {
    if (!weekNumber || Number(weekNumber) < 1 || Number(weekNumber) > 52) {
      throw new AppError("Số thứ tự tuần (weekNumber) là bắt buộc từ 1 đến 52", 400);
    }
    validWeek = Number(weekNumber);
  } else if (progressType === "MONTHLY") {
    if (!monthNumber || Number(monthNumber) < 1 || Number(monthNumber) > 12) {
      throw new AppError("Số thứ tự tháng (monthNumber) là bắt buộc từ 1 đến 12", 400);
    }
    validMonth = Number(monthNumber);
  }

  // 6. Validate Completion Percentage
  const numPercentage = Number(completionPercentage) || 0;
  if (numPercentage < 0 || numPercentage > 100) {
    throw new AppError("Tỷ lệ hoàn thành phải từ 0% đến 100%", 400);
  }

  // 7. Validate Title
  if (!title || !title.trim()) {
    throw new AppError("Tiêu đề nhật ký khóa luận là bắt buộc", 400);
  }

  // 8. Check Duplicate Progress
  const duplicateQuery = {
    thesisId: thesis._id,
    progressType,
  };
  if (progressType === "WEEKLY") {
    duplicateQuery.weekNumber = validWeek;
  } else {
    duplicateQuery.monthNumber = validMonth;
  }

  const existingProgress = await ThesisProgress.findOne(duplicateQuery);
  if (existingProgress) {
    throw new AppError(
      `Đã tồn tại nhật ký tiến độ ${
        progressType === "WEEKLY" ? `Tuần ${validWeek}` : `Tháng ${validMonth}`
      } cho đề tài này`,
      409,
    );
  }

  // 9. Determine Status & Student 2 workflow
  const hasStudent2 = !!thesis.secondStudentId;
  let initialStatus = "SUBMITTED";
  let initialStudent2Status = "NOT_APPLICABLE";

  if (status === "DRAFT") {
    initialStatus = "DRAFT";
    initialStudent2Status = hasStudent2 ? "PENDING" : "NOT_APPLICABLE";
  } else {
    // Submitting
    if (hasStudent2) {
      initialStatus = "WAITING_STUDENT_2";
      initialStudent2Status = "PENDING";
    } else {
      initialStatus = "SUBMITTED";
      initialStudent2Status = "NOT_APPLICABLE";
    }
  }

  // 10. Create Progress Record
  const progress = await ThesisProgress.create({
    thesisId: thesis._id,
    studentId: student._id,
    secondStudentId: thesis.secondStudentId?._id || null,
    progressType,
    weekNumber: validWeek,
    weekStartDate: weekStartDate ? new Date(weekStartDate) : null,
    weekEndDate: weekEndDate ? new Date(weekEndDate) : null,
    monthNumber: validMonth,
    title: title.trim(),
    description: description ? description.trim() : null,
    completionPercentage: numPercentage,
    file: file || {},
    status: initialStatus,
    student2Status: initialStudent2Status,
    submittedAt: initialStatus === "SUBMITTED" || initialStatus === "WAITING_STUDENT_2" ? new Date() : null,
  });

  // Auto transition thesis to IN_PROGRESS if it was APPROVED or ASSIGNED_REVIEWERS
  if (["APPROVED", "ASSIGNED_REVIEWERS"].includes(thesis.status)) {
    thesis.status = "IN_PROGRESS";
    await thesis.save();
  }

  // 11. Send Notifications
  if (initialStatus === "WAITING_STUDENT_2") {
    // Notify the OTHER partner in group (not the writer)
    const isWriterSV1 = thesis.studentId?._id?.toString() === student._id.toString();
    const otherPartner = isWriterSV1 ? thesis.secondStudentId : thesis.studentId;

    if (otherPartner?.userId?._id) {
      await notificationService.createNotification({
        recipientId: otherPartner.userId._id,
        type: "THESIS_PROGRESS",
        title: "Yêu cầu xác nhận nhật ký khóa luận",
        message: `Thành viên nhóm (${student.userId?.fullName || student.studentCode}) đã gửi nhật ký khóa luận Tuần ${validWeek}: "${title.trim()}". Vui lòng kiểm tra và xác nhận.`,
        referenceId: progress._id,
        referenceModel: "ThesisProgress",
        link: "/student/thesis/progress",
      });
    }
  } else if (initialStatus === "SUBMITTED" && thesis.supervisorId) {
    // Notify Supervisor (only for 1 SV group upon initial submit)
    const supervisor = await Lecturer.findById(thesis.supervisorId).populate("userId");
    if (supervisor?.userId?._id) {
      await notificationService.createNotification({
        recipientId: supervisor.userId._id,
        type: "THESIS_PROGRESS",
        title: "Nhật ký tiến độ khóa luận mới",
        message: `Sinh viên ${student.userId?.fullName || student.studentCode} đã nộp nhật ký khóa luận: "${title.trim()}".`,
        referenceId: progress._id,
        referenceModel: "ThesisProgress",
        link: "/lecturer/theses/progress",
      });
    }
  }

  const created = await ThesisProgress.findById(progress._id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("thesisId");
  return sanitizeProgressDocForStudent(created);
};

// ====================
// 2. Student Updates / Edits Progress (Draft or Needs Revision)
// ====================
const updateProgress = async ({
  progressId,
  userId,
  title,
  description,
  completionPercentage,
  file,
  status = "SUBMITTED",
  weekStartDate,
  weekEndDate,
}) => {
  const student = await Student.findOne({ userId }).populate("userId");
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const progress = await ThesisProgress.findById(progressId).populate({
    path: "thesisId",
    populate: [
      { path: "studentId", populate: { path: "userId", select: "fullName email phone" } },
      { path: "secondStudentId", populate: { path: "userId", select: "fullName email phone" } },
      { path: "supervisorId", populate: { path: "userId", select: "fullName email phone" } },
    ],
  });

  if (!progress) {
    throw new AppError("Không tìm thấy nhật ký tiến độ", 404);
  }

  const thesis = progress.thesisId;
  checkThesisEligibilityForProgress(thesis, student);

  await assertDocTermWritable(thesis, "chỉnh sửa nhật ký khóa luận", { requireActive: true });
  assertThesisEditableByStudent(thesis, student._id);

  if (title && title.trim()) progress.title = title.trim();
  if (description !== undefined) progress.description = description ? description.trim() : null;
  if (completionPercentage !== undefined) {
    const num = Number(completionPercentage);
    if (!isNaN(num) && num >= 0 && num <= 100) {
      progress.completionPercentage = num;
    }
  }
  if (file && typeof file === "object" && file.fileUrl) {
    progress.file = file;
  }
  if (weekStartDate) progress.weekStartDate = new Date(weekStartDate);
  if (weekEndDate) progress.weekEndDate = new Date(weekEndDate);

  progress.studentId = student._id;

  const hasStudent2 = !!thesis.secondStudentId;

  if (status === "DRAFT") {
    progress.status = "DRAFT";
    progress.student2Status = hasStudent2 ? "PENDING" : "NOT_APPLICABLE";
  } else {
    if (hasStudent2) {
      progress.status = "WAITING_STUDENT_2";
      progress.student2Status = "PENDING";
      progress.student2RejectedReason = null;
      progress.student2ConfirmedAt = null;
      progress.submittedAt = new Date();

      // Notify the OTHER partner (not the writer)
      const isWriterSV1 = thesis.studentId?._id?.toString() === student._id.toString();
      const otherPartner = isWriterSV1 ? thesis.secondStudentId : thesis.studentId;

      if (otherPartner?.userId?._id) {
        await notificationService.createNotification({
          recipientId: otherPartner.userId._id,
          type: "THESIS_PROGRESS",
          title: "Yêu cầu xác nhận nhật ký khóa luận đã chỉnh sửa",
          message: `Thành viên nhóm (${student.userId?.fullName || student.studentCode}) đã cập nhật nhật ký Tuần ${progress.weekNumber}: "${progress.title}". Vui lòng kiểm tra và xác nhận.`,
          referenceId: progress._id,
          referenceModel: "ThesisProgress",
          link: "/student/thesis/progress",
        });
      }
    } else {
      progress.status = "SUBMITTED";
      progress.student2Status = "NOT_APPLICABLE";
      progress.submittedAt = new Date();

      // Notify Supervisor
      if (thesis.supervisorId?.userId?._id) {
        await notificationService.createNotification({
          recipientId: thesis.supervisorId.userId._id,
          type: "THESIS_PROGRESS",
          title: "Nhật ký khóa luận mới từ sinh viên",
          message: `Sinh viên ${student.userId?.fullName || student.studentCode} đã cập nhật và nộp nhật ký: "${progress.title}".`,
          referenceId: progress._id,
          referenceModel: "ThesisProgress",
          link: "/lecturer/theses/progress",
        });
      }
    }
  }

  await progress.save();

  const updated = await ThesisProgress.findById(progress._id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("thesisId");
  return sanitizeProgressDocForStudent(updated);
};

// ====================
// 3. Peer Student Confirms or Rejects Progress
// ====================
const confirmProgressByStudent2 = async (progressId, userId, { action, rejectionReason }) => {
  const student = await Student.findOne({ userId }).populate("userId");
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const progress = await ThesisProgress.findById(progressId).populate({
    path: "thesisId",
    populate: [
      { path: "studentId", populate: { path: "userId", select: "fullName email phone" } },
      { path: "secondStudentId", populate: { path: "userId", select: "fullName email phone" } },
      { path: "supervisorId", populate: { path: "userId", select: "fullName email phone" } },
    ],
  });

  if (!progress) {
    throw new AppError("Không tìm thấy nhật ký tiến độ khóa luận", 404);
  }

  const thesis = progress.thesisId;
  checkThesisEligibilityForProgress(thesis, student);
  await assertDocTermWritable(thesis, "xác nhận nhật ký khóa luận", { requireActive: true });
  assertThesisEditableByStudent(thesis, student._id);

  // A student cannot confirm their own progress submission
  const isAuthor = (progress.studentId?._id || progress.studentId)?.toString() === student._id.toString();
  if (isAuthor) {
    throw new AppError("Bạn là người viết nhật ký này, chỉ thành viên còn lại trong nhóm mới có quyền kiểm tra và xác nhận", 403);
  }

  if (progress.status !== "WAITING_STUDENT_2") {
    throw new AppError(
      `Nhật ký đang ở trạng thái "${progress.status}", không thể thực hiện xác nhận`,
      400,
    );
  }

  // The partner to notify is the author of this progress record
  const isSV1 = (thesis.studentId?._id || thesis.studentId)?.toString() === student._id.toString();
  const authorStudent = isSV1 ? thesis.secondStudentId : thesis.studentId;

  if (action === "CONFIRM") {
    progress.student2Status = "CONFIRMED";
    progress.student2ConfirmedAt = new Date();
    progress.student2RejectedReason = null;
    progress.status = "SUBMITTED";
    progress.submittedAt = new Date();

    // 1. Notify Author
    if (authorStudent?.userId?._id) {
      await notificationService.createNotification({
        recipientId: authorStudent.userId._id,
        type: "THESIS_PROGRESS",
        title: "Thành viên nhóm đã xác nhận nhật ký khóa luận",
        message: `Thành viên nhóm (${student.userId?.fullName || student.studentCode}) đã đồng ý và xác nhận nhật ký Tuần ${progress.weekNumber}: "${progress.title}". Nhật ký đã được chuyển tới GVHD.`,
        referenceId: progress._id,
        referenceModel: "ThesisProgress",
        link: "/student/thesis/progress",
      });
    }

    // 2. Notify Supervisor
    if (thesis.supervisorId?.userId?._id) {
      await notificationService.createNotification({
        recipientId: thesis.supervisorId.userId._id,
        type: "THESIS_PROGRESS",
        title: "Nhật ký khóa luận mới từ nhóm sinh viên",
        message: `Nhóm sinh viên (${thesis.studentId?.userId?.fullName || ""} + ${thesis.secondStudentId?.userId?.fullName || ""}) đã nộp nhật ký Tuần ${progress.weekNumber}: "${progress.title}".`,
        referenceId: progress._id,
        referenceModel: "ThesisProgress",
        link: "/lecturer/theses/progress",
      });
    }
  } else if (action === "REJECT") {
    if (!rejectionReason || !rejectionReason.trim()) {
      throw new AppError("Vui lòng cung cấp lý do yêu cầu chỉnh sửa", 400);
    }

    progress.student2Status = "REJECTED";
    progress.student2RejectedReason = rejectionReason.trim();
    progress.status = "NEEDS_REVISION";

    // Notify Author
    if (authorStudent?.userId?._id) {
      await notificationService.createNotification({
        recipientId: authorStudent.userId._id,
        type: "THESIS_PROGRESS",
        title: "Thành viên nhóm yêu cầu chỉnh sửa nhật ký khóa luận",
        message: `Thành viên nhóm (${student.userId?.fullName || student.studentCode}) đã yêu cầu chỉnh sửa nhật ký Tuần ${progress.weekNumber}. Lý do: "${rejectionReason.trim()}". Vui lòng chỉnh sửa và gửi lại.`,
        referenceId: progress._id,
        referenceModel: "ThesisProgress",
        link: "/student/thesis/progress",
      });
    }
  } else {
    throw new AppError("Hành động không hợp lệ (CONFIRM hoặc REJECT)", 400);
  }

  await progress.save();

  const confirmed = await ThesisProgress.findById(progress._id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("thesisId");
  return sanitizeProgressDocForStudent(confirmed);
};

const calculateWeeks = (startDate, endDate) => {
  if (!startDate || !endDate) return [];
  const start = new Date(startDate);
  start.setHours(0, 0, 0, 0);
  const end = new Date(endDate);
  end.setHours(23, 59, 59, 999);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || start >= end) {
    return [];
  }

  const weeks = [];
  let currentStart = new Date(start);
  let weekNum = 1;

  while (currentStart < end) {
    const currentEnd = new Date(currentStart);
    currentEnd.setDate(currentEnd.getDate() + 6);
    currentEnd.setHours(23, 59, 59, 999);

    const actualEnd = currentEnd > end ? new Date(end) : currentEnd;

    weeks.push({
      weekNumber: weekNum,
      startDate: new Date(currentStart).toISOString(),
      endDate: actualEnd.toISOString(),
      label: `Tuần ${weekNum}`,
    });

    const nextStart = new Date(currentStart);
    nextStart.setDate(nextStart.getDate() + 7);
    nextStart.setHours(0, 0, 0, 0);
    currentStart = nextStart;
    weekNum++;
  }

  return weeks;
};

// ====================
// 4. Student Gets Own Thesis & Progress List
// ====================
const getMyThesisProgress = async (userId, academicTermId) => {
  const student = await Student.findOne({ userId }).populate("userId");
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const scope = await resolveStudentActiveTerm(academicTermId, { required: false });
  if (scope.empty) {
    return { thesis: null, progresses: [] };
  }

  const thesis = await Thesis.findOne({
    $or: [{ studentId: student._id }, { secondStudentId: student._id }],
    academicTermId: scope.termId,
  })
    .sort({ createdAt: -1 })
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "supervisorId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("academicTermId");

  if (!thesis) {
    return {
      student,
      thesis: null,
      weeks: [],
      progressList: [],
      stats: { total: 0, approved: 0, pending: 0, waitingStudent2: 0, needsRevision: 0, totalWeeks: 0, avgPercentage: 0 },
    };
  }

  // Ensure startDate and endDate are computed:
  // - If GVHD updated explicitly -> Use thesis.startDate and thesis.endDate
  // - Otherwise default to Academic Term start and end dates:
  //   + Start Date: term.startDate
  //   + End Date: term.endDate
  const term = thesis.academicTermId;
  const computedStartDate =
    thesis.startDate ||
    (term?.startDate ? term.startDate : null) ||
    thesis.approvedAt ||
    thesis.acceptedAt ||
    thesis.assignedAt ||
    thesis.createdAt ||
    new Date();

  const computedEndDate =
    thesis.endDate ||
    (term?.endDate ? term.endDate : null) ||
    (() => {
      const d = new Date(computedStartDate);
      d.setDate(d.getDate() + 70); // 10 weeks fallback only if term has no endDate
      return d;
    })();

  const thesisObj = thesis.toObject ? thesis.toObject() : { ...thesis };
  thesisObj.startDate = computedStartDate;
  thesisObj.endDate = computedEndDate;

  // Check eligibility for creating/submitting progress
  let canCreateProgress = true;
  let eligibilityMessage = null;

  if (thesis.studentCount === 2 || thesis.secondStudentId) {
    if (thesis.status === "WAITING_FOR_STUDENT2_CONFIRMATION" || thesis.student2Status !== "ACCEPTED") {
      canCreateProgress = false;
      eligibilityMessage = "Nhóm chưa đủ điều kiện: Sinh viên 2 chưa xác nhận tham gia đề tài.";
    }
  }

  if (thesis.status === "WAITING_FOR_SUPERVISOR_REQUEST") {
    canCreateProgress = false;
    eligibilityMessage = "Nhóm chưa gửi yêu cầu đến Giảng viên hướng dẫn.";
  } else if (["PENDING_SUPERVISOR_APPROVAL", "PENDING_SUPERVISOR_ACCEPTANCE", "PENDING_TBM_APPROVAL"].includes(thesis.status)) {
    canCreateProgress = false;
    eligibilityMessage = "Đang chờ Giảng viên hướng dẫn phê duyệt đề tài.";
  } else if (thesis.status === "REJECTED") {
    canCreateProgress = false;
    eligibilityMessage = "Đề tài đã bị từ chối hoặc hủy.";
  } else if (!ALLOWED_THESIS_STATUSES_FOR_PROGRESS.includes(thesis.status)) {
    canCreateProgress = false;
    eligibilityMessage = `Đề tài đang ở trạng thái "${thesis.status}", chưa đủ điều kiện viết nhật ký.`;
  }

  const progressList = await ThesisProgress.find({ thesisId: thesis._id })
    .sort({ weekNumber: 1, submittedAt: -1, createdAt: -1 })
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email" },
    });

  // Calculate weeks dynamically based on current thesis start and end date
  const rawWeeks = calculateWeeks(thesisObj.startDate, thesisObj.endDate);
  const now = new Date();
  
  let highestReportedWeek = 0;
  progressList.forEach((p) => {
    if (p.progressType === "WEEKLY" && p.weekNumber && p.weekNumber > highestReportedWeek) {
      highestReportedWeek = p.weekNumber;
    }
  });

  const maxUnlockedWeek = canCreateProgress ? Math.max(1, highestReportedWeek + 1) : highestReportedWeek;

  const allWeeks = rawWeeks.map((w) => {
    const foundProgress = progressList.find(
      (p) => p.progressType === "WEEKLY" && p.weekNumber === w.weekNumber,
    );
    return {
      ...w,
      isUnlocked: canCreateProgress,
      progress: foundProgress || null,
    };
  });

  // Display all weeks to the student
  const weeks = canCreateProgress ? allWeeks : allWeeks.filter((w) => w.isUnlocked);

  const total = progressList.length;
  const approved = progressList.filter((p) => p.status === "APPROVED").length;
  const pending = progressList.filter((p) =>
    ["SUBMITTED", "REVIEWING"].includes(p.status),
  ).length;
  const waitingStudent2 = progressList.filter((p) => p.status === "WAITING_STUDENT_2").length;
  const needsRevision = progressList.filter((p) => p.status === "NEEDS_REVISION").length;

  const latestReport = progressList[progressList.length - 1];
  const avgPercentage = latestReport ? latestReport.completionPercentage : 0;

  const isReadOnlyLocked = isThesisReadOnlyForStudent(thesis, student._id);
  const effectiveCanCreateProgress = Boolean(canCreateProgress && !isReadOnlyLocked);

  return {
    student,
    thesis: sanitizeThesisForStudent(thesisObj),
    weeks,
    allWeeks,
    progressList,
    canCreateProgress: effectiveCanCreateProgress,
    isReadOnlyLocked,
    eligibilityMessage,
    stats: {
      total,
      approved,
      pending,
      waitingStudent2,
      needsRevision,
      totalWeeks: rawWeeks.length,
      unlockedWeeks: weeks.length,
      currentWeekNumber: weeks[weeks.length - 1]?.weekNumber || 1,
      avgPercentage,
    },
  };
};


// ====================
// 5. Student Submits a Draft Progress
// ====================
const submitDraftProgress = async (progressId, userId) => {
  const student = await Student.findOne({ userId });
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const progress = await ThesisProgress.findById(progressId).populate({
    path: "thesisId",
    populate: [
      { path: "studentId", populate: { path: "userId", select: "fullName email phone" } },
      { path: "secondStudentId", populate: { path: "userId", select: "fullName email phone" } },
      { path: "supervisorId", populate: { path: "userId", select: "fullName email phone" } },
    ],
  });

  if (!progress) {
    throw new AppError("Không tìm thấy nhật ký tiến độ", 404);
  }

  const thesis = progress.thesisId;
  checkThesisEligibilityForProgress(thesis, student);
  await assertDocTermWritable(thesis, "nộp nhật ký khóa luận", { requireActive: true });
  assertThesisEditableByStudent(thesis, student._id);

  if (progress.status !== "DRAFT") {
    throw new AppError(`Nhật ký đang ở trạng thái "${progress.status}", không thể nộp lại`, 400);
  }

  const hasStudent2 = !!thesis.secondStudentId;
  if (hasStudent2) {
    progress.status = "WAITING_STUDENT_2";
    progress.student2Status = "PENDING";
    progress.submittedAt = new Date();

    // Notify SV2
    if (thesis.secondStudentId?.userId?._id) {
      await notificationService.createNotification({
        recipientId: thesis.secondStudentId.userId._id,
        type: "THESIS_PROGRESS",
        title: "Yêu cầu xác nhận nhật ký khóa luận",
        message: `Sinh viên ${student.userId?.fullName || student.studentCode} đã gửi nhật ký Tuần ${progress.weekNumber}. Vui lòng kiểm tra và xác nhận.`,
        referenceId: progress._id,
        referenceModel: "ThesisProgress",
        link: "/student/thesis/progress",
      });
    }
  } else {
    progress.status = "SUBMITTED";
    progress.student2Status = "NOT_APPLICABLE";
    progress.submittedAt = new Date();

    // Notify Supervisor
    if (thesis.supervisorId?.userId?._id) {
      await notificationService.createNotification({
        recipientId: thesis.supervisorId.userId._id,
        type: "THESIS_PROGRESS",
        title: "Nhật ký khóa luận mới từ sinh viên",
        message: `Sinh viên ${student.userId?.fullName || student.studentCode} đã nộp nhật ký Tuần ${progress.weekNumber}: "${progress.title}".`,
        referenceId: progress._id,
        referenceModel: "ThesisProgress",
        link: "/lecturer/theses/progress",
      });
    }
  }

  await progress.save();
  return sanitizeProgressDocForStudent(progress);
};

// ====================
// 6. Lecturer: Get Supervised Theses & Progress Reports (Only Confirmed / Submitted)
// ====================
const getSupervisedThesesProgress = async (userId, academicTermId) => {
  const lecturer = await Lecturer.findOne({ userId }).populate("userId");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const scope = await resolveTargetTerm(academicTermId);
  const query = {
    supervisorId: lecturer._id,
    academicTermId: scope.termId,
    status: { $in: ALLOWED_THESIS_STATUSES_FOR_PROGRESS },
  };

  const theses = await Thesis.find(query)
    .sort({ createdAt: -1 })
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "supervisorId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("academicTermId")
    .lean();

  const results = await Promise.all(
    theses.map(async (t) => {
      // Supervisor can ONLY see reports that are SUBMITTED, REVIEWING, APPROVED, or REJECTED
      const progressReports = await ThesisProgress.find({
        thesisId: t._id,
        status: { $in: ["SUBMITTED", "REVIEWING", "APPROVED", "REJECTED"] },
      })
        .sort({ weekNumber: 1, submittedAt: -1, createdAt: -1 })
        .populate({
          path: "studentId",
          populate: { path: "userId", select: "fullName email" },
        })
        .populate({
          path: "secondStudentId",
          populate: { path: "userId", select: "fullName email" },
        })
        .lean();

      // Ensure start & end dates automatically derived:
      // Start: GVHD explicit date -> Academic Term startDate -> fallback
      // End: GVHD explicit date -> Academic Term endDate -> fallback
      const term = t.academicTermId;
      const startDate =
        t.startDate ||
        (term?.startDate ? term.startDate : null) ||
        t.approvedAt ||
        t.acceptedAt ||
        t.assignedAt ||
        t.createdAt ||
        new Date();

      const endDate =
        t.endDate ||
        (term?.endDate ? term.endDate : null) ||
        (() => {
          const d = new Date(startDate);
          d.setDate(d.getDate() + 70);
          return d;
        })();

      const weeks = calculateWeeks(startDate, endDate);

      return {
        ...t,
        startDate,
        endDate,
        weeks,
        progressReports,
        stats: {
          total: progressReports.length,
          pending: progressReports.filter((p) =>
            ["SUBMITTED", "REVIEWING"].includes(p.status),
          ).length,
          approved: progressReports.filter((p) => p.status === "APPROVED").length,
          rejected: progressReports.filter((p) => p.status === "REJECTED").length,
          latestCompletion: progressReports[progressReports.length - 1]?.completionPercentage || 0,
        },
      };
    }),
  );

  return {
    lecturer,
    theses: results,
  };
};

// ====================
// 7. Lecturer Reviews / Grades / Approves / Rejects Progress
// ====================
const reviewProgress = async (
  progressId,
  {
    lecturerScore = null,
    lecturerComment = null,
    status,
    userId,
    userRole,
  },
) => {
  const progress = await ThesisProgress.findById(progressId).populate("thesisId");
  if (!progress) {
    throw new AppError("Không tìm thấy nhật ký tiến độ khóa luận", 404);
  }

  const thesis = progress.thesisId;
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài tương ứng với nhật ký này", 404);
  }

  if (!ALLOWED_THESIS_STATUSES_FOR_PROGRESS.includes(thesis.status)) {
    throw new AppError(`Đề tài đang ở trạng thái "${thesis.status}", không thể đánh giá nhật ký`, 400);
  }

  await assertDocTermWritable(thesis, "đánh giá nhật ký khóa luận");

  // Check Lecturer Access (must be supervisor, TBM, or ADMIN)
  if (userRole !== "TBM" && userRole !== "ADMIN") {
    const lecturer = await Lecturer.findOne({ userId });
    if (!lecturer || thesis.supervisorId.toString() !== lecturer._id.toString()) {
      throw new AppError(
        "Bạn không có quyền đánh giá tiến độ của đề tài do giảng viên khác hướng dẫn",
        403,
      );
    }
  }

  const finalStatus = status || "APPROVED";
  // Validate Review Status
  if (!["REVIEWING", "APPROVED", "REJECTED"].includes(finalStatus)) {
    throw new AppError("Trạng thái đánh giá phải là REVIEWING, APPROVED hoặc REJECTED", 400);
  }

  // Reject MUST have comment
  if (status === "REJECTED" && (!lecturerComment || !lecturerComment.trim())) {
    throw new AppError("Vui lòng cung cấp nhận xét/lý do khi yêu cầu chỉnh sửa nhật ký", 400);
  }

  // Validate Score if provided
  if (lecturerScore !== null && lecturerScore !== undefined && lecturerScore !== "") {
    const numScore = Number(lecturerScore);
    if (isNaN(numScore) || numScore < 0 || numScore > 10) {
      throw new AppError("Điểm đánh giá phải từ 0 đến 10", 400);
    }
    progress.lecturerScore = numScore;
  }

  progress.status = finalStatus;
  progress.lecturerComment = lecturerComment ? lecturerComment.trim() : null;
  progress.reviewedAt = new Date();
  await progress.save();

  // Notify Students (SV1 and SV2)
  const studentsToNotify = [progress.studentId, progress.secondStudentId].filter(Boolean);
  for (const sId of studentsToNotify) {
    const s = await Student.findById(sId).populate("userId");
    if (s?.userId?._id) {
      await notificationService.createNotification({
        recipientId: s.userId._id,
        type: "THESIS_PROGRESS",
        title: status === "APPROVED" ? "Nhật ký khóa luận đã được phê duyệt" : status === "REJECTED" ? "Nhật ký khóa luận cần chỉnh sửa" : "Nhật ký khóa luận đang được đánh giá",
        message: status === "APPROVED"
          ? `Nhật ký Tuần ${progress.weekNumber} ("${progress.title}") đã được GVHD phê duyệt${progress.lecturerComment ? `: "${progress.lecturerComment}"` : "."}`
          : status === "REJECTED"
          ? `Nhật ký Tuần ${progress.weekNumber} ("${progress.title}") cần chỉnh sửa theo nhận xét của GVHD: ${progress.lecturerComment || "Chưa đạt yêu cầu"}.`
          : `Nhật ký Tuần ${progress.weekNumber} ("${progress.title}") đang được GVHD xem xét.`,
        referenceId: progress._id,
        referenceModel: "ThesisProgress",
        link: "/student/thesis/progress",
      });
    }
  }

  return await ThesisProgress.findById(progress._id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email" },
    })
    .populate("thesisId");
};

// ====================
// 8. Get Progress By Thesis ID (Detail lookup)
// ====================
const getProgressByThesis = async (thesisId, requestingUser, academicTermId) => {
  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  if (requestingUser?.role === "STUDENT") {
    const student = await Student.findOne({ userId: requestingUser.userId }).select("_id").lean();
    const s1Id = thesis.studentId?.toString();
    const s2Id = thesis.secondStudentId?.toString();
    if (!student || (String(student._id) !== s1Id && String(student._id) !== s2Id)) {
      throw new AppError("Bạn không có quyền xem tiến độ của đề tài khóa luận này.", 403);
    }
    const activeScope = await resolveStudentActiveTerm(academicTermId, { required: true });
    if (!sameTerm(thesis.academicTermId, activeScope.termId)) {
      throw new AppError("Bạn chỉ được phép truy cập dữ liệu của học kỳ hiện tại.", 403, "TERM_ACCESS_DENIED");
    }
  } else if (requestingUser?.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId: requestingUser.userId }).select("_id").lean();
    const lecIdStr = lecturer?._id?.toString();
    const isSup = lecIdStr && thesis.supervisorId?.toString() === lecIdStr;
    const isRev1 = lecIdStr && thesis.reviewer1Id?.toString() === lecIdStr;
    const isRev2 = lecIdStr && thesis.reviewer2Id?.toString() === lecIdStr;
    const inReviewers =
      lecIdStr &&
      Array.isArray(thesis.reviewers) &&
      thesis.reviewers.some((r) => (r.lecturerId?.toString() || r.lecturerId?._id?.toString()) === lecIdStr);
    let inCouncil = false;
    if (lecIdStr && !isSup && !isRev1 && !isRev2 && !inReviewers && thesis.councilId) {
      const councilDoc = await Council.findById(thesis.councilId).select("lecturers").lean();
      if (councilDoc && Array.isArray(councilDoc.lecturers)) {
        inCouncil = councilDoc.lecturers.some(
          (m) => (m.lecturerId?.toString() || m.lecturerId?._id?.toString()) === lecIdStr
        );
      }
    }
    if (!isSup && !isRev1 && !isRev2 && !inReviewers && !inCouncil) {
      throw new AppError("Bạn không được phân công vào đề tài khóa luận này.", 403);
    }
    if (academicTermId) {
      const scope = await resolveTargetTerm(academicTermId, { userRole: requestingUser.role });
      if (!sameTerm(thesis.academicTermId, scope.termId)) return [];
    }
  } else if (academicTermId) {
    const scope = await resolveTargetTerm(academicTermId, { userRole: requestingUser?.role });
    if (!sameTerm(thesis.academicTermId, scope.termId)) return [];
  }

  // If caller is LECTURER, do not return progress if thesis hasn't been approved yet
  if (requestingUser?.role === "LECTURER") {
    if (["WAITING_FOR_STUDENT2_CONFIRMATION", "WAITING_FOR_SUPERVISOR_REQUEST", "PENDING_SUPERVISOR_APPROVAL", "PENDING_SUPERVISOR_ACCEPTANCE", "PENDING_TBM_APPROVAL"].includes(thesis.status)) {
      return [];
    }
  }

  const query = { thesisId };
  if (requestingUser?.role === "LECTURER") {
    query.status = { $in: ["SUBMITTED", "REVIEWING", "APPROVED", "REJECTED"] };
  }

  const progress = await ThesisProgress.find(query)
    .populate("thesisId")
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .sort({ weekNumber: 1, submittedAt: -1, createdAt: -1 });

  if (requestingUser?.role === "STUDENT") {
    return progress.map(sanitizeProgressDocForStudent);
  }
  return progress;
};

// ====================
// 9. Update Thesis Timeline (Start & End Date)
// ====================
const updateThesisTimeline = async (thesisId, { startDate, endDate }, requestingUser = null) => {
  if (!startDate || !endDate) {
    throw new AppError("Ngày bắt đầu và ngày kết thúc là bắt buộc", 400);
  }
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || start >= end) {
    throw new AppError("Ngày kết thúc phải sau ngày bắt đầu", 400);
  }

  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  if (requestingUser?.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId: requestingUser.userId }).select("_id").lean();
    if (!lecturer || thesis.supervisorId?.toString() !== lecturer._id.toString()) {
      throw new AppError("Chỉ giảng viên hướng dẫn của đề tài này mới có quyền cập nhật mốc thời gian.", 403);
    }
  }

  await assertDocTermWritable(thesis, "cập nhật thời gian thực hiện khóa luận");

  thesis.startDate = start;
  thesis.endDate = end;
  await thesis.save();

  return thesis;
};

export default {
  createProgress,
  updateProgress,
  confirmProgressByStudent2,
  getMyThesisProgress,
  submitDraftProgress,
  getSupervisedThesesProgress,
  reviewProgress,
  getProgressByThesis,
  updateThesisTimeline,
};

