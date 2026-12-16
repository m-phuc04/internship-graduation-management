import mongoose from "mongoose";
import Thesis from "../models/Thesis.js";
import ThesisTopic from "../models/ThesisTopic.js";
import ThesisEvaluationCriteria from "../models/ThesisEvaluationCriteria.js";
import ThesisGradingPeriod from "../models/ThesisGradingPeriod.js";
import Council from "../models/Council.js";
import Student from "../models/Student.js";
import Lecturer from "../models/Lecturer.js";
import User from "../models/User.js";
import Permission from "../models/Permission.js";
import AcademicTerm from "../models/AcademicTerm.js";
import Log from "../models/Log.js";
import academicTermService from "./academicTermService.js";
import notificationService from "./notificationService.js";
import AppError from "../utils/AppError.js";
import { escapeRegex } from "../utils/regexUtils.js";
import {
  resolveTargetTerm,
  resolveStudentActiveTerm,
  termFilter,
  assertTermIsWritable,
  assertDocTermWritable,
  sameTerm,
} from "../utils/termGuard.js";
import { checkThesisEligibility, THESIS_PASS_SCORE } from "./eligibilityService.js";
import {
  sanitizeThesisForStudent,
  sanitizeEligibilityForStudent,
} from "../utils/scoreSanitizer.js";
import {
  assertThesisEditableByStudent,
  isThesisReadOnlyForStudent,
} from "../utils/activityLockGuard.js";
import { formatTopicTitle } from "../utils/textUtils.js";
import { normalizeStartBoundaryVN, normalizeEndBoundaryVN } from "../utils/vnDateUtils.js";
import { logActivity } from "./logService.js";
import {
  AUTO_FAIL_WINDOW_MS,
  assertThesisNotLockedByOldTerm,
  evaluateStudentThreeScoreColumns,
} from "./thesisAutoFailService.js";

// ====================
// Active Thesis Statuses
// ====================
export const ACTIVE_THESIS_STATUSES = [
  "WAITING_FOR_STUDENT2_CONFIRMATION",
  "WAITING_FOR_SUPERVISOR_REQUEST",
  "PENDING_SUPERVISOR_APPROVAL",
  "PENDING_TBM_APPROVAL",
  "PENDING_SUPERVISOR_ACCEPTANCE",
  "APPROVED",
  "ASSIGNED_REVIEWERS",
  "IN_PROGRESS",
  "SUBMITTED",
  "GRADED",
  "COMPLETED",
];

// ====================
// Check 60-Minute Expiration for Group Registration Waiting Phase
// ====================
export const isThesisExpired = (thesis) => {
  if (!thesis) return false;
  const WAITING_STATUSES = [
    "WAITING_FOR_STUDENT2_CONFIRMATION",
    "WAITING_FOR_SUPERVISOR_REQUEST",
  ];
  if (!WAITING_STATUSES.includes(thesis.status)) {
    return false;
  }
  const now = Date.now();
  if (thesis.expiresAt) {
    return new Date(thesis.expiresAt).getTime() <= now;
  }
  if (thesis.createdAt) {
    return new Date(thesis.createdAt).getTime() + 60 * 60 * 1000 <= now;
  }
  return false;
};

export const getExpiredThesisFilter = (now = new Date()) => {
  const sixtyMinutesAgo = new Date(now.getTime() - 60 * 60 * 1000);
  return {
    status: {
      $in: [
        "WAITING_FOR_STUDENT2_CONFIRMATION",
        "WAITING_FOR_SUPERVISOR_REQUEST",
      ],
    },
    $or: [
      { expiresAt: { $ne: null, $lte: now } },
      {
        $and: [
          { $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }] },
          { createdAt: { $lte: sixtyMinutesAgo } },
        ],
      },
    ],
  };
};

// ====================
// Validate KLTN Registration Window & Lock Status
// ====================
export const validateThesisRegistrationWindow = (activeTerm, checkDate = new Date()) => {
  if (!activeTerm) {
    throw new AppError("Hiện tại không có học kỳ nào đang mở cổng đăng ký KLTN.", 400);
  }
  if (activeTerm.status === "CLOSED") {
    throw new AppError(`Học kỳ ${activeTerm.code || activeTerm.name} đã kết thúc/đóng. Không thể đăng ký đề tài mới.`, 400);
  }
  const thesisCfg = activeTerm.thesis || {};

  if (thesisCfg.isRegistrationLocked) {
    throw new AppError("Cổng đăng ký KLTN hiện đang bị khóa bởi Trưởng Bộ Môn.", 400);
  }

  const now = checkDate instanceof Date ? checkDate : new Date(checkDate);

  if (thesisCfg.registrationStart) {
    const start = normalizeStartBoundaryVN(thesisCfg.registrationStart);
    if (start && now < start) {
      throw new AppError("Chưa đến thời gian mở cổng đăng ký Khóa luận Tốt nghiệp cho học kỳ này.", 400);
    }
  }

  if (thesisCfg.registrationEnd) {
    const end = normalizeEndBoundaryVN(thesisCfg.registrationEnd);
    if (end && now > end) {
      throw new AppError("Đã hết thời gian đăng ký Khóa luận Tốt nghiệp cho học kỳ này.", 400);
    }
  }
};

// ====================
// Student Registers Thesis (1 SV or 2 SV)
// ====================
const createThesis = async ({
  userId,
  studentId,
  studentCount = 1,
  secondStudentId = null,
  secondStudentCode = null,
  thesisTitle,
  supervisorId,
  description = null,
  objectives = null,
  expectedResults = null,
  academicTermId = null,
  fields = [],
}) => {
  // 1. Identify SV1
  let student1 = null;
  if (userId) {
    student1 = await Student.findOne({ userId }).populate("userId");
  } else if (studentId) {
    student1 = await Student.findById(studentId).populate("userId");
  }

  if (!student1) {
    throw new AppError("Không tìm thấy thông tin sinh viên đăng ký", 404);
  }

  // 2. Bắt buộc xác định học kỳ ACTIVE cho sinh viên (từ chối nếu gửi học kỳ không ACTIVE)
  const termScope = await resolveStudentActiveTerm(academicTermId, { required: true });
  const activeTerm = termScope.term;

  // Validate Registration Window & Lock Status
  validateThesisRegistrationWindow(activeTerm);

  // 3. Kiểm tra điều kiện đăng ký KLTN của SV1 xuyên suốt lịch sử học kỳ (nguồn chân lý Backend)
  const sv1Eligibility = await checkThesisEligibility(student1._id, activeTerm._id);
  if (!sv1Eligibility.canRegister) {
    throw new AppError(
      sv1Eligibility.reason ||
        `Sinh viên ${student1.userId?.fullName || student1.studentCode} không đủ điều kiện đăng ký Khóa luận tốt nghiệp.`,
      409,
      sv1Eligibility.code || "THESIS_NOT_ELIGIBLE",
    );
  }

  // 4. Handle 2-Student Group Registration
  let student2 = null;
  const isTwoStudents = Number(studentCount) === 2;

  if (isTwoStudents) {
    if (secondStudentId) {
      student2 = await Student.findById(secondStudentId).populate("userId");
    } else if (secondStudentCode) {
      student2 = await Student.findOne({
        studentCode: secondStudentCode.trim().toUpperCase(),
      }).populate("userId");
    }

    if (!student2) {
      throw new AppError("Không tìm thấy sinh viên thứ hai với thông tin đã nhập", 404);
    }

    // Check SV2 != SV1
    if (student2._id.toString() === student1._id.toString()) {
      throw new AppError("Sinh viên 2 không được trùng với Sinh viên 1", 400);
    }

    // Kiểm tra điều kiện đăng ký KLTN của SV2 xuyên suốt lịch sử học kỳ (không tiết lộ điểm cá nhân)
    const sv2Eligibility = await checkThesisEligibility(student2._id, activeTerm._id);
    if (!sv2Eligibility.canRegister) {
      const sv2Label = student2.userId?.fullName || student2.studentCode;
      let sv2Msg = `Sinh viên thứ hai (${sv2Label}) không đủ điều kiện tham gia nhóm KLTN.`;
      if (sv2Eligibility.status === "PASSED") {
        sv2Msg = `Sinh viên thứ hai (${sv2Label}) đã hoàn thành và đạt Khóa luận tốt nghiệp ở học kỳ trước, không thể tham gia nhóm mới.`;
      } else if (sv2Eligibility.status === "PENDING_PREVIOUS_RESULT") {
        sv2Msg = `Sinh viên thứ hai (${sv2Label}) còn hồ sơ Khóa luận tốt nghiệp ở học kỳ trước chưa có kết quả cuối cùng, không thể tham gia nhóm mới.`;
      } else if (sv2Eligibility.status === "ACTIVE_IN_TERM") {
        sv2Msg = `Sinh viên thứ hai (${sv2Label}) đã tham gia một đề tài khóa luận khác trong học kỳ ${activeTerm.code}.`;
      }
      throw new AppError(sv2Msg, 409, sv2Eligibility.code || "THESIS_NOT_ELIGIBLE");
    }
  }

  // 5. Validate Thesis Title
  if (!thesisTitle || !thesisTitle.trim()) {
    throw new AppError("Tên đề tài khóa luận là bắt buộc", 400);
  }

  // 6. Validate Supervisor (Lecturer)
  if (!supervisorId) {
    throw new AppError("Giảng viên hướng dẫn là bắt buộc", 400);
  }

  const supervisor = await Lecturer.findById(supervisorId).populate("userId");
  if (!supervisor) {
    throw new AppError("Không tìm thấy giảng viên hướng dẫn được chọn", 404);
  }

  if (supervisor.isAvailable === false) {
    throw new AppError("Giảng viên hiện không mở đợt nhận hướng dẫn khóa luận", 400);
  }

  // Check Lecturer Max Capacity in active term
  const activeSupervisedTheses = await Thesis.find({
    academicTermId: activeTerm._id,
    supervisorId: supervisor._id,
    status: {
      $in: [
        "PENDING_SUPERVISOR_APPROVAL",
        "PENDING_TBM_APPROVAL",
        "PENDING_SUPERVISOR_ACCEPTANCE",
        "APPROVED",
        "ASSIGNED_REVIEWERS",
        "IN_PROGRESS",
      ],
    },
  }).select("secondStudentId");

  let currentSupervisedStudents = 0;
  activeSupervisedTheses.forEach((t) => {
    currentSupervisedStudents += t.secondStudentId ? 2 : 1;
  });

  const newStudentsCount = isTwoStudents ? 2 : 1;
  const maxCapacity = supervisor.maxSupervisedStudents ?? supervisor.maxStudents ?? 5;

  if (currentSupervisedStudents + newStudentsCount > maxCapacity) {
    throw new AppError(
      "Giảng viên đã đạt số lượng sinh viên hướng dẫn tối đa trong học kỳ này.",
      400,
    );
  }

  // 7. Create Thesis Record (bound to activeTerm)
  const isPendingSv2 = isTwoStudents && student2;
  const initialStatus = isPendingSv2 ? "WAITING_FOR_STUDENT2_CONFIRMATION" : "PENDING_SUPERVISOR_APPROVAL";
  const student2Status = isPendingSv2 ? "PENDING" : null;
  const expiresAt = isPendingSv2 ? new Date(Date.now() + 60 * 60 * 1000) : null;

  const thesis = await Thesis.create({
    expiresAt,
    academicTermId: activeTerm._id,
    studentId: student1._id,
    secondStudentId: isTwoStudents ? student2._id : null,
    studentCount: isTwoStudents ? 2 : 1,
    student2Status,
    thesisTitle: formatTopicTitle(thesisTitle),
    supervisorId: supervisor._id,
    description: description ? description.trim() : null,
    objectives: objectives ? objectives.trim() : null,
    status: initialStatus,
    submittedAt: isPendingSv2 ? null : new Date(),
    startDate: activeTerm.startDate || null,
    endDate: activeTerm.endDate || null,
  });

  // 8. Update student flags
  student1.thesisRegistered = true;
  await student1.save();

  if (student2) {
    student2.thesisRegistered = true;
    await student2.save();
  }

  const sv1Name = student1.userId?.fullName || student1.studentCode;
  const sv1Code = student1.studentCode;

  if (isPendingSv2) {
    // Send Notification to SV2 ONLY
    if (student2.userId?._id) {
      await notificationService.createNotification({
        recipientId: student2.userId._id,
        type: "THESIS",
        title: "Lời mời tham gia nhóm Khóa luận tốt nghiệp",
        message: `Sinh viên ${sv1Name} (${sv1Code}) đã mời bạn tham gia nhóm làm đề tài Khóa luận: "${thesisTitle.trim()}". Vui lòng vào hệ thống để xác nhận hoặc từ chối.`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/student/thesis",
      });
    }
  } else {
    // Trigger Notification to Supervisor ONLY for 1-student registration
    const messageContent = `Sinh viên ${sv1Name} (${sv1Code}) vừa nộp đề tài: "${thesisTitle.trim()}". Vui lòng xem và duyệt đề tài.`;
    const supervisorRecipientId = supervisor.userId?._id || supervisor.userId;
    if (supervisorRecipientId) {
      await notificationService.createNotification({
        recipientId: supervisorRecipientId,
        type: "THESIS",
        title: "Đề tài khóa luận mới cần duyệt",
        message: messageContent,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/lecturer/theses",
      });
    }
  }

  // Return populated thesis
  return await Thesis.findById(thesis._id)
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
    });
};

// ====================
// Student Lookup by MSSV (for Group Partner Selection)
// ====================
const lookupStudentByCode = async (
  studentCode,
  requestingUserId = null,
  academicTermId = null,
  userRole = null,
) => {
  const scope = await resolveTargetTerm(academicTermId, { userRole });
  if (!studentCode || !studentCode.trim()) {
    throw new AppError("Vui lòng cung cấp mã số sinh viên (MSSV)", 400);
  }

  const student = await Student.findOne({
    studentCode: studentCode.trim().toUpperCase(),
  }).populate("userId", "fullName email phone");

  if (!student) {
    throw new AppError(`Không tìm thấy sinh viên với MSSV "${studentCode}"`, 404);
  }

  let isSelf = false;
  if (requestingUserId && student.userId?._id.toString() === requestingUserId.toString()) {
    isSelf = true;
  }

  // Check if student is already in an active thesis in target term
  const activeThesis = await Thesis.findOne({
    ...termFilter(scope),
    $or: [{ studentId: student._id }, { secondStudentId: student._id }],
    status: { $in: ACTIVE_THESIS_STATUSES },
  }).select("thesisTitle status");

  const eligibility = await checkThesisEligibility(student._id, scope.termId);
  let ineligibleReason = null;
  if (!eligibility.canRegister) {
    if (eligibility.status === "PASSED") {
      ineligibleReason = "Sinh viên đã hoàn thành và đạt KLTN ở học kỳ trước.";
    } else if (eligibility.status === "PENDING_PREVIOUS_RESULT") {
      ineligibleReason = "Sinh viên còn hồ sơ KLTN kỳ trước chưa có kết quả cuối cùng.";
    } else if (eligibility.status === "ACTIVE_IN_TERM") {
      ineligibleReason = "Sinh viên đã tham gia đề tài khác trong học kỳ hiện tại.";
    } else {
      ineligibleReason = "Sinh viên hiện không đủ điều kiện tham gia nhóm KLTN.";
    }
  }

  return {
    student: {
      _id: student._id,
      studentCode: student.studentCode,
      fullName: student.userId?.fullName,
      email: student.userId?.email,
      phone: student.userId?.phone,
      className: student.className,
      faculty: student.faculty || "Khoa Công nghệ Thông tin",
      major: student.major || "Công nghệ Thông tin",
      academicYear: student.academicYear,
      gpa: student.gpa,
      creditsAccumulated: student.creditsAccumulated,
      thesisEligible: student.thesisEligible,
    },
    isSelf,
    isInActiveThesis: Boolean(activeThesis || !eligibility.canRegister),
    canJoinThesisGroup: Boolean(eligibility.canRegister),
    eligibilityStatus: eligibility.status,
    ineligibleReason,
    activeThesisTitle: activeThesis?.thesisTitle || null,
    activeThesisStatus: activeThesis?.status || null,
  };
};

// ====================
// Get Available Supervisors (Lecturers with Capacity)
// ====================
const getAvailableSupervisors = async (academicTermId = null, userRole = null) => {
  const scope = await resolveTargetTerm(academicTermId, { userRole });
  const lecturers = await Lecturer.find({ isAvailable: true, isActive: { $ne: false } })
    .populate({
      path: "userId",
      select: "fullName email phone isActive",
    })
    .sort({ lecturerCode: 1 })
    .lean();

  const activeLecturers = lecturers.filter(
    (lec) => lec.userId && lec.userId.isActive !== false && lec.isActive !== false,
  );

  const activeLecturerIds = activeLecturers.map((lec) => lec._id);
  const allActiveTheses =
    activeLecturerIds.length > 0
      ? await Thesis.find({
          ...termFilter(scope),
          supervisorId: { $in: activeLecturerIds },
          status: {
            $in: [
              "PENDING_SUPERVISOR_APPROVAL",
              "PENDING_TBM_APPROVAL",
              "PENDING_SUPERVISOR_ACCEPTANCE",
              "APPROVED",
              "ASSIGNED_REVIEWERS",
              "IN_PROGRESS",
            ],
          },
        })
          .select("supervisorId secondStudentId")
          .lean()
      : [];

  const statsBySupervisor = new Map();
  for (const t of allActiveTheses) {
    const supKey = t.supervisorId?.toString();
    if (!supKey) continue;
    const prev = statsBySupervisor.get(supKey) || { activeCount: 0, studentCount: 0 };
    prev.activeCount += 1;
    prev.studentCount += t.secondStudentId ? 2 : 1;
    statsBySupervisor.set(supKey, prev);
  }

  const results = activeLecturers.map((lec) => {
    const stat = statsBySupervisor.get(lec._id.toString()) || { activeCount: 0, studentCount: 0 };
    const currentSupervisedStudents = stat.studentCount;
    const maxSupervisedStudents = lec.maxSupervisedStudents ?? lec.maxStudents ?? 5;
    const remainingQuota = Math.max(0, maxSupervisedStudents - currentSupervisedStudents);

    return {
      _id: lec._id,
      lecturerCode: lec.lecturerCode,
      fullName: lec.userId?.fullName || "Giảng viên",
      academicTitle: lec.academicTitle || "ThS.",
      specialization: lec.specialization || "Công nghệ Thông tin",
      email: lec.userId?.email,
      phone: lec.userId?.phone,
      activeCount: stat.activeCount,
      currentSupervisedStudents,
      maxSupervisedStudents,
      maxStudents: maxSupervisedStudents,
      remainingQuota,
      isAvailable: currentSupervisedStudents < maxSupervisedStudents,
      displayText: `${lec.academicTitle || "ThS."} ${lec.userId?.fullName} — ${lec.specialization || "CNTT"} (Đang nhận: ${currentSupervisedStudents}/${maxSupervisedStudents} SV)`,
    };
  });

  return results;
};

// ====================
// Get Current Student's Thesis Profile (AcademicTerm-aware)
// ====================
const getMyThesis = async (userId, academicTermId = null) => {
  const scope = await resolveStudentActiveTerm(academicTermId, { required: false });
  const student = await Student.findOne({ userId }).populate("userId");
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  // Auto-cancel any expired thesis for this student in waiting phase (60-minute limit)
  try {
    const expiredStudentThesis = await Thesis.findOne({
      $and: [
        { $or: [{ studentId: student._id }, { secondStudentId: student._id }] },
        getExpiredThesisFilter(),
      ],
    });
    if (expiredStudentThesis) {
      await cancelExpiredThesis(expiredStudentThesis);
    }
  } catch (cleanErr) {
    console.warn("Auto-clean expired thesis on getMyThesis error:", cleanErr.message);
  }

  const eligibility = await checkThesisEligibility(student._id, scope.termId);

  if (scope.empty) {
    return {
      student,
      thesis: null,
      canRegisterNew: false,
      hasPassedThesis: eligibility.status === "PASSED",
      eligibility: sanitizeEligibilityForStudent(eligibility),
    };
  }

  const query = {
    ...termFilter(scope),
    $or: [{ studentId: student._id }, { secondStudentId: student._id }],
  };
  const thesis = await Thesis.findOne(query)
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
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewers.lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "scores.councilLecturerScores.lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "councilId",
      populate: {
        path: "lecturers.lecturerId",
        populate: { path: "userId", select: "fullName email phone avatar" },
      },
    })
    .populate("topicId")
    .populate("academicTermId");

  // Self-heal: if thesis was mistakenly set to REJECTED due to fail grading, normalize to GRADED
  if (
    thesis &&
    thesis.status === "REJECTED" &&
    (thesis.scores?.isStudent1Failed || thesis.scores?.isStudent2Failed || (thesis.scores?.finalScore !== null && thesis.scores?.finalScore !== undefined))
  ) {
    thesis.status = "GRADED";
    await Thesis.updateOne({ _id: thesis._id }, { $set: { status: "GRADED" } });
  }

  const canRegisterNew = Boolean(eligibility.canRegister);
  const isReadOnlyLocked = thesis
    ? isThesisReadOnlyForStudent(thesis, student._id)
    : false;
  const sanitizedThesis = sanitizeThesisForStudent(thesis);
  if (sanitizedThesis) {
    sanitizedThesis.isReadOnlyLocked = isReadOnlyLocked;
  }

  return {
    student,
    thesis: sanitizedThesis,
    canRegisterNew,
    hasPassedThesis: eligibility.status === "PASSED",
    isReadOnlyLocked,
    eligibility: sanitizeEligibilityForStudent(eligibility),
  };
};

// ====================
// Get Thesis By Student ID
// ====================
const getThesisByStudent = async (studentId, academicTermId = null, requestingUser = null) => {
  if (requestingUser?.role === "STUDENT") {
    const me = await Student.findOne({ userId: requestingUser.userId }).select("_id").lean();
    if (!me || String(me._id) !== String(studentId)) {
      throw new AppError("Bạn không có quyền xem thông tin khóa luận của sinh viên khác.", 403);
    }
  }

  const scope = await resolveTargetTerm(academicTermId, { userRole: requestingUser?.role });
  const thesis = await Thesis.findOne({
    ...termFilter(scope),
    $or: [{ studentId }, { secondStudentId: studentId }],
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
    .populate("reviewer1Id")
    .populate("reviewer2Id")
    .populate("academicTermId");

  if (requestingUser?.role === "STUDENT") {
    const sanitized = sanitizeThesisForStudent(thesis);
    if (sanitized) {
      delete sanitized.draftScores;
      delete sanitized.scoreHistory;
    }
    return sanitized;
  }
  return thesis;
};

// ====================
// Get Thesis By Thesis ID (Detail view)
// ====================
const getThesisById = async (id, requestingUser = null) => {
  const thesis = await Thesis.findById(id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone avatar" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email phone avatar" },
    })
    .populate({
      path: "supervisorId",
      populate: { path: "userId", select: "fullName email phone avatar" },
    })
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone avatar" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone avatar" },
    })
    .populate({
      path: "reviewers.lecturerId",
      populate: { path: "userId", select: "fullName email phone avatar" },
    })
    .populate("academicTermId")
    .populate("councilId");

  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  if (requestingUser?.role === "STUDENT") {
    const me = await Student.findOne({ userId: requestingUser.userId }).select("_id").lean();
    const s1Id = thesis.studentId?._id?.toString() || thesis.studentId?.toString();
    const s2Id = thesis.secondStudentId?._id?.toString() || thesis.secondStudentId?.toString();
    if (!me || (String(me._id) !== s1Id && String(me._id) !== s2Id)) {
      throw new AppError("Bạn không có quyền xem thông tin đề tài khóa luận này.", 403);
    }
    const isPublishedForStudent = Boolean(
      thesis.publishedScores?.finalScore ||
        (String(me._id) === s1Id && thesis.studentScoreStatus?.student1?.status === "PUBLISHED") ||
        (String(me._id) === s2Id && thesis.studentScoreStatus?.student2?.status === "PUBLISHED"),
    );
    if (!isPublishedForStudent) {
      await resolveStudentActiveTerm(thesis.academicTermId, { required: true });
    }
  } else if (requestingUser?.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId: requestingUser.userId }).select("_id").lean();
    if (!lecturer) {
      throw new AppError("Bạn không có quyền xem thông tin đề tài khóa luận này.", 403);
    }
    const lecIdStr = lecturer._id.toString();
    const supId = thesis.supervisorId?._id?.toString() || thesis.supervisorId?.toString();
    const rev1Id = thesis.reviewer1Id?._id?.toString() || thesis.reviewer1Id?.toString();
    const rev2Id = thesis.reviewer2Id?._id?.toString() || thesis.reviewer2Id?.toString();
    const inReviewers =
      Array.isArray(thesis.reviewers) &&
      thesis.reviewers.some(
        (r) => (r.lecturerId?._id?.toString() || r.lecturerId?.toString()) === lecIdStr
      );
    const inCouncil =
      Array.isArray(thesis.councilId?.lecturers) &&
      thesis.councilId.lecturers.some(
        (m) => (m.lecturerId?._id?.toString() || m.lecturerId?.toString()) === lecIdStr
      );
    if (lecIdStr !== supId && lecIdStr !== rev1Id && lecIdStr !== rev2Id && !inReviewers && !inCouncil) {
      throw new AppError("Bạn không được phân công vào đề tài khóa luận này.", 403);
    }
  }


  if (
    thesis.status === "REJECTED" &&
    (thesis.scores?.isStudent1Failed || thesis.scores?.isStudent2Failed || (thesis.scores?.finalScore !== null && thesis.scores?.finalScore !== undefined))
  ) {
    thesis.status = "GRADED";
    await Thesis.updateOne({ _id: thesis._id }, { $set: { status: "GRADED" } });
  }

  if (requestingUser?.role === "STUDENT") {
    const sanitized = sanitizeThesisForStudent(thesis);
    if (sanitized) {
      delete sanitized.draftScores;
      delete sanitized.scoreHistory;
    }
    return sanitized;
  }
  return thesis;
};

// ==========================================
// PHASE 9: TBM THESIS MANAGEMENT
// ==========================================

// ====================
// 1. TBM Gets All Theses with Multi-Search & Filter (AcademicTerm-aware)
// ====================
const getAllThesesForTbm = async ({
  page = 1,
  limit = 10,
  search = "",
  status = "",
  academicTermId = "",
}) => {
  const scope = await resolveTargetTerm(academicTermId, {
    allowAll: true,
    userRole: "TBM",
    allowedAllRoles: ["ADMIN", "TBM"],
  });
  const query = { ...termFilter(scope) };

  if (status && status !== "ALL") {
    query.status = status;
  } else {
    query.status = { $ne: "REJECTED" };
  }

  if (search && search.trim()) {
    const term = escapeRegex(search.trim());
    const regex = new RegExp(term, "i");

    // Match students by studentCode or fullName
    const matchingStudents = await Student.find({
      $or: [{ studentCode: regex }],
    }).select("_id");

    const matchingUsers = await Student.find()
      .populate({
        path: "userId",
        match: { fullName: regex },
        select: "_id",
      })
      .then((docs) => docs.filter((d) => d.userId).map((d) => d._id));

    const allStudentIds = [
      ...matchingStudents.map((s) => s._id),
      ...matchingUsers,
    ];

    // Match lecturers by code or name
    const matchingLecs = await Lecturer.find({
      $or: [{ lecturerCode: regex }],
    }).select("_id");

    const matchingLecUsers = await Lecturer.find()
      .populate({
        path: "userId",
        match: { fullName: regex },
        select: "_id",
      })
      .then((docs) => docs.filter((d) => d.userId).map((d) => d._id));

    const allLecturerIds = [
      ...matchingLecs.map((l) => l._id),
      ...matchingLecUsers,
    ];

    const searchOrConditions = [
      { thesisTitle: regex },
      { studentId: { $in: allStudentIds } },
      { secondStudentId: { $in: allStudentIds } },
      { supervisorId: { $in: allLecturerIds } },
      { reviewer1Id: { $in: allLecturerIds } },
      { reviewer2Id: { $in: allLecturerIds } },
    ];

    if (query.$or) {
      query.$and = [{ $or: query.$or }, { $or: searchOrConditions }];
      delete query.$or;
    } else {
      query.$or = searchOrConditions;
    }
  }

  const skip = (Number(page) - 1) * Number(limit);
  const statQuery = { ...termFilter(scope) };

  const [theses, total, counts] = await Promise.all([
    Thesis.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(limit))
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
      .populate({
        path: "reviewer1Id",
        populate: { path: "userId", select: "fullName email phone" },
      })
      .populate({
        path: "reviewer2Id",
        populate: { path: "userId", select: "fullName email phone" },
      })
      .populate({
        path: "reviewers.lecturerId",
        populate: { path: "userId", select: "fullName email phone" },
      })
      .populate("assignedBy", "fullName email")
      .populate("academicTermId")
      .populate("councilId")
      .lean(),

    Thesis.countDocuments(query),

    Promise.all([
      Thesis.countDocuments(statQuery),
      Thesis.countDocuments({ ...statQuery, status: "PENDING_TBM_APPROVAL" }),
      Thesis.countDocuments({ ...statQuery, status: "APPROVED" }),
      Thesis.countDocuments({ ...statQuery, status: "ASSIGNED_REVIEWERS" }),
      Thesis.countDocuments({ ...statQuery, status: "IN_PROGRESS" }),
      Thesis.countDocuments({ ...statQuery, status: "SUBMITTED" }),
      Thesis.countDocuments({ ...statQuery, status: "GRADED" }),
      Thesis.countDocuments({ ...statQuery, status: "REJECTED" }),
      Thesis.countDocuments({ ...statQuery, status: "COMPLETED" }),
    ]),
  ]);

  return {
    data: theses,
    stats: {
      total: counts[0],
      pendingCount: counts[1],
      approvedCount: counts[2],
      assignedReviewersCount: counts[3],
      inProgressCount: counts[4],
      submittedCount: counts[5],
      gradedCount: counts[6],
      rejectedCount: counts[7],
      completedCount: counts[8],
    },
    pagination: {
      total,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(total / Number(limit)) || 1,
    },
  };
};

// ====================
// 2. TBM Approves Thesis
// ====================
const approveThesis = async (thesisId, { supervisorId = null, tbmUserId }) => {
  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }



  if (thesis.status === "COMPLETED") {
    throw new AppError("Khóa luận đã hoàn thành và không thể phê duyệt lại.", 400);
  }

  if (thesis.status === "REJECTED") {
    throw new AppError("Đề tài đã bị từ chối, không thể phê duyệt.", 400);
  }

  // If TBM changes supervisor on approval
  if (supervisorId) {
    const supervisor = await Lecturer.findById(supervisorId);
    if (!supervisor) {
      throw new AppError("Không tìm thấy giảng viên hướng dẫn", 404);
    }
    thesis.supervisorId = supervisor._id;
  }

  thesis.status = "APPROVED";
  thesis.approvedAt = new Date();
  thesis.assignedBy = tbmUserId || null;
  thesis.markModified('scores');
  await thesis.save();

  const populated = await Thesis.findById(thesis._id)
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
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone" },
    });

  // Notify Students
  if (populated.studentId?.userId?._id) {
    await notificationService.createNotification({
      recipientId: populated.studentId.userId._id,
      type: "THESIS",
      title: "Đề tài Khóa luận đã được phê duyệt",
      message: `Đề tài "${populated.thesisTitle}" của bạn đã được Trưởng Bộ Môn phê duyệt.`,
      referenceId: populated._id,
      referenceModel: "Thesis",
      link: "/student/thesis",
    });
  }
  if (populated.secondStudentId?.userId?._id) {
    await notificationService.createNotification({
      recipientId: populated.secondStudentId.userId._id,
      type: "THESIS",
      title: "Đề tài Khóa luận đã được phê duyệt",
      message: `Đề tài "${populated.thesisTitle}" của nhóm bạn đã được Trưởng Bộ Môn phê duyệt.`,
      referenceId: populated._id,
      referenceModel: "Thesis",
      link: "/student/thesis",
    });
  }

  return populated;
};

// ====================
// 3. TBM Rejects / Cancels Thesis
// ====================
const rejectThesis = async (thesisId, { reason = null, tbmUserId = null }) => {
  const thesis = await Thesis.findById(thesisId).populate("studentId secondStudentId supervisorId");
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }


  if (thesis.status === "COMPLETED") {
    throw new AppError("Khóa luận đã hoàn thành và không thể hủy / từ chối.", 400);
  }

  if (thesis.status === "REJECTED") {
    throw new AppError("Đề tài này đã bị hủy / từ chối trước đó.", 400);
  }

  const cancelReason = reason && reason.trim() ? reason.trim() : "Trưởng Bộ Môn đã hủy / từ chối đề tài";

  thesis.status = "REJECTED";
  thesis.rejectionReason = cancelReason;
  thesis.rejectedAt = new Date();
  thesis.assignedBy = tbmUserId || null;
  await thesis.save();

  // If thesis was created from a ThesisTopic, release the FIFO slot atomically
  if (thesis.topicId) {
    await ThesisTopic.updateOne(
      { _id: thesis.topicId },
      {
        $inc: { currentGroups: -1 },
        $pull: {
          registeredGroups: {
            $or: [
              { thesisId: thesis._id },
              { studentId: thesis.studentId?._id || thesis.studentId },
            ],
          },
        },
      }
    );
    await ThesisTopic.updateOne(
      { _id: thesis.topicId, currentGroups: { $lt: 0 } },
      { $set: { currentGroups: 0 } }
    );
  }

  // Reset student registration flag so students can re-register
  if (thesis.studentId) {
    await Student.findByIdAndUpdate(thesis.studentId._id || thesis.studentId, { thesisRegistered: false });
  }
  if (thesis.secondStudentId) {
    await Student.findByIdAndUpdate(thesis.secondStudentId._id || thesis.secondStudentId, { thesisRegistered: false });
  }

  // Notify SV1
  const s1 = thesis.studentId?.userId ? thesis.studentId : await Student.findById(thesis.studentId).populate("userId");
  if (s1?.userId?._id || s1?.userId) {
    await notificationService.createNotification({
      recipientId: s1.userId._id || s1.userId,
      type: "THESIS",
      title: "Đề tài Khóa luận đã bị hủy / từ chối",
      message: `Đề tài "${thesis.thesisTitle}" đã bị hủy / từ chối bởi Trưởng Bộ Môn: ${cancelReason}. Bạn có thể đăng ký lại đề tài khác.`,
      referenceId: thesis._id,
      referenceModel: "Thesis",
      link: "/student/thesis",
    });
  }

  // Notify SV2
  if (thesis.secondStudentId) {
    const s2 = thesis.secondStudentId?.userId ? thesis.secondStudentId : await Student.findById(thesis.secondStudentId).populate("userId");
    if (s2?.userId?._id || s2?.userId) {
      await notificationService.createNotification({
        recipientId: s2.userId._id || s2.userId,
        type: "THESIS",
        title: "Đề tài Khóa luận đã bị hủy / từ chối",
        message: `Đề tài "${thesis.thesisTitle}" đã bị hủy / từ chối bởi Trưởng Bộ Môn: ${cancelReason}. Bạn có thể đăng ký lại đề tài khác.`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/student/thesis",
      });
    }
  }

  // Notify Supervisor
  const supervisorRecipientId = thesis.supervisorId?.userId?._id || thesis.supervisorId?.userId;
  if (supervisorRecipientId) {
    await notificationService.createNotification({
      recipientId: supervisorRecipientId,
      type: "THESIS",
      title: "Đề tài Khóa luận đã bị hủy bởi Trưởng Bộ Môn",
      message: `Đề tài "${thesis.thesisTitle}" do bạn hướng dẫn đã bị hủy / từ chối bởi Trưởng Bộ Môn. Lý do: ${cancelReason}.`,
      referenceId: thesis._id,
      referenceModel: "Thesis",
      link: "/lecturer/theses",
    });
  }

  return thesis;
};

// ====================
// 4. TBM Assigns / Changes Supervisor
// ====================
const assignSupervisor = async (thesisId, { supervisorId, tbmUserId }) => {
  if (!supervisorId) {
    throw new AppError("Vui lòng chọn giảng viên hướng dẫn", 400);
  }

  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  await assertDocTermWritable(thesis, "phân công giảng viên hướng dẫn");



  if (thesis.status === "COMPLETED") {
    throw new AppError("Khóa luận đã hoàn thành và không thể thay đổi giảng viên hướng dẫn.", 400);
  }

  if (thesis.status === "REJECTED") {
    throw new AppError("Đề tài đã bị từ chối, không thể phân công giảng viên hướng dẫn.", 400);
  }

  const supervisor = await Lecturer.findById(supervisorId).populate("userId");
  if (!supervisor) {
    throw new AppError("Không tìm thấy giảng viên hướng dẫn", 404);
  }

  if (supervisor.isActive === false || supervisor.userId?.isActive === false) {
    throw new AppError("Giảng viên này đã bị vô hiệu hóa, không thể phân công", 400);
  }

  // Check Lecturer Max Capacity (Number of Students) CHỈ trong học kỳ của đề tài này
  const activeTheses = await Thesis.find({
    supervisorId: supervisor._id,
    academicTermId: thesis.academicTermId,
    _id: { $ne: thesis._id },
    status: {
      $in: [
        "PENDING_SUPERVISOR_APPROVAL",
        "PENDING_TBM_APPROVAL",
        "PENDING_SUPERVISOR_ACCEPTANCE",
        "APPROVED",
        "ASSIGNED_REVIEWERS",
        "IN_PROGRESS",
      ],
    },
  }).select("secondStudentId");

  let currentSupervisedCount = 0;
  activeTheses.forEach((t) => {
    currentSupervisedCount += t.secondStudentId ? 2 : 1;
  });
  const newStudents = thesis.secondStudentId ? 2 : 1;
  const maxCapacity = supervisor.maxSupervisedStudents ?? supervisor.maxStudents ?? 5;
  if (currentSupervisedCount + newStudents > maxCapacity) {
    throw new AppError("Giảng viên đã đạt số lượng sinh viên hướng dẫn tối đa.", 400);
  }

  // Supervisor cannot be Reviewer
  if (
    (thesis.reviewer1Id && thesis.reviewer1Id.toString() === supervisor._id.toString()) ||
    (thesis.reviewer2Id && thesis.reviewer2Id.toString() === supervisor._id.toString())
  ) {
    throw new AppError("Giảng viên hướng dẫn không được trùng với Giảng viên phản biện", 400);
  }

  thesis.supervisorId = supervisor._id;
  thesis.assignedAt = new Date();
  thesis.assignedBy = tbmUserId || null;
  await thesis.save();

  // Send Notification to the assigned Supervisor
  if (supervisor.userId?._id) {
    await notificationService.createNotification({
      recipientId: supervisor.userId._id,
      type: "THESIS",
      title: "Phân công hướng dẫn đề tài",
      message: `Bạn được phân công hướng dẫn đề tài: "${thesis.thesisTitle}"`,
      referenceId: thesis._id,
      referenceModel: "Thesis",
      link: "/lecturer/theses",
    });
  }

  // Send Notification to student(s)
  const studentIds = [thesis.studentId, thesis.secondStudentId].filter(Boolean);
  const students = await Student.find({ _id: { $in: studentIds } }).populate("userId");
  for (const stu of students) {
    if (stu?.userId?._id) {
      await notificationService.createNotification({
        recipientId: stu.userId._id,
        type: "THESIS",
        title: "Phân công Giảng viên Hướng dẫn",
        message: `Đề tài khóa luận "${thesis.thesisTitle}" của bạn đã được Trưởng Bộ Môn phân công Giảng viên Hướng dẫn: ${supervisor.userId?.fullName || "Giảng viên"}.`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/student/thesis/progress",
      });
    }
  }

  return await Thesis.findById(thesis._id)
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
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone" },
    });
};

const hasReviewerScoreRecorded = (thesis) => {
  const sc = thesis?.scores;
  if (!sc) return false;
  const hasVal = (v) =>
    v !== null && v !== undefined && v !== "" && !Number.isNaN(Number(v));
  return Boolean(
    hasVal(sc.reviewer1Score) ||
      hasVal(sc.reviewer2Score) ||
      hasVal(sc.reviewerScore) ||
      hasVal(sc.student1Reviewer1Score) ||
      hasVal(sc.student2Reviewer1Score) ||
      hasVal(sc.student1Reviewer2Score) ||
      hasVal(sc.student2Reviewer2Score) ||
      hasVal(sc.student1ReviewerScore) ||
      hasVal(sc.student2ReviewerScore),
  );
};

// ====================
// 5. TBM Assigns Reviewers (Reviewer 1 & Reviewer 2 / Reviewers List)
// ====================
const assignReviewers = async (
  thesisId,
  { reviewer1Id = null, reviewer2Id = null, reviewers = null, reviewerCount = null, tbmUserId },
) => {
  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }


  await assertDocTermWritable(thesis, "phân công giảng viên phản biện");


  if (thesis.status === "COMPLETED") {
    throw new AppError("Khóa luận đã hoàn thành và không thể chỉnh sửa phân công phản biện.", 400);
  }

  if (thesis.status === "REJECTED") {
    throw new AppError("Đề tài đã bị từ chối / không đạt (FAIL), không thể phân công giảng viên phản biện.", 400);
  }

  if (hasReviewerScoreRecorded(thesis)) {
    throw new AppError(
      "Đề tài đã có điểm phản biện được ghi nhận nên đã khóa, không thể chỉnh sửa phân công giảng viên phản biện.",
      400,
    );
  }

  const scoreHD = thesis.scores?.supervisorScore ?? thesis.scores?.student1SupervisorScore;
  if (
    scoreHD === null ||
    scoreHD === undefined ||
    isNaN(scoreHD) ||
    thesis.isCriteriaPassed === false
  ) {
    throw new AppError(
      "Sinh viên chưa hoàn tất đánh giá điều kiện và chưa có điểm GVHD hợp lệ. Không thể phân công giảng viên phản biện.",
      400,
    );
  }

  if (Number(scoreHD) < 4.0) {
    throw new AppError(
      "Đề tài có điểm GVHD dưới 4.0 (Không đạt), không thể phân công giảng viên phản biện.",
      400,
    );
  }

  const supervisorIdStr = thesis.supervisorId.toString();

  let effectiveReviewer1Id = null;
  let effectiveReviewer2Id = null;
  let effectiveReviewersList = [];

  // If reviewers array is provided from the UI, extract private and council reviewers
  if (reviewer1Id !== undefined || reviewer2Id !== undefined) {
    effectiveReviewer1Id = reviewer1Id || null;
    effectiveReviewer2Id = reviewer2Id || null;

    const map = new Map();
    if (effectiveReviewer1Id) {
      const idStr = effectiveReviewer1Id.toString();
      map.set(idStr, {
        lecturerId: effectiveReviewer1Id,
        isPrivateReviewer: true,
        isCouncilReviewer: false,
      });
    }
    if (effectiveReviewer2Id) {
      const idStr = effectiveReviewer2Id.toString();
      if (map.has(idStr)) {
        map.get(idStr).isCouncilReviewer = true;
      } else {
        map.set(idStr, {
          lecturerId: effectiveReviewer2Id,
          isPrivateReviewer: false,
          isCouncilReviewer: true,
        });
      }
    }
    effectiveReviewersList = Array.from(map.values());
  } else if (Array.isArray(reviewers)) {
    const activeAssignments = reviewers.filter(
      (r) => r.isPrivateReviewer || r.isCouncilReviewer,
    );

    const privateRev = reviewers.find((r) => r.isPrivateReviewer);
    const councilRev = reviewers.find((r) => r.isCouncilReviewer);

    effectiveReviewer1Id = privateRev ? privateRev.lecturerId : null;
    effectiveReviewer2Id = councilRev ? councilRev.lecturerId : null;

    effectiveReviewersList = activeAssignments.map((r) => ({
      lecturerId: r.lecturerId,
      isPrivateReviewer: Boolean(r.isPrivateReviewer),
      isCouncilReviewer: Boolean(r.isCouncilReviewer),
    }));
  }

  // Validate Reviewer 1 != Reviewer 2
  if (
    effectiveReviewer1Id &&
    effectiveReviewer2Id &&
    effectiveReviewer1Id.toString() === effectiveReviewer2Id.toString()
  ) {
    throw new AppError("Giảng viên phản biện 1 và Giảng viên phản biện 2 không được trùng nhau", 400);
  }

  // Validate Supervisor != Reviewers (GVHD cannot review their own supervised thesis)
  if (
    effectiveReviewer1Id &&
    effectiveReviewer1Id.toString() === supervisorIdStr
  ) {
    throw new AppError("Giảng viên hướng dẫn không được đồng thời làm Giảng viên phản biện kín", 400);
  }
  if (
    effectiveReviewer2Id &&
    effectiveReviewer2Id.toString() === supervisorIdStr
  ) {
    throw new AppError("Giảng viên hướng dẫn không được đồng thời làm Giảng viên phản biện hội đồng", 400);
  }

  for (const r of effectiveReviewersList) {
    if (r.lecturerId && r.lecturerId.toString() === supervisorIdStr) {
      throw new AppError("Giảng viên hướng dẫn không được làm Giảng viên phản biện cho đề tài của mình", 400);
    }
  }

  // Handle Reviewer 1 (PB Kín)
  const prevRev1Id =
    thesis.reviewer1Id?.toString() ||
    (Array.isArray(thesis.reviewers) &&
      thesis.reviewers.find((r) => r.isPrivateReviewer && r.lecturerId)?.lecturerId?.toString()) ||
    null;
  const prevRev2Id =
    thesis.reviewer2Id?.toString() ||
    (Array.isArray(thesis.reviewers) &&
      thesis.reviewers.find((r) => r.isCouncilReviewer && r.lecturerId)?.lecturerId?.toString()) ||
    null;

  if (effectiveReviewer1Id) {
    const rev1 = await Lecturer.findById(effectiveReviewer1Id).populate("userId");
    if (!rev1) throw new AppError("Không tìm thấy giảng viên phản biện kín", 404);
    if (rev1.isActive === false || rev1.userId?.isActive === false) {
      throw new AppError("Giảng viên phản biện kín đã bị vô hiệu hóa, không thể phân công", 400);
    }
    thesis.reviewer1Id = rev1._id;

    // Auto-grant GVPB_KIN permission
    if (rev1.userId?._id) {
      await Permission.findOneAndUpdate(
        { userId: rev1.userId._id, permission: "GVPB_KIN" },
        { $set: { isActive: true } },
        { upsert: true, new: true },
      );
    }
    const rev1Doc = await Lecturer.findById(rev1._id);
    if (rev1Doc) {
      if (!Array.isArray(rev1Doc.permissions)) rev1Doc.permissions = [];
      if (!rev1Doc.permissions.includes("GVPB_KIN")) {
        rev1Doc.permissions.push("GVPB_KIN");
        await rev1Doc.save();
      }
    }

    if (rev1.userId?._id && rev1._id.toString() !== prevRev1Id) {
      await notificationService.createNotification({
        recipientId: rev1.userId._id,
        type: "THESIS",
        title: "Bạn được phân công phản biện khóa luận",
        message: `Bạn được phân công làm Giảng viên phản biện kín cho đề tài: "${thesis.thesisTitle}"`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/lecturer/theses?tab=review",
      });
    }
  } else {
    thesis.reviewer1Id = null;
  }

  // Handle Reviewer 2 (PB Hội đồng)
  if (effectiveReviewer2Id) {
    const rev2 = await Lecturer.findById(effectiveReviewer2Id).populate("userId");
    if (!rev2) throw new AppError("Không tìm thấy giảng viên phản biện hội đồng", 404);
    if (rev2.isActive === false || rev2.userId?.isActive === false) {
      throw new AppError("Giảng viên phản biện hội đồng đã bị vô hiệu hóa, không thể phân công", 400);
    }
    thesis.reviewer2Id = rev2._id;

    // Auto-grant GVPB_HOIDONG permission
    if (rev2.userId?._id) {
      await Permission.findOneAndUpdate(
        { userId: rev2.userId._id, permission: "GVPB_HOIDONG" },
        { $set: { isActive: true } },
        { upsert: true, new: true },
      );
    }
    const rev2Doc = await Lecturer.findById(rev2._id);
    if (rev2Doc) {
      if (!Array.isArray(rev2Doc.permissions)) rev2Doc.permissions = [];
      if (!rev2Doc.permissions.includes("GVPB_HOIDONG")) {
        rev2Doc.permissions.push("GVPB_HOIDONG");
        await rev2Doc.save();
      }
    }

    if (rev2.userId?._id && rev2._id.toString() !== prevRev2Id) {
      await notificationService.createNotification({
        recipientId: rev2.userId._id,
        type: "THESIS",
        title: "Bạn được phân công phản biện khóa luận",
        message: `Bạn được phân công làm Giảng viên phản biện hội đồng cho đề tài: "${thesis.thesisTitle}"`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/lecturer/theses?tab=review",
      });
    }
  } else {
    thesis.reviewer2Id = null;
  }

  // Ensure all reviewers in effectiveReviewersList receive corresponding permissions
  for (const r of effectiveReviewersList) {
    if (r.isPrivateReviewer && r.lecturerId) {
      const lec = await Lecturer.findById(r.lecturerId).populate("userId");
      if (lec?.userId?._id) {
        await Permission.findOneAndUpdate(
          { userId: lec.userId._id, permission: "GVPB_KIN" },
          { $set: { isActive: true } },
          { upsert: true, new: true },
        );
      }
      if (lec) {
        if (!Array.isArray(lec.permissions)) lec.permissions = [];
        if (!lec.permissions.includes("GVPB_KIN")) {
          lec.permissions.push("GVPB_KIN");
          await lec.save();
        }
      }
    }

    if (r.isCouncilReviewer && r.lecturerId) {
      const lec = await Lecturer.findById(r.lecturerId).populate("userId");
      if (lec?.userId?._id) {
        await Permission.findOneAndUpdate(
          { userId: lec.userId._id, permission: "GVPB_HOIDONG" },
          { $set: { isActive: true } },
          { upsert: true, new: true },
        );
      }
      if (lec) {
        if (!Array.isArray(lec.permissions)) lec.permissions = [];
        if (!lec.permissions.includes("GVPB_HOIDONG")) {
          lec.permissions.push("GVPB_HOIDONG");
          await lec.save();
        }
      }
    }
  }

  thesis.reviewers = effectiveReviewersList;

  // State Transition: Respect 1 GV vs 2 GV assignment mode
  const hasPrivate = effectiveReviewersList.some((r) => r.isPrivateReviewer) || Boolean(thesis.reviewer1Id);
  const hasCouncil = effectiveReviewersList.some((r) => r.isCouncilReviewer) || Boolean(thesis.reviewer2Id);

  const parsedReviewerCount = Number(reviewerCount);
  let effectiveReviewerCount =
    parsedReviewerCount === 1 || parsedReviewerCount === 2 ? parsedReviewerCount : null;
  if (hasCouncil) {
    effectiveReviewerCount = 2;
  } else if (!hasPrivate && !hasCouncil) {
    effectiveReviewerCount = null;
  } else if (effectiveReviewerCount === null) {
    effectiveReviewerCount =
      thesis.reviewerCount === 1 || thesis.reviewerCount === 2
        ? thesis.reviewerCount
        : null;
  }
  thesis.reviewerCount = effectiveReviewerCount;

  const isAssignmentComplete =
    effectiveReviewerCount === 1 ? hasPrivate : hasPrivate && hasCouncil;

  if (isAssignmentComplete) {
    if (["PENDING_TBM_APPROVAL", "APPROVED"].includes(thesis.status)) {
      thesis.status = "ASSIGNED_REVIEWERS";
    }
    thesis.assignedAt = new Date();
    thesis.assignedBy = tbmUserId || null;
  } else {
    if (thesis.status === "ASSIGNED_REVIEWERS") {
      thesis.status = "APPROVED";
    }
    if (!hasPrivate && !hasCouncil) {
      thesis.assignedAt = null;
      thesis.assignedBy = null;
    }
  }

  await thesis.save();

  return await Thesis.findById(thesis._id)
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
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewers.lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    });
};

// ==========================================
// TBM: Unassign All Reviewers (Bỏ phân công tất cả đề tài chưa có điểm phản biện)
// ==========================================
const unassignAllReviewers = async ({ academicTermId }) => {
  const scope = await resolveTargetTerm(academicTermId, {
    allowAll: false,
    allowDefaultActive: false,
    required: true,
  });
  await assertTermIsWritable(scope.termId, "bỏ phân công giảng viên phản biện");

  const query = {
    academicTermId: scope.termId,
    status: { $nin: ["REJECTED", "COMPLETED"] },
  };

  const allTheses = await Thesis.find(query);

  let unassignedCount = 0;
  let lockedGradedCount = 0;

  for (const thesis of allTheses) {
    const hasAnyReviewer = Boolean(
      thesis.reviewer1Id ||
        thesis.reviewer2Id ||
        (Array.isArray(thesis.reviewers) && thesis.reviewers.length > 0) ||
        thesis.status === "ASSIGNED_REVIEWERS",
    );

    if (!hasAnyReviewer) continue;

    if (hasReviewerScoreRecorded(thesis)) {
      lockedGradedCount++;
      continue;
    }

    thesis.reviewer1Id = null;
    thesis.reviewer2Id = null;
    thesis.reviewerCount = null;
    thesis.reviewers = [];
    thesis.assignedAt = null;
    thesis.assignedBy = null;

    if (thesis.scores) {
      thesis.scores.isReviewer1ScoreLocked = false;
      thesis.scores.isReviewer2ScoreLocked = false;
      thesis.markModified("scores");
    }

    if (thesis.status === "ASSIGNED_REVIEWERS") {
      thesis.status = "APPROVED";
    }

    await thesis.save();
    unassignedCount++;
  }

  let message = "Hiện không có đề tài nào cần bỏ phân công phản biện.";
  if (unassignedCount > 0 && lockedGradedCount > 0) {
    message = `Đã bỏ phân công phản biện cho ${unassignedCount} đề tài (giữ nguyên ${lockedGradedCount} đề tài đã có điểm phản biện).`;
  } else if (unassignedCount > 0) {
    message = `Đã bỏ phân công phản biện cho ${unassignedCount} đề tài.`;
  } else if (lockedGradedCount > 0) {
    message = `Không có đề tài nào được bỏ phân công vì tất cả ${lockedGradedCount} đề tài đã có điểm phản biện.`;
  }

  return {
    unassignedCount,
    lockedGradedCount,
    message,
  };
};

// ==========================================
// TBM: Auto Assign Reviewers By Field (Tự động phân công phản biện theo lĩnh vực)
// ==========================================
const autoAssignReviewersByField = async ({ academicTermId, tbmUserId }) => {
  // 1. BẮT BUỘC xác định đúng học kỳ và kiểm tra không ở trạng thái CLOSED
  const scope = await resolveTargetTerm(academicTermId, {
    allowAll: false,
    allowDefaultActive: false,
    required: true,
  });
  await assertTermIsWritable(scope.termId, "tự động phân công giảng viên phản biện");

  const query = {
    academicTermId: scope.termId,
    status: { $nin: ["REJECTED", "COMPLETED"] },
  };

  const allTheses = await Thesis.find(query);

  // 2. Lọc các đề tài đủ điều kiện chấm phản biện kín:
  // - Điểm GVHD >= 4.0
  // - isCriteriaPassed !== false
  const eligibleTheses = allTheses.filter((t) => {
    if (t.isCriteriaPassed === false) return false;
    const scoreHD = t.scores?.supervisorScore ?? t.scores?.student1SupervisorScore;
    if (scoreHD === null || scoreHD === undefined || isNaN(scoreHD)) return false;
    return Number(scoreHD) >= 4.0;
  });

  // 3. Lọc ra các đề tài chưa hoàn tất phân công phản biện VÀ chưa có điểm phản biện (chưa bị khóa)
  const needAssignmentTheses = eligibleTheses.filter((t) => {
    if (hasReviewerScoreRecorded(t)) return false;
    const hasPB1 = Boolean(
      t.reviewer1Id ||
      (Array.isArray(t.reviewers) && t.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
    );
    const hasPB2 = Boolean(
      t.reviewer2Id ||
      (Array.isArray(t.reviewers) && t.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
    );
    const effectiveMode =
      t.reviewerCount === 1 || t.reviewerCount === 2
        ? t.reviewerCount
        : hasPB1 && !hasPB2
          ? 1
          : 2;
    if (effectiveMode === 1) {
      return !hasPB1;
    }
    return !(hasPB1 && hasPB2);
  });

  // 4. Lấy danh sách tất cả giảng viên đang hoạt động
  const lecturers = await Lecturer.find({ isActive: true }).populate("userId");
  const activeLecturers = lecturers.filter((l) => l.userId && l.userId.isActive !== false);

  const normalizeField = (f) => (typeof f === "string" ? f.trim().toLowerCase() : "");

  // 5. Hai bộ đếm tải tự động riêng biệt cho từng giảng viên trong học kỳ:
  // - Tối đa 5 đề tài cho vai trò GVPB 1
  // - Tối đa 5 đề tài cho vai trò GVPB 2
  const MAX_AUTO_R1_LOAD = 5;
  const MAX_AUTO_R2_LOAD = 5;
  const r1LoadMap = new Map();
  const r2LoadMap = new Map();
  const lecFieldSetMap = new Map();
  const directedPairMap = new Map(); // "${r1}->${r2}" -> count

  for (const l of activeLecturers) {
    const idStr = l._id.toString();
    r1LoadMap.set(idStr, 0);
    r2LoadMap.set(idStr, 0);
    const normalizedSet = new Set(
      (Array.isArray(l.fields) ? l.fields : []).map(normalizeField).filter(Boolean),
    );
    lecFieldSetMap.set(idStr, normalizedSet);
  }

  const extractR1Id = (t) =>
    t.reviewer1Id?.toString() ||
    (Array.isArray(t.reviewers) &&
      t.reviewers.find((r) => r.isPrivateReviewer && r.lecturerId)?.lecturerId?.toString()) ||
    null;

  const extractR2Id = (t) =>
    t.reviewer2Id?.toString() ||
    (Array.isArray(t.reviewers) &&
      t.reviewers.find((r) => r.isCouncilReviewer && r.lecturerId)?.lecturerId?.toString()) ||
    null;

  const addDirectedPairCount = (r1, r2) => {
    if (!r1 || !r2) return;
    const key = `${r1}->${r2}`;
    directedPairMap.set(key, (directedPairMap.get(key) || 0) + 1);
  };

  const getDirectedPairCount = (r1, r2) => {
    if (!r1 || !r2) return 0;
    return directedPairMap.get(`${r1}->${r2}`) || 0;
  };

  for (const t of allTheses) {
    const r1 = extractR1Id(t);
    const r2 = extractR2Id(t);

    if (r1 && r1LoadMap.has(r1)) {
      r1LoadMap.set(r1, r1LoadMap.get(r1) + 1);
    }
    if (r2 && r2LoadMap.has(r2)) {
      r2LoadMap.set(r2, r2LoadMap.get(r2) + 1);
    }
    if (r1 && r2) {
      addDirectedPairCount(r1, r2);
    }
  }

  // Helpers tính điểm khớp lĩnh vực
  const getThesisMatchCount = (lecId, thesisFieldSet) => {
    if (!thesisFieldSet || thesisFieldSet.size === 0) return 0;
    const lecSet = lecFieldSetMap.get(lecId);
    if (!lecSet || lecSet.size === 0) return 0;
    let count = 0;
    for (const tf of thesisFieldSet) {
      if (lecSet.has(tf)) count++;
    }
    return count;
  };

  const getPairSharedThesisMatchCount = (lecAId, lecBId, thesisFieldSet) => {
    if (!thesisFieldSet || thesisFieldSet.size === 0) return 0;
    const setA = lecFieldSetMap.get(lecAId);
    const setB = lecFieldSetMap.get(lecBId);
    if (!setA || !setB || setA.size === 0 || setB.size === 0) return 0;
    let count = 0;
    for (const tf of thesisFieldSet) {
      if (setA.has(tf) && setB.has(tf)) count++;
    }
    return count;
  };

  const getLecturerPairSharedFieldCount = (lecAId, lecBId) => {
    const setA = lecFieldSetMap.get(lecAId);
    const setB = lecFieldSetMap.get(lecBId);
    if (!setA || !setB || setA.size === 0 || setB.size === 0) return 0;
    let count = 0;
    for (const f of setA) {
      if (setB.has(f)) count++;
    }
    return count;
  };

  // Kiểm tra điều kiện hợp lệ nghiêm ngặt cho một vai trò phản biện
  const isEligibleForRole = (lecId, item, role, otherLecId = null) => {
    if (!lecId) return false;
    if (lecId === item.supId) return false; // Không trùng GVHD
    if (otherLecId && lecId === otherLecId) return false; // GVPB 1 !== GVPB 2

    if (role === "R1") {
      if ((r1LoadMap.get(lecId) || 0) >= MAX_AUTO_R1_LOAD) return false;
    } else {
      if ((r2LoadMap.get(lecId) || 0) >= MAX_AUTO_R2_LOAD) return false;
    }

    // Strict field rule: Nếu đề tài có fields, giảng viên BẮT BUỘC phải khớp ít nhất 1 field.
    // Chỉ cho phép fallback khi thesis.fields hoàn toàn rỗng.
    if (item.fieldSet.size > 0) {
      return getThesisMatchCount(lecId, item.fieldSet) > 0;
    }
    return true;
  };

  const workingTheses = needAssignmentTheses.map((thesis) => {
    const existingR1 = extractR1Id(thesis);
    const existingR2 = extractR2Id(thesis);
    const fieldSet = new Set(
      (Array.isArray(thesis.fields) ? thesis.fields : []).map(normalizeField).filter(Boolean),
    );
    return {
      thesis,
      supId: thesis.supervisorId?.toString() || "",
      fieldSet,
      targetR1: existingR1,
      targetR2: existingR2,
      modified: false,
    };
  });

  const activeLecIds = activeLecturers.map((l) => l._id.toString());

  // Hàm thực thi ghép cặp đối ứng (A làm GVPB 1 - B làm GVPB 2, và B làm GVPB 1 - A làm GVPB 2)
  // cho một tập đề tài mục tiêu (ưu tiên tập có fields trước, tập không có fields sau)
  const runReciprocalPairingOnSubset = (subsetItems) => {
    const processedPairs = new Set();

    while (true) {
      const remainingItems = subsetItems.filter((it) => !it.targetR1 || !it.targetR2);
      if (remainingItems.length === 0) break;

      let bestPair = null;

      for (let i = 0; i < activeLecIds.length; i++) {
        const lecA = activeLecIds[i];
        const remR1_A = Math.max(0, MAX_AUTO_R1_LOAD - (r1LoadMap.get(lecA) || 0));
        const remR2_A = Math.max(0, MAX_AUTO_R2_LOAD - (r2LoadMap.get(lecA) || 0));
        if (remR1_A === 0 && remR2_A === 0) continue;

        for (let j = i + 1; j < activeLecIds.length; j++) {
          const lecB = activeLecIds[j];
          const pairKey = `${lecA}::${lecB}`;
          if (processedPairs.has(pairKey)) continue;

          const remR1_B = Math.max(0, MAX_AUTO_R1_LOAD - (r1LoadMap.get(lecB) || 0));
          const remR2_B = Math.max(0, MAX_AUTO_R2_LOAD - (r2LoadMap.get(lecB) || 0));
          if (remR1_B === 0 && remR2_B === 0) continue;

          // Gom các đề tài trong subset mà cặp {A, B} có thể đảm nhận (tôn trọng strict field rule)
          const partialAB = []; // Đã có R1=A (thiếu R2=B) hoặc đã có R2=B (thiếu R1=A)
          const partialBA = []; // Đã có R1=B (thiếu R2=A) hoặc đã có R2=A (thiếu R1=B)
          const unassignedBoth = []; // Chưa có R1 & R2, ít nhất 1 chiều A->B hoặc B->A hợp lệ

          for (const item of remainingItems) {
            if (item.targetR1 && !item.targetR2) {
              if (item.targetR1 === lecA && isEligibleForRole(lecB, item, "R2", lecA)) {
                partialAB.push({ item, costR1A: 0, costR2B: 1 });
              } else if (item.targetR1 === lecB && isEligibleForRole(lecA, item, "R2", lecB)) {
                partialBA.push({ item, costR1B: 0, costR2A: 1 });
              }
            } else if (!item.targetR1 && item.targetR2) {
              if (item.targetR2 === lecB && isEligibleForRole(lecA, item, "R1", lecB)) {
                partialAB.push({ item, costR1A: 1, costR2B: 0 });
              } else if (item.targetR2 === lecA && isEligibleForRole(lecB, item, "R1", lecA)) {
                partialBA.push({ item, costR1B: 1, costR2A: 0 });
              }
            } else if (!item.targetR1 && !item.targetR2) {
              const okAB =
                isEligibleForRole(lecA, item, "R1", lecB) &&
                isEligibleForRole(lecB, item, "R2", lecA);
              const okBA =
                isEligibleForRole(lecB, item, "R1", lecA) &&
                isEligibleForRole(lecA, item, "R2", lecB);
              if (okAB || okBA) {
                unassignedBoth.push(item);
              }
            }
          }

          if (partialAB.length === 0 && partialBA.length === 0 && unassignedBoth.length === 0) {
            continue;
          }

          // Sắp xếp các đề tài chưa gán theo độ trùng khớp lĩnh vực chung của CẢ A và B giảm dần
          const sortPairItems = (list) =>
            list.sort((x, y) => {
              const itemX = x.item || x;
              const itemY = y.item || y;
              const sharedX = getPairSharedThesisMatchCount(lecA, lecB, itemX.fieldSet);
              const sharedY = getPairSharedThesisMatchCount(lecA, lecB, itemY.fieldSet);
              if (sharedX !== sharedY) return sharedY - sharedX;

              const sumX =
                getThesisMatchCount(lecA, itemX.fieldSet) +
                getThesisMatchCount(lecB, itemX.fieldSet);
              const sumY =
                getThesisMatchCount(lecA, itemY.fieldSet) +
                getThesisMatchCount(lecB, itemY.fieldSet);
              return sumY - sumX;
            });

          sortPairItems(partialAB);
          sortPairItems(partialBA);
          sortPairItems(unassignedBoth);

          // Mô phỏng số lượng đề tài thực tế cặp {A, B} nhận được trong giới hạn tải 5/vai trò
          let simR1_A = remR1_A;
          let simR2_A = remR2_A;
          let simR1_B = remR1_B;
          let simR2_B = remR2_B;
          let simABCount = 0;
          let simBACount = 0;
          let totalSharedOverlap = 0;
          let totalIndividualOverlap = 0;
          let sharedThesisCount = 0;

          const recordSimStats = (item) => {
            const sh = getPairSharedThesisMatchCount(lecA, lecB, item.fieldSet);
            const ind =
              getThesisMatchCount(lecA, item.fieldSet) +
              getThesisMatchCount(lecB, item.fieldSet);
            totalSharedOverlap += sh;
            totalIndividualOverlap += ind;
            if (sh > 0) sharedThesisCount++;
          };

          for (const p of partialAB) {
            if (simR1_A >= p.costR1A && simR2_B >= p.costR2B) {
              simR1_A -= p.costR1A;
              simR2_B -= p.costR2B;
              simABCount++;
              recordSimStats(p.item);
            }
          }
          for (const p of partialBA) {
            if (simR1_B >= p.costR1B && simR2_A >= p.costR2A) {
              simR1_B -= p.costR1B;
              simR2_A -= p.costR2A;
              simBACount++;
              recordSimStats(p.item);
            }
          }

          let baseDirAB = getDirectedPairCount(lecA, lecB) + simABCount;
          let baseDirBA = getDirectedPairCount(lecB, lecA) + simBACount;

          for (const item of unassignedBoth) {
            const canAB = simR1_A > 0 && simR2_B > 0;
            const canBA = simR1_B > 0 && simR2_A > 0;
            if (!canAB && !canBA) break;

            if (canAB && (!canBA || baseDirAB <= baseDirBA)) {
              simR1_A--;
              simR2_B--;
              simABCount++;
              baseDirAB++;
              recordSimStats(item);
            } else if (canBA) {
              simR1_B--;
              simR2_A--;
              simBACount++;
              baseDirBA++;
              recordSimStats(item);
            }
          }

          const totalAchievable = simABCount + simBACount;
          if (totalAchievable === 0) continue;

          const existingAB = getDirectedPairCount(lecA, lecB);
          const existingBA = getDirectedPairCount(lecB, lecA);
          const existingPairTotal = existingAB + existingBA;
          const totalDirAB = existingAB + simABCount;
          const totalDirBA = existingBA + simBACount;
          const isBidirectional = totalDirAB > 0 && totalDirBA > 0 ? 1 : 0;
          const reciprocalBalancedCount = 2 * Math.min(totalDirAB, totalDirBA);
          const sharedLecFields = getLecturerPairSharedFieldCount(lecA, lecB);
          const combinedLoad =
            (r1LoadMap.get(lecA) || 0) +
            (r2LoadMap.get(lecA) || 0) +
            (r1LoadMap.get(lecB) || 0) +
            (r2LoadMap.get(lecB) || 0);

          const candidate = {
            pairKey,
            lecA,
            lecB,
            partialAB,
            partialBA,
            unassignedBoth,
            hasSharedThesis: sharedThesisCount > 0 ? 1 : 0,
            existingPairTotal,
            isBidirectional,
            totalSharedOverlap,
            reciprocalBalancedCount,
            totalIndividualOverlap,
            sharedLecFields,
            totalAchievable,
            combinedLoad,
          };

          if (!bestPair) {
            bestPair = candidate;
          } else {
            const cmp =
              candidate.hasSharedThesis - bestPair.hasSharedThesis ||
              candidate.existingPairTotal - bestPair.existingPairTotal ||
              candidate.isBidirectional - bestPair.isBidirectional ||
              candidate.totalSharedOverlap - bestPair.totalSharedOverlap ||
              candidate.reciprocalBalancedCount - bestPair.reciprocalBalancedCount ||
              candidate.totalIndividualOverlap - bestPair.totalIndividualOverlap ||
              candidate.sharedLecFields - bestPair.sharedLecFields ||
              candidate.totalAchievable - bestPair.totalAchievable ||
              bestPair.combinedLoad - candidate.combinedLoad;

            if (cmp > 0) {
              bestPair = candidate;
            }
          }
        }
      }

      if (!bestPair) break;

      processedPairs.add(bestPair.pairKey);
      const { lecA, lecB, partialAB, partialBA, unassignedBoth } = bestPair;

      // 1. Hoàn thiện các đề tài đã có sẵn 1 trong 2 giảng viên A hoặc B
      for (const p of partialAB) {
        const { item } = p;
        if (item.targetR1 === lecA && !item.targetR2 && isEligibleForRole(lecB, item, "R2", lecA)) {
          item.targetR2 = lecB;
          item.modified = true;
          r2LoadMap.set(lecB, (r2LoadMap.get(lecB) || 0) + 1);
          addDirectedPairCount(lecA, lecB);
        } else if (!item.targetR1 && item.targetR2 === lecB && isEligibleForRole(lecA, item, "R1", lecB)) {
          item.targetR1 = lecA;
          item.modified = true;
          r1LoadMap.set(lecA, (r1LoadMap.get(lecA) || 0) + 1);
          addDirectedPairCount(lecA, lecB);
        }
      }

      for (const p of partialBA) {
        const { item } = p;
        if (item.targetR1 === lecB && !item.targetR2 && isEligibleForRole(lecA, item, "R2", lecB)) {
          item.targetR2 = lecA;
          item.modified = true;
          r2LoadMap.set(lecA, (r2LoadMap.get(lecA) || 0) + 1);
          addDirectedPairCount(lecB, lecA);
        } else if (!item.targetR1 && item.targetR2 === lecA && isEligibleForRole(lecB, item, "R1", lecA)) {
          item.targetR1 = lecB;
          item.modified = true;
          r1LoadMap.set(lecB, (r1LoadMap.get(lecB) || 0) + 1);
          addDirectedPairCount(lecB, lecA);
        }
      }

      // 2. Phân công đối ứng luân phiên A->B và B->A trên các đề tài trống cả 2 vị trí
      for (const item of unassignedBoth) {
        if (item.targetR1 || item.targetR2) continue;

        const canAB =
          isEligibleForRole(lecA, item, "R1", lecB) &&
          isEligibleForRole(lecB, item, "R2", lecA);
        const canBA =
          isEligibleForRole(lecB, item, "R1", lecA) &&
          isEligibleForRole(lecA, item, "R2", lecB);

        if (!canAB && !canBA) continue;

        let useAB = false;
        if (canAB && canBA) {
          const countAB = getDirectedPairCount(lecA, lecB);
          const countBA = getDirectedPairCount(lecB, lecA);
          if (countAB !== countBA) {
            useAB = countAB < countBA;
          } else {
            const loadAB = (r1LoadMap.get(lecA) || 0) + (r2LoadMap.get(lecB) || 0);
            const loadBA = (r1LoadMap.get(lecB) || 0) + (r2LoadMap.get(lecA) || 0);
            useAB = loadAB <= loadBA;
          }
        } else {
          useAB = canAB;
        }

        if (useAB) {
          item.targetR1 = lecA;
          item.targetR2 = lecB;
          item.modified = true;
          r1LoadMap.set(lecA, (r1LoadMap.get(lecA) || 0) + 1);
          r2LoadMap.set(lecB, (r2LoadMap.get(lecB) || 0) + 1);
          addDirectedPairCount(lecA, lecB);
        } else {
          item.targetR1 = lecB;
          item.targetR2 = lecA;
          item.modified = true;
          r1LoadMap.set(lecB, (r1LoadMap.get(lecB) || 0) + 1);
          r2LoadMap.set(lecA, (r2LoadMap.get(lecA) || 0) + 1);
          addDirectedPairCount(lecB, lecA);
        }
      }
    }
  };

  // Hàm điền các vị trí đơn lẻ còn thiếu (nếu không đủ cặp đối ứng, vẫn đảm bảo strict field rule)
  const fillRemainingSingleSlots = (subsetItems) => {
    const pickBestForRole = (item, role, otherLecId = null) => {
      const candidates = activeLecIds.filter((lecId) =>
        isEligibleForRole(lecId, item, role, otherLecId),
      );
      if (candidates.length === 0) return null;

      const loadMap = role === "R1" ? r1LoadMap : r2LoadMap;

      candidates.sort((a, b) => {
        // Nếu vị trí kia đã có giảng viên, ưu tiên giảng viên đã có quan hệ cặp đối ứng với giảng viên đó
        if (otherLecId) {
          const pairA =
            getDirectedPairCount(a, otherLecId) + getDirectedPairCount(otherLecId, a);
          const pairB =
            getDirectedPairCount(b, otherLecId) + getDirectedPairCount(otherLecId, b);
          if (pairA !== pairB) return pairB - pairA;

          const sharedA = getPairSharedThesisMatchCount(a, otherLecId, item.fieldSet);
          const sharedB = getPairSharedThesisMatchCount(b, otherLecId, item.fieldSet);
          if (sharedA !== sharedB) return sharedB - sharedA;
        }

        const loadA = loadMap.get(a) || 0;
        const loadB = loadMap.get(b) || 0;
        if (loadA !== loadB) return loadA - loadB;

        const matchA = getThesisMatchCount(a, item.fieldSet);
        const matchB = getThesisMatchCount(b, item.fieldSet);
        return matchB - matchA;
      });

      return candidates[0];
    };

    for (const item of subsetItems) {
      if (!item.targetR1) {
        const chosen1 = pickBestForRole(item, "R1", item.targetR2);
        if (chosen1) {
          item.targetR1 = chosen1;
          item.modified = true;
          r1LoadMap.set(chosen1, (r1LoadMap.get(chosen1) || 0) + 1);
          if (item.targetR2) addDirectedPairCount(chosen1, item.targetR2);
        }
      }

      if (!item.targetR2) {
        const chosen2 = pickBestForRole(item, "R2", item.targetR1);
        if (chosen2) {
          item.targetR2 = chosen2;
          item.modified = true;
          r2LoadMap.set(chosen2, (r2LoadMap.get(chosen2) || 0) + 1);
          if (item.targetR1) addDirectedPairCount(item.targetR1, chosen2);
        }
      }
    }
  };

  // Đợt 1: Xử lý toàn bộ đề tài CÓ gắn lĩnh vực (không để đề tài rỗng lĩnh vực chiếm tải trước)
  const fieldTaggedItems = workingTheses.filter((it) => it.fieldSet.size > 0);
  runReciprocalPairingOnSubset(fieldTaggedItems);
  fillRemainingSingleSlots(fieldTaggedItems);

  // Đợt 2: Fallback cho các đề tài HOÀN TOÀN KHÔNG gắn lĩnh vực (thesis.fields rỗng)
  const emptyFieldItems = workingTheses.filter((it) => it.fieldSet.size === 0);
  runReciprocalPairingOnSubset(emptyFieldItems);
  fillRemainingSingleSlots(emptyFieldItems);

  let assignedThesesCount = 0;
  let fullyAssignedThesesCount = 0;
  let partiallyAssignedThesesCount = 0;
  const assignmentDetails = [];

  for (const item of workingTheses) {
    if (!item.modified) continue;

    await assignReviewers(item.thesis._id, {
      reviewer1Id: item.targetR1,
      reviewer2Id: item.targetR2,
      reviewerCount: 2,
      tbmUserId,
    });

    assignedThesesCount++;
    if (item.targetR1 && item.targetR2) {
      fullyAssignedThesesCount++;
    } else {
      partiallyAssignedThesesCount++;
    }

    assignmentDetails.push({
      thesisId: item.thesis._id,
      thesisTitle: item.thesis.thesisTitle,
      reviewer1Id: item.targetR1,
      reviewer2Id: item.targetR2,
    });
  }

  return {
    totalEligible: eligibleTheses.length,
    needAssignment: needAssignmentTheses.length,
    assignedThesesCount,
    fullyAssignedThesesCount,
    partiallyAssignedThesesCount,
    unassignedThesesCount: needAssignmentTheses.length - assignedThesesCount,
    message: assignedThesesCount > 0
      ? `Tự động phân công thành công cho ${assignedThesesCount} đề tài (${fullyAssignedThesesCount} đề tài đủ 2 phản biện).`
      : "Không có đề tài nào được phân công thêm (có thể do đã đủ hoặc không tìm thấy GV có lĩnh vực phù hợp còn tải).",
    assignmentDetails,
  };
};

// ====================
// 6. Lecturer Approves / Accepts Supervision of Thesis
// ====================
const supervisorAcceptThesis = async (thesisId, requestingUser) => {
  if (!["LECTURER", "TBM", "ADMIN"].includes(requestingUser.role)) {
    throw new AppError("Bạn không có quyền duyệt / chấp nhận đề tài", 403);
  }

  const lecturer = await Lecturer.findOne({ userId: requestingUser.userId || requestingUser._id }).populate("userId");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const thesis = await Thesis.findById(thesisId).populate("studentId secondStudentId supervisorId");
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }


  if (thesis.supervisorId._id.toString() !== lecturer._id.toString()) {
    throw new AppError("Bạn không phải là giảng viên được phân công cho đề tài này", 403);
  }

  if (!["PENDING_SUPERVISOR_APPROVAL", "PENDING_SUPERVISOR_ACCEPTANCE"].includes(thesis.status)) {
    throw new AppError(`Không thể duyệt đề tài đang ở trạng thái ${thesis.status}`, 409);
  }

  const term = thesis.academicTermId ? await AcademicTerm.findById(thesis.academicTermId) : null;
  if (term && term.status === "CLOSED") {
    throw new AppError("Học kỳ của khóa luận này đã kết thúc (CLOSED). Giảng viên chỉ được xem lại dữ liệu, không thể phê duyệt đề tài.", 400);
  }

  thesis.status = "APPROVED";
  thesis.approvedAt = new Date();
  thesis.acceptedAt = new Date();
  await thesis.save();

  // If thesis was created from a ThesisTopic, update registeredGroups entry
  if (thesis.topicId) {
    await ThesisTopic.updateOne(
      { _id: thesis.topicId, "registeredGroups.thesisId": thesis._id },
      { $set: { "registeredGroups.$.status": "APPROVED" } }
    );
  }

  // Notify Students
  const s1 = await Student.findById(thesis.studentId._id || thesis.studentId).populate("userId");
  if (s1?.userId?._id) {
    await notificationService.createNotification({
      recipientId: s1.userId._id,
      type: "THESIS",
      title: "Giảng viên đã duyệt đề tài khóa luận của bạn",
      message: `Giảng viên ${lecturer.userId?.fullName || "GVHD"} đã duyệt đề tài khóa luận "${thesis.thesisTitle}".`,
      referenceId: thesis._id,
      referenceModel: "Thesis",
      link: "/student/thesis",
    });
  }

  if (thesis.secondStudentId) {
    const s2 = await Student.findById(thesis.secondStudentId._id || thesis.secondStudentId).populate("userId");
    if (s2?.userId?._id) {
      await notificationService.createNotification({
        recipientId: s2.userId._id,
        type: "THESIS",
        title: "Giảng viên đã duyệt đề tài khóa luận của bạn",
        message: `Giảng viên ${lecturer.userId?.fullName || "GVHD"} đã duyệt đề tài khóa luận "${thesis.thesisTitle}".`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/student/thesis",
      });
    }
  }

  return await Thesis.findById(thesis._id)
    .populate({ path: "studentId", populate: { path: "userId", select: "fullName email phone" } })
    .populate({ path: "secondStudentId", populate: { path: "userId", select: "fullName email phone" } })
    .populate({ path: "supervisorId", populate: { path: "userId", select: "fullName email phone" } });
};

// ====================
// 7. Lecturer Rejects Supervision of Thesis
// ====================
const supervisorRejectThesis = async (thesisId, requestingUser, { reason } = {}) => {
  if (!reason || !reason.trim()) {
    throw new AppError("Vui lòng cung cấp lý do từ chối hướng dẫn", 400);
  }

  if (!["LECTURER", "TBM", "ADMIN"].includes(requestingUser.role)) {
    throw new AppError("Bạn không có quyền từ chối hướng dẫn", 403);
  }

  const lecturer = await Lecturer.findOne({ userId: requestingUser.userId || requestingUser._id }).populate("userId");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const thesis = await Thesis.findById(thesisId).populate("studentId secondStudentId supervisorId");
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }


  if (thesis.supervisorId._id.toString() !== lecturer._id.toString()) {
    throw new AppError("Bạn không phải là giảng viên được phân công cho đề tài này", 403);
  }

  if (!["PENDING_SUPERVISOR_APPROVAL", "PENDING_SUPERVISOR_ACCEPTANCE"].includes(thesis.status)) {
    throw new AppError(`Không thể từ chối đề tài đang ở trạng thái ${thesis.status}`, 409);
  }

  const term = thesis.academicTermId ? await AcademicTerm.findById(thesis.academicTermId) : null;
  if (term && term.status === "CLOSED") {
    throw new AppError("Học kỳ của khóa luận này đã kết thúc (CLOSED). Giảng viên chỉ được xem lại dữ liệu, không thể từ chối đề tài.", 400);
  }

  thesis.status = "REJECTED";
  thesis.rejectionReason = reason.trim();
  thesis.rejectedAt = new Date();
  await thesis.save();

  // If thesis was created from a ThesisTopic, release the FIFO slot
  if (thesis.topicId) {
    await ThesisTopic.updateOne(
      { _id: thesis.topicId },
      {
        $inc: { currentGroups: -1 },
        $pull: { registeredGroups: { thesisId: thesis._id } },
      }
    );
  }

  // Reset student registration flag so they can register again
  await Student.findByIdAndUpdate(thesis.studentId._id || thesis.studentId, { thesisRegistered: false });
  if (thesis.secondStudentId) {
    await Student.findByIdAndUpdate(thesis.secondStudentId._id || thesis.secondStudentId, { thesisRegistered: false });
  }

  // Notify Students
  const s1 = await Student.findById(thesis.studentId._id || thesis.studentId).populate("userId");
  if (s1?.userId?._id) {
    await notificationService.createNotification({
      recipientId: s1.userId._id,
      type: "THESIS",
      title: "Đề tài khóa luận đã bị từ chối",
      message: `Giảng viên ${lecturer.userId?.fullName || "GVHD"} đã từ chối hướng dẫn đề tài "${thesis.thesisTitle}". Lý do: ${reason.trim()}`,
      referenceId: thesis._id,
      referenceModel: "Thesis",
      link: "/student/thesis",
    });
  }

  if (thesis.secondStudentId) {
    const s2 = await Student.findById(thesis.secondStudentId._id || thesis.secondStudentId).populate("userId");
    if (s2?.userId?._id) {
      await notificationService.createNotification({
        recipientId: s2.userId._id,
        type: "THESIS",
        title: "Đề tài khóa luận đã bị từ chối",
        message: `Giảng viên ${lecturer.userId?.fullName || "GVHD"} đã từ chối hướng dẫn đề tài "${thesis.thesisTitle}". Lý do: ${reason.trim()}`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/student/thesis",
      });
    }
  }

  // Notify TBM
  await notificationService.createNotificationForRole("TBM", {
    type: "THESIS",
    title: "Giảng viên đã từ chối đề tài khóa luận",
    message: `Giảng viên ${lecturer.userId?.fullName || "GVHD"} đã từ chối đề tài "${thesis.thesisTitle}" của sinh viên ${s1?.userId?.fullName || "SV"}. Lý do: ${reason.trim()}`,
    referenceId: thesis._id,
    referenceModel: "Thesis",
    link: "/tbm/theses",
  });

  return thesis;
};

// ====================
// 7b. Supervisor (GVHD) Cancels Thesis
// ====================
const supervisorCancelThesis = async (thesisId, requestingUser, { reason = null } = {}) => {
  if (!["LECTURER", "TBM", "ADMIN"].includes(requestingUser.role)) {
    throw new AppError("Bạn không có quyền hủy đề tài", 403);
  }

  const thesis = await Thesis.findById(thesisId)
    .populate("studentId")
    .populate("secondStudentId")
    .populate("supervisorId");

  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }


  const term = thesis.academicTermId ? await AcademicTerm.findById(thesis.academicTermId) : null;
  if (term && term.status === "CLOSED") {
    throw new AppError("Học kỳ của khóa luận này đã kết thúc (CLOSED). Giảng viên chỉ được xem lại dữ liệu, không thể hủy đề tài.", 400);
  }

  // Check supervisor ownership if role is LECTURER
  if (requestingUser.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId: requestingUser.userId || requestingUser._id });
    if (!lecturer || !thesis.supervisorId || thesis.supervisorId._id.toString() !== lecturer._id.toString()) {
      throw new AppError("Bạn không phải là giảng viên hướng dẫn của đề tài này", 403);
    }
  }

  if (thesis.status === "COMPLETED") {
    throw new AppError("Đề tài đã hoàn thành, không thể hủy.", 400);
  }

  if (thesis.status === "REJECTED") {
    throw new AppError("Đề tài này đã bị hủy / từ chối trước đó.", 400);
  }

  const hasVal = (v) => v !== null && v !== undefined && v !== '';
  const sc = thesis.scores;
  const isGraded =
    sc &&
    (hasVal(sc.student1SupervisorScore) ||
      hasVal(sc.student2SupervisorScore) ||
      hasVal(sc.supervisorScore) ||
      hasVal(sc.student1Reviewer1Score) ||
      hasVal(sc.student2Reviewer1Score) ||
      hasVal(sc.reviewer1Score) ||
      hasVal(sc.student1Reviewer2Score) ||
      hasVal(sc.student2Reviewer2Score) ||
      hasVal(sc.reviewer2Score) ||
      hasVal(sc.finalScore) ||
      hasVal(sc.student1FinalScore) ||
      hasVal(sc.student2FinalScore) ||
      (Array.isArray(sc.councilLecturerScores) &&
        sc.councilLecturerScores.some(
          (c) => hasVal(c.score) || hasVal(c.student1Score) || hasVal(c.student2Score)
        )));

  if (isGraded) {
    throw new AppError("Không thể hủy đề tài do đề tài đã có điểm đánh giá.", 400);
  }

  const cancelReason = reason && reason.trim() ? reason.trim() : "Giảng viên hướng dẫn đã hủy đề tài";

  thesis.status = "REJECTED";
  thesis.rejectionReason = cancelReason;
  thesis.rejectedAt = new Date();
  await thesis.save();

  // 1. Release Topic FIFO slot if registered from Topic bank
  if (thesis.topicId) {
    await ThesisTopic.updateOne(
      { _id: thesis.topicId },
      {
        $inc: { currentGroups: -1 },
        $pull: {
          registeredGroups: {
            $or: [
              { thesisId: thesis._id },
              { studentId: thesis.studentId?._id || thesis.studentId },
            ],
          },
        },
      }
    );
    await ThesisTopic.updateOne(
      { _id: thesis.topicId, currentGroups: { $lt: 0 } },
      { $set: { currentGroups: 0 } }
    );
  }

  // 2. Release Student 1
  if (thesis.studentId) {
    await Student.findByIdAndUpdate(thesis.studentId._id || thesis.studentId, { thesisRegistered: false });
  }

  // 3. Release Student 2
  if (thesis.secondStudentId) {
    await Student.findByIdAndUpdate(thesis.secondStudentId._id || thesis.secondStudentId, { thesisRegistered: false });
  }

  // 4. Send notifications
  const s1 = thesis.studentId?.userId ? thesis.studentId : await Student.findById(thesis.studentId).populate("userId");
  if (s1?.userId?._id || s1?.userId) {
    await notificationService.createNotification({
      recipientId: s1.userId._id || s1.userId,
      type: "THESIS",
      title: "Đề tài Khóa luận đã bị hủy bởi GVHD",
      message: `Giảng viên hướng dẫn đã hủy đề tài "${thesis.thesisTitle}". Lý do: ${cancelReason}. Bạn hiện có thể đăng ký đề tài mới.`,
      referenceId: thesis._id,
      referenceModel: "Thesis",
      link: "/student/thesis",
    });
  }

  if (thesis.secondStudentId) {
    const s2 = thesis.secondStudentId?.userId ? thesis.secondStudentId : await Student.findById(thesis.secondStudentId).populate("userId");
    if (s2?.userId?._id || s2?.userId) {
      await notificationService.createNotification({
        recipientId: s2.userId._id || s2.userId,
        type: "THESIS",
        title: "Đề tài Khóa luận đã bị hủy bởi GVHD",
        message: `Giảng viên hướng dẫn đã hủy đề tài "${thesis.thesisTitle}". Lý do: ${cancelReason}. Bạn hiện có thể đăng ký đề tài mới.`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/student/thesis",
      });
    }
  }

  // Notify TBM
  await notificationService.createNotificationForRole("TBM", {
    type: "THESIS",
    title: "GVHD đã hủy đề tài Khóa luận",
    message: `Đề tài "${thesis.thesisTitle}" đã bị hủy bởi GVHD. Lý do: ${cancelReason}`,
    referenceId: thesis._id,
    referenceModel: "Thesis",
    link: "/tbm/theses",
  });

  return thesis;
};

// ==========================================
// PHASE 11: LECTURER / REVIEWER WORKFLOW & RBAC
// ==========================================

// ====================
// 1. Get Assigned Theses for Lecturer (GVHD / PB1 / PB2) (AcademicTerm-aware)
// ====================
const isThesisAssignedToCouncilRoom = (thesis) => {
  if (!thesis) return false;
  const rawCouncilId =
    thesis.councilId && typeof thesis.councilId === "object"
      ? thesis.councilId._id || thesis.councilId.id || null
      : thesis.councilId;
  const councilIdStr = rawCouncilId ? String(rawCouncilId).trim() : "";
  return Boolean(
    (councilIdStr &&
      councilIdStr !== "null" &&
      councilIdStr !== "undefined" &&
      councilIdStr !== "[object Object]") ||
      thesis.status === "DEFENSE",
  );
};

const getThesesForLecturerRole = async (
  userId,
  { roleType = "ALL", search = "", academicTermId = "" } = {},
) => {
  const lecturer = await Lecturer.findOne({ userId }).populate("userId");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const scope = await resolveTargetTerm(academicTermId);
  // Base Query: Theses where lecturer is Supervisor OR Reviewer 1 (PB Kín) OR Reviewer 2 (PB Hội đồng)
  const baseQuery = {
    status: {
      $nin: ["WAITING_FOR_STUDENT2_CONFIRMATION", "WAITING_FOR_SUPERVISOR_REQUEST", "REJECTED"],
    },
    ...termFilter(scope),
  };

  if (roleType === "SUPERVISOR") {
    baseQuery.supervisorId = lecturer._id;
  } else if (
    roleType === "REVIEWER_1" ||
    roleType === "REVIEWER1" ||
    roleType === "GVPB_KIN"
  ) {
    baseQuery.$or = [
      { reviewer1Id: lecturer._id },
      {
        reviewers: {
          $elemMatch: { lecturerId: lecturer._id, isPrivateReviewer: true },
        },
      },
    ];
  } else if (
    roleType === "REVIEWER_2" ||
    roleType === "REVIEWER2" ||
    roleType === "GVPB_HOIDONG"
  ) {
    baseQuery.$or = [
      { reviewer2Id: lecturer._id },
      {
        reviewers: {
          $elemMatch: { lecturerId: lecturer._id, isCouncilReviewer: true },
        },
      },
    ];
  } else {
    // ALL
    baseQuery.$or = [
      { supervisorId: lecturer._id },
      { reviewer1Id: lecturer._id },
      { reviewer2Id: lecturer._id },
      { "reviewers.lecturerId": lecturer._id },
    ];
  }

  // Search Filter
  if (search && search.trim()) {
    const term = escapeRegex(search.trim());
    const regex = new RegExp(term, "i");

    const matchingStudents = await Student.find({
      $or: [{ studentCode: regex }],
    }).select("_id");

    const matchingUsers = await Student.find()
      .populate({
        path: "userId",
        match: { fullName: regex },
        select: "_id",
      })
      .then((docs) => docs.filter((d) => d.userId).map((d) => d._id));

    const allStudentIds = [
      ...matchingStudents.map((s) => s._id),
      ...matchingUsers,
    ];

    const searchOrConditions = [
      { thesisTitle: regex },
      { studentId: { $in: allStudentIds } },
      { secondStudentId: { $in: allStudentIds } },
    ];

    if (baseQuery.$and) {
      baseQuery.$and.push({ $or: searchOrConditions });
    } else {
      baseQuery.$and = [{ $or: searchOrConditions }];
    }
  }

  const allAssigned = await Thesis.find(baseQuery)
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
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewers.lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("academicTermId")
    .populate("councilId")
    .lean();

  const idStr = lecturer._id.toString();

  // Annotate user's roles on each thesis
  const results = allAssigned.map((t) => {
    const isSupervisor =
      (t.supervisorId?._id?.toString() || t.supervisorId?.toString()) === idStr;

    const isPrivateRevInArray = Array.isArray(t.reviewers) && t.reviewers.some(
      (r) => ((r.lecturerId?._id?.toString() || r.lecturerId?.toString()) === idStr) && r.isPrivateReviewer
    );
    const isCouncilRevInArray = Array.isArray(t.reviewers) && t.reviewers.some(
      (r) => ((r.lecturerId?._id?.toString() || r.lecturerId?.toString()) === idStr) && r.isCouncilReviewer
    );

    const isReviewer1 =
      (t.reviewer1Id?._id?.toString() || t.reviewer1Id?.toString()) === idStr ||
      isPrivateRevInArray;

    const isReviewer2 =
      (t.reviewer2Id?._id?.toString() || t.reviewer2Id?.toString()) === idStr ||
      isCouncilRevInArray;

    const roles = [];
    if (isSupervisor) roles.push("GVHD");
    if (isReviewer1) roles.push("GVPB_KIN");
    if (isReviewer2) roles.push("GVPB_HOIDONG");

    const isPBKAssigned = Boolean(
      t.reviewer1Id ||
      t.reviewer2Id ||
      (Array.isArray(t.reviewers) && t.reviewers.length > 0) ||
      t.status === "ASSIGNED_REVIEWERS" ||
      t.status === "DEFENSE" ||
      t.status === "COMPLETED"
    );
    const isCompletedOrRejected = ["COMPLETED", "REJECTED"].includes(t.status);
    const isAssignedRev1 = Boolean(
      t.reviewer1Id ||
      (Array.isArray(t.reviewers) && t.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
    );
    const isAssignedRev2 = Boolean(
      t.reviewer2Id ||
      (Array.isArray(t.reviewers) && t.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
    );

    const hasSupervisorGraded = Boolean(
      t.scores?.supervisorScore != null || t.scores?.student1SupervisorScore != null
    );
    const hasReviewer1Graded = Boolean(
      t.scores?.reviewer1Score != null || t.scores?.student1Reviewer1Score != null
    );
    const hasReviewer2Graded = Boolean(
      t.scores?.reviewer2Score != null || t.scores?.student1Reviewer2Score != null
    );
    const hasReviewersGraded =
      (isAssignedRev1 ? hasReviewer1Graded : true) &&
      (isAssignedRev2 ? hasReviewer2Graded : true) &&
      (hasReviewer1Graded || hasReviewer2Graded || t.scores?.reviewerScore != null);
    const isCouncilAssigned = isThesisAssignedToCouncilRoom(t);

    return {
      ...t,
      userRoles: roles,
      isSupervisor,
      isReviewer1,
      isReviewer2,
      isPBKAssigned,
      isCouncilAssigned,
      hasSupervisorGraded,
      hasBothReviewersGraded: hasReviewersGraded,
      hasReviewersGraded,
      canGradeSupervisor: isSupervisor && !isCompletedOrRejected && !isPBKAssigned,
      canGradeReviewer1: isReviewer1 && !isCompletedOrRejected && isPBKAssigned && hasSupervisorGraded && !isCouncilAssigned,
      canGradeReviewer2: isReviewer2 && !isCompletedOrRejected && isPBKAssigned && hasSupervisorGraded && !isCouncilAssigned,
      canGradeCouncil: !isCompletedOrRejected && hasReviewersGraded,
    };
  });

  // Also fetch all active theses so council/room assignments can locate any thesis
  const allThesesQuery = {
    status: {
      $nin: [
        "CANCELLED",
        "REJECTED",
        "WAITING_FOR_STUDENT2_CONFIRMATION",
        "WAITING_FOR_SUPERVISOR_REQUEST",
      ],
    },
  };
  if (academicTermId && academicTermId !== "ALL") {
    allThesesQuery.academicTermId = academicTermId;
  }
  const allTermTheses = await Thesis.find(allThesesQuery)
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
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewers.lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("academicTermId")
    .populate("councilId")
    .lean();

  const allThesesAnnotated = allTermTheses.map((t) => {
    const isSupervisor =
      (t.supervisorId?._id?.toString() || t.supervisorId?.toString()) === idStr;

    const isPrivateRevInArray = Array.isArray(t.reviewers) && t.reviewers.some(
      (r) => ((r.lecturerId?._id?.toString() || r.lecturerId?.toString()) === idStr) && r.isPrivateReviewer
    );
    const isCouncilRevInArray = Array.isArray(t.reviewers) && t.reviewers.some(
      (r) => ((r.lecturerId?._id?.toString() || r.lecturerId?.toString()) === idStr) && r.isCouncilReviewer
    );

    const isReviewer1 =
      (t.reviewer1Id?._id?.toString() || t.reviewer1Id?.toString()) === idStr ||
      isPrivateRevInArray;

    const isReviewer2 =
      (t.reviewer2Id?._id?.toString() || t.reviewer2Id?.toString()) === idStr ||
      isCouncilRevInArray;

    const roles = [];
    if (isSupervisor) roles.push("GVHD");
    if (isReviewer1) roles.push("GVPB_KIN");
    if (isReviewer2) roles.push("GVPB_HOIDONG");

    const isPBKAssigned = Boolean(
      t.reviewer1Id ||
      t.reviewer2Id ||
      (Array.isArray(t.reviewers) && t.reviewers.length > 0) ||
      t.status === "ASSIGNED_REVIEWERS" ||
      t.status === "DEFENSE" ||
      t.status === "COMPLETED"
    );
    const isCompletedOrRejected = ["COMPLETED", "REJECTED"].includes(t.status);
    const isAssignedRev1 = Boolean(
      t.reviewer1Id ||
      (Array.isArray(t.reviewers) && t.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
    );
    const isAssignedRev2 = Boolean(
      t.reviewer2Id ||
      (Array.isArray(t.reviewers) && t.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
    );

    const hasSupervisorGraded = Boolean(
      t.scores?.supervisorScore != null || t.scores?.student1SupervisorScore != null
    );
    const hasReviewer1Graded = Boolean(
      t.scores?.reviewer1Score != null || t.scores?.student1Reviewer1Score != null
    );
    const hasReviewer2Graded = Boolean(
      t.scores?.reviewer2Score != null || t.scores?.student1Reviewer2Score != null
    );
    const hasReviewersGraded =
      (isAssignedRev1 ? hasReviewer1Graded : true) &&
      (isAssignedRev2 ? hasReviewer2Graded : true) &&
      (hasReviewer1Graded || hasReviewer2Graded || t.scores?.reviewerScore != null);
    const isCouncilAssigned = isThesisAssignedToCouncilRoom(t);

    return {
      ...t,
      userRoles: roles,
      isSupervisor,
      isReviewer1,
      isReviewer2,
      isPBKAssigned,
      isCouncilAssigned,
      hasSupervisorGraded,
      hasBothReviewersGraded: hasReviewersGraded,
      hasReviewersGraded,
      canGradeSupervisor: isSupervisor && !isCompletedOrRejected && !isPBKAssigned,
      canGradeReviewer1: isReviewer1 && !isCompletedOrRejected && isPBKAssigned && hasSupervisorGraded && !isCouncilAssigned,
      canGradeReviewer2: isReviewer2 && !isCompletedOrRejected && isPBKAssigned && hasSupervisorGraded && !isCouncilAssigned,
      canGradeCouncil: !isCompletedOrRejected && hasReviewersGraded,
    };
  });

  const supervisedTheses = results.filter((t) => t.isSupervisor);
  const reviewer1Theses = results.filter((t) => t.isReviewer1);
  const reviewer2Theses = results.filter((t) => t.isReviewer2);

  return {
    lecturer: {
      _id: lecturer._id,
      fullName: lecturer.userId?.fullName,
      email: lecturer.userId?.email,
      lecturerCode: lecturer.lecturerCode,
    },
    theses: results,
    allTheses: allThesesAnnotated,
    supervisedTheses,
    reviewer1Theses,
    reviewer2Theses,
    stats: {
      supervisedCount: supervisedTheses.length,
      reviewer1Count: reviewer1Theses.length,
      reviewer2Count: reviewer2Theses.length,
      totalAssigned: results.length,
    },
    totalCount: results.length,
  };
};

// ====================
const assertSupervisorEvaluationWindowOpen = async (thesis, actionLabel = "thao tác đánh giá") => {
  if (!thesis.academicTermId) {
    throw new AppError("Đề tài khóa luận chưa được gắn với học kỳ hợp lệ.", 400, "ACADEMIC_TERM_REQUIRED");
  }

  const term = await AcademicTerm.findById(thesis.academicTermId).select("status code name").lean();
  if (term && term.status === "CLOSED") {
    throw new AppError(
      `Học kỳ (${term.code || term.name || "đã kết thúc"}) đã đóng. Không thể ${actionLabel}.`,
      400,
      "ACADEMIC_TERM_CLOSED",
    );
  }

  const now = new Date();
  const allPeriods = await ThesisGradingPeriod.find({
    academicTermId: thesis.academicTermId,
  });

  if (allPeriods.length === 0) {
    throw new AppError(
      `Chưa tạo thời gian nhập điểm KLTN. Không thể ${actionLabel}.`,
      400,
      "GRADING_PERIOD_CLOSED",
    );
  }

  const activePeriod = allPeriods.find(
    (p) => now >= new Date(p.startDate) && now <= new Date(p.endDate),
  );
  if (!activePeriod) {
    const hasUpcoming = allPeriods.some((p) => now < new Date(p.startDate));
    if (hasUpcoming) {
      throw new AppError(
        `Đợt nhập điểm KLTN chưa bắt đầu. Không thể ${actionLabel}.`,
        400,
        "GRADING_PERIOD_CLOSED",
      );
    }
    throw new AppError(
      `Đợt nhập điểm KLTN đã đóng. Không thể ${actionLabel}.`,
      400,
      "GRADING_PERIOD_CLOSED",
    );
  }
};

const isThesisSupervisorStageLockedByPBK = (thesis) =>
  Boolean(
    thesis.reviewer1Id ||
      thesis.reviewer2Id ||
      (Array.isArray(thesis.reviewers) && thesis.reviewers.length > 0) ||
      thesis.status === "ASSIGNED_REVIEWERS" ||
      thesis.status === "DEFENSE" ||
      thesis.status === "COMPLETED",
  );

const normalizeEvaluationStage = (rawStage) => {
  const normalized = (rawStage || "").toUpperCase().trim();
  if (normalized === "GVHD" || normalized === "SUPERVISOR") return "SUPERVISOR";
  if (
    normalized === "REVIEWER1" ||
    normalized === "REVIEWER_1" ||
    normalized === "GVPB_KIN" ||
    normalized === "REVIEW_BLIND" ||
    normalized === "PRIVATE_REVIEWER"
  ) {
    return "REVIEWER_1";
  }
  if (
    normalized === "REVIEWER2" ||
    normalized === "REVIEWER_2" ||
    normalized === "GVPB_HOIDONG" ||
    normalized === "GVPB_2" ||
    normalized === "GVPB2"
  ) {
    return "REVIEWER_2";
  }
  if (
    normalized === "COUNCIL_MEMBER" ||
    normalized === "GV_HOIDONG" ||
    normalized === "HOIDONG" ||
    normalized === "COUNCIL"
  ) {
    return "COUNCIL";
  }
  return "";
};

const getStageComment = (thesis, stage, lecturerId = null) => {
  if (stage === "SUPERVISOR") return thesis.supervisorComment || null;
  if (stage === "REVIEWER_1") return thesis.reviewer1Comment || null;
  if (stage === "REVIEWER_2") return thesis.reviewer2Comment || null;
  if (stage === "COUNCIL" && lecturerId && Array.isArray(thesis.scores?.councilLecturerScores)) {
    const lecStr = lecturerId.toString();
    const entry = thesis.scores.councilLecturerScores.find(
      (c) => (c.lecturerId?.toString() || c.lecturerId?._id?.toString()) === lecStr,
    );
    return entry?.comment || null;
  }
  return null;
};

// Mark Student Fail Independently (KLTN)
// ====================
const getOfficialFailedStagesForStudent = (scores, studentIndex) => {
  const isSv2 = studentIndex === 2;
  const isFailed = Boolean(isSv2 ? scores?.isStudent2Failed : scores?.isStudent1Failed);
  if (!isFailed) return [];
  const rawStages = isSv2 ? scores?.student2FailedStages : scores?.student1FailedStages;
  const singleStage = isSv2 ? scores?.student2FailedStage : scores?.student1FailedStage;
  const list =
    Array.isArray(rawStages) && rawStages.length > 0
      ? rawStages
      : singleStage
        ? [singleStage]
        : [];
  return list.map((st) => normalizeEvaluationStage(st)).filter(Boolean);
};

const markStudentFail = async (
  thesisId,
  { studentIndex, failReason, requestingUserId, userRole, stage, role, source = null }
) => {
  if (!["LECTURER", "TBM"].includes(userRole)) {
    throw new AppError(
      "Bạn không có quyền thực hiện thao tác đánh dấu rớt sinh viên.",
      403,
      "FORBIDDEN_ROLE"
    );
  }

  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  await assertThesisNotLockedByOldTerm(thesis, {
    studentIndex,
    actionName: "thay đổi trạng thái đánh rớt khóa luận",
  });

  if (thesis.status === "COMPLETED") {
    throw new AppError(
      "Khóa luận đã hoàn thành và không thể thay đổi trạng thái.",
      400
    );
  }

  if (thesis.status === "REJECTED") {
    throw new AppError(
      "Đề tài đã bị từ chối và không thể thay đổi trạng thái đánh rớt.",
      400
    );
  }

  const isSupervisorEvaluationSource = source === "SUPERVISOR_EVALUATION";

  let lecturer = await Lecturer.findOne({ userId: requestingUserId }).populate("userId");
  if (!lecturer) {
    lecturer = await Lecturer.findById(requestingUserId).populate("userId");
  }

  let isAssignedSupervisor = false;
  let isAssignedRev1 = false;
  let isAssignedRev2 = false;
  let isAssignedCouncil = false;

  if (lecturer) {
    const lecIdStr = lecturer._id.toString();
    isAssignedSupervisor = thesis.supervisorId?.toString() === lecIdStr;
    isAssignedRev1 =
      thesis.reviewer1Id?.toString() === lecIdStr ||
      (Array.isArray(thesis.reviewers) &&
        thesis.reviewers.some(
          (r) =>
            r.isPrivateReviewer &&
            (r.lecturerId?.toString() || r.lecturerId?._id?.toString()) === lecIdStr
        ));
    isAssignedRev2 =
      thesis.reviewer2Id?.toString() === lecIdStr ||
      (Array.isArray(thesis.reviewers) &&
        thesis.reviewers.some(
          (r) =>
            r.isCouncilReviewer &&
            (r.lecturerId?.toString() || r.lecturerId?._id?.toString()) === lecIdStr
        ));
    if (thesis.councilId) {
      const councilDoc = await Council.findById(thesis.councilId).select("lecturers").lean();
      if (councilDoc && Array.isArray(councilDoc.lecturers)) {
        isAssignedCouncil = councilDoc.lecturers.some(
          (m) => (m.lecturerId?.toString() || m.lecturerId?._id?.toString()) === lecIdStr
        );
      }
    }
  }

  // Strictly require lecturer assignment to this specific thesis (even for TBM)
  if (!lecturer || (!isAssignedSupervisor && !isAssignedRev1 && !isAssignedRev2 && !isAssignedCouncil)) {
    throw new AppError(
      "Bạn chỉ được đánh dấu rớt cho các đề tài mà bạn được phân công chấm điểm (GVHD, GVPB hoặc Hội đồng).",
      403,
      "FORBIDDEN_NOT_ASSIGNED_GRADER"
    );
  }

  // Determine target stage before enforcing stage-specific permissions (never trust frontend source/role to bypass assignment checks)
  let targetStage = normalizeEvaluationStage(stage || role);
  if (!targetStage) {
    if (isAssignedSupervisor) {
      targetStage = "SUPERVISOR";
    } else if (isAssignedRev1) {
      targetStage = "REVIEWER_1";
    } else if (isAssignedRev2) {
      targetStage = "REVIEWER_2";
    } else if (isAssignedCouncil) {
      targetStage = "COUNCIL";
    }
  }
  if (!targetStage) targetStage = "SUPERVISOR";

  const isSupervisorStageAction =
    targetStage === "SUPERVISOR" || isSupervisorEvaluationSource;

  if (isSupervisorStageAction) {
    targetStage = "SUPERVISOR";
    if (!isAssignedSupervisor) {
      throw new AppError(
        "Chỉ giảng viên hướng dẫn được phân công cho đề tài này mới được thực hiện thao tác đánh dấu rớt.",
        403,
        "FORBIDDEN_NOT_ASSIGNED_SUPERVISOR"
      );
    }
    await assertSupervisorEvaluationWindowOpen(thesis, "đánh dấu rớt sinh viên");
    if (isThesisSupervisorStageLockedByPBK(thesis)) {
      throw new AppError(
        "Đề tài đã được phân công phản biện khóa luận (PBK). GVHD không thể thay đổi kết quả đánh giá.",
        400,
        "SUPERVISOR_STAGE_LOCKED"
      );
    }
    if (thesis.scores?.isSupervisorScoreLocked) {
      throw new AppError(
        "Điểm hướng dẫn của đề tài này đang bị khóa. Không thể đánh dấu rớt.",
        400,
        "SUPERVISOR_SCORE_LOCKED"
      );
    }
  } else {
    const allowedByStage =
      (targetStage === "REVIEWER_1" && isAssignedRev1) ||
      (targetStage === "REVIEWER_2" && isAssignedRev2) ||
      (targetStage === "COUNCIL" && isAssignedCouncil);
    if (!allowedByStage) {
      throw new AppError(
        `Bạn không được phân công chấm điểm ở giai đoạn ${targetStage} cho đề tài này.`,
        403,
        "FORBIDDEN_NOT_ASSIGNED_GRADER"
      );
    }
    await assertDocTermWritable(thesis, "đánh dấu rớt sinh viên khóa luận");
    await assertSupervisorEvaluationWindowOpen(thesis, "đánh dấu rớt sinh viên");

    if (
      (targetStage === "REVIEWER_1" || targetStage === "REVIEWER_2") &&
      isThesisAssignedToCouncilRoom(thesis)
    ) {
      throw new AppError(
        "Đề tài đã được phân công phòng hội đồng bảo vệ. Giảng viên phản biện không thể chấm hoặc chỉnh sửa điểm.",
        400,
        "REVIEWER_STAGE_LOCKED_BY_COUNCIL"
      );
    }

    if (targetStage === "REVIEWER_1" && thesis.scores?.isReviewer1ScoreLocked) {
      throw new AppError(
        "Điểm phản biện kín của đề tài này đang bị khóa. Không thể đánh dấu rớt.",
        400,
        "REVIEWER1_SCORE_LOCKED"
      );
    } else if (targetStage === "REVIEWER_2" && thesis.scores?.isReviewer2ScoreLocked) {
      throw new AppError(
        "Điểm phản biện 2 của đề tài này đang bị khóa. Không thể đánh dấu rớt.",
        400,
        "REVIEWER2_SCORE_LOCKED"
      );
    }
  }

  if (!thesis.scores) {
    thesis.scores = {};
  }

  const isTwo = thesis.studentCount === 2 && thesis.secondStudentId;
  const targetIndex = Number(studentIndex) === 2 ? 2 : 1;

  if (targetIndex === 2 && !isTwo) {
    throw new AppError(
      "Đề tài này chỉ có 1 sinh viên, không thể đánh dấu rớt cho sinh viên 2",
      400
    );
  }

  const studentKey = targetIndex === 2 ? "student2" : "student1";
  const isStagePublished =
    (targetStage === "SUPERVISOR" && Boolean(thesis.publishedScores?.supervisorScore)) ||
    (targetStage === "REVIEWER_1" && (Boolean(thesis.publishedScores?.reviewer1Score) || Boolean(thesis.publishedScores?.reviewerScore))) ||
    (targetStage === "REVIEWER_2" && (Boolean(thesis.publishedScores?.reviewer2Score) || Boolean(thesis.publishedScores?.reviewerScore))) ||
    (targetStage === "COUNCIL" && Boolean(thesis.publishedScores?.councilScore));
  const isStudentPublished =
    Boolean(thesis.publishedScores?.finalScore) ||
    thesis.studentScoreStatus?.[studentKey]?.status === "PUBLISHED" ||
    isStagePublished;

  if (isStudentPublished) {
    throw new AppError(
      "Kết quả của sinh viên này đã được TBM xác nhận/công bố. Không thể thay đổi trạng thái đánh dấu rớt.",
      400,
      "SCORE_ALREADY_PUBLISHED"
    );
  }

  const alreadyFailed =
    targetIndex === 2
      ? Boolean(thesis.scores.isStudent2Failed)
      : Boolean(thesis.scores.isStudent1Failed);
  if (alreadyFailed) {
    throw new AppError(
      `Sinh viên ${targetIndex} đã được đánh dấu rớt trước đó.`,
      400,
      "STUDENT_ALREADY_FAILED"
    );
  }

  const now = new Date();
  const reason = failReason || "Giảng viên đánh dấu không đạt (Rớt)";
  const previousScore =
    targetIndex === 1
      ? (targetStage === "SUPERVISOR"
          ? thesis.scores.student1SupervisorScore
          : targetStage === "REVIEWER_1"
            ? thesis.scores.student1Reviewer1Score
            : targetStage === "REVIEWER_2"
              ? thesis.scores.student1Reviewer2Score
              : targetStage === "COUNCIL"
                ? thesis.scores.student1CouncilScore
                : thesis.scores.student1FinalScore) ?? null
      : (targetStage === "SUPERVISOR"
          ? thesis.scores.student2SupervisorScore
          : targetStage === "REVIEWER_1"
            ? thesis.scores.student2Reviewer1Score
            : targetStage === "REVIEWER_2"
              ? thesis.scores.student2Reviewer2Score
              : targetStage === "COUNCIL"
                ? thesis.scores.student2CouncilScore
                : thesis.scores.student2FinalScore) ?? null;
  const previousStudentStatus =
    thesis.studentScoreStatus?.[studentKey]?.status || "UNGRADED";

  if (targetIndex === 1) {
    thesis.scores.isStudent1Failed = true;
    thesis.scores.isStudent1Reopened = false;
    thesis.scores.student1ReopenedAt = null;
    thesis.scores.student1ReopenedBy = null;
    thesis.scores.student1ReopenedStage = null;
    thesis.scores.student1FailReason = reason;
    thesis.scores.student1FailedBy = lecturer ? lecturer._id : null;
    thesis.scores.student1FailedAt = now;
    thesis.scores.student1FailedStage = targetStage;
    if (!Array.isArray(thesis.scores.student1FailedStages)) {
      thesis.scores.student1FailedStages = [];
    }
    if (!thesis.scores.student1FailedStages.includes(targetStage)) {
      thesis.scores.student1FailedStages.push(targetStage);
    }

    // Gán 0 đúng tại cột điểm thành phần đang thao tác
    if (targetStage === "SUPERVISOR") {
      thesis.scores.student1SupervisorScore = 0;
    } else if (targetStage === "REVIEWER_1") {
      thesis.scores.student1Reviewer1Score = 0;
      thesis.scores.student1ReviewerScore = 0;
    } else if (targetStage === "REVIEWER_2") {
      thesis.scores.student1Reviewer2Score = 0;
      thesis.scores.student1ReviewerScore = 0;
    } else if (targetStage === "COUNCIL") {
      thesis.scores.student1CouncilScore = 0;
      if (Array.isArray(thesis.scores.councilLecturerScores)) {
        thesis.scores.councilLecturerScores.forEach((c) => {
          if (!lecturer || (c.lecturerId?.toString() || c.lecturerId?._id?.toString()) === lecturer._id.toString()) {
            c.student1Score = 0;
          }
          if (isTwo && !thesis.scores.isStudent2Failed) {
            c.score = c.student2Score ?? null;
          } else if (!isTwo || thesis.scores.isStudent2Failed) {
            c.score = 0;
          }
        });
      }
    }
    // Điểm tổng kết của SV bị rớt là 0
    thesis.scores.student1FinalScore = 0;
  } else {
    thesis.scores.isStudent2Failed = true;
    thesis.scores.isStudent2Reopened = false;
    thesis.scores.student2ReopenedAt = null;
    thesis.scores.student2ReopenedBy = null;
    thesis.scores.student2ReopenedStage = null;
    thesis.scores.student2FailReason = reason;
    thesis.scores.student2FailedBy = lecturer ? lecturer._id : null;
    thesis.scores.student2FailedAt = now;
    thesis.scores.student2FailedStage = targetStage;
    if (!Array.isArray(thesis.scores.student2FailedStages)) {
      thesis.scores.student2FailedStages = [];
    }
    if (!thesis.scores.student2FailedStages.includes(targetStage)) {
      thesis.scores.student2FailedStages.push(targetStage);
    }

    // Gán 0 đúng tại cột điểm thành phần đang thao tác
    if (targetStage === "SUPERVISOR") {
      thesis.scores.student2SupervisorScore = 0;
    } else if (targetStage === "REVIEWER_1") {
      thesis.scores.student2Reviewer1Score = 0;
      thesis.scores.student2ReviewerScore = 0;
    } else if (targetStage === "REVIEWER_2") {
      thesis.scores.student2Reviewer2Score = 0;
      thesis.scores.student2ReviewerScore = 0;
    } else if (targetStage === "COUNCIL") {
      thesis.scores.student2CouncilScore = 0;
      if (Array.isArray(thesis.scores.councilLecturerScores)) {
        thesis.scores.councilLecturerScores.forEach((c) => {
          if (!lecturer || (c.lecturerId?.toString() || c.lecturerId?._id?.toString()) === lecturer._id.toString()) {
            c.student2Score = 0;
          }
          if (!thesis.scores.isStudent1Failed) {
            c.score = c.student1Score ?? null;
          } else {
            c.score = 0;
          }
        });
      }
    }
    // Điểm tổng kết của SV bị rớt là 0
    thesis.scores.student2FinalScore = 0;
  }

  const s1Failed = Boolean(thesis.scores.isStudent1Failed);
  const s2Failed = Boolean(thesis.scores.isStudent2Failed);

  if (isTwo) {
    if (s1Failed && !s2Failed) {
      thesis.scores.supervisorScore = thesis.scores.student2SupervisorScore ?? null;
      thesis.scores.reviewer1Score = thesis.scores.student2Reviewer1Score ?? null;
      thesis.scores.reviewer2Score = thesis.scores.student2Reviewer2Score ?? null;
      thesis.scores.reviewerScore = thesis.scores.student2ReviewerScore ?? null;
      thesis.scores.councilScore = thesis.scores.student2CouncilScore ?? null;
      thesis.scores.finalScore = thesis.scores.student2FinalScore ?? null;
    } else if (s2Failed && !s1Failed) {
      thesis.scores.supervisorScore = thesis.scores.student1SupervisorScore ?? null;
      thesis.scores.reviewer1Score = thesis.scores.student1Reviewer1Score ?? null;
      thesis.scores.reviewer2Score = thesis.scores.student1Reviewer2Score ?? null;
      thesis.scores.reviewerScore = thesis.scores.student1ReviewerScore ?? null;
      thesis.scores.councilScore = thesis.scores.student1CouncilScore ?? null;
      thesis.scores.finalScore = thesis.scores.student1FinalScore ?? null;
    } else if (s1Failed && s2Failed) {
      if (targetStage === "SUPERVISOR") {
        thesis.scores.supervisorScore = 0;
      } else if (targetStage === "REVIEWER_1") {
        thesis.scores.reviewer1Score = 0;
        thesis.scores.reviewerScore = 0;
      } else if (targetStage === "REVIEWER_2") {
        thesis.scores.reviewer2Score = 0;
        thesis.scores.reviewerScore = 0;
      } else if (targetStage === "COUNCIL") {
        thesis.scores.councilScore = 0;
      }
      thesis.scores.finalScore = 0;
      thesis.status = "GRADED";
    }
  } else {
    if (s1Failed) {
      if (targetStage === "SUPERVISOR") {
        thesis.scores.supervisorScore = 0;
      } else if (targetStage === "REVIEWER_1") {
        thesis.scores.reviewer1Score = 0;
        thesis.scores.reviewerScore = 0;
      } else if (targetStage === "REVIEWER_2") {
        thesis.scores.reviewer2Score = 0;
        thesis.scores.reviewerScore = 0;
      } else if (targetStage === "COUNCIL") {
        thesis.scores.councilScore = 0;
      }
      thesis.scores.finalScore = 0;
      thesis.status = "GRADED";
    }
  }

  const targetStudentId = targetIndex === 2 ? thesis.secondStudentId : thesis.studentId;
  const historyEntry = {
    studentId: targetStudentId || null,
    studentIndex: targetIndex,
    action: "MARK_FAIL",
    performedBy: requestingUserId || null,
    performedRole: userRole || "TBM",
    performedAt: now,
    previousScore,
    newScore: 0,
    previousStatus: previousStudentStatus,
    newStatus: "FAIL",
    reason,
    details: {
      stage: targetStage,
      lecturerId: lecturer?._id || null,
      source: source || null,
    },
  };

  const failedField = targetIndex === 2 ? "scores.isStudent2Failed" : "scores.isStudent1Failed";
  const updated = await Thesis.findOneAndUpdate(
    {
      _id: thesis._id,
      [failedField]: { $ne: true },
      status: { $nin: ["COMPLETED", "REJECTED"] },
    },
    {
      $set: {
        scores: thesis.scores,
        status: thesis.status,
      },
      $push: {
        scoreHistory: historyEntry,
      },
    },
    { new: true }
  );

  if (!updated) {
    throw new AppError(
      `Sinh viên ${targetIndex} đã được đánh dấu rớt trước đó hoặc trạng thái đề tài đã thay đổi.`,
      409,
      "MARK_FAIL_CONFLICT"
    );
  }

  return await Thesis.findById(thesis._id)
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
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("councilId");
};

// ====================
// Unmark Student Fail (Bỏ đánh rớt / Mở lại đánh giá độc lập cho sinh viên KLTN)
// ====================
const unmarkStudentFail = async (
  thesisId,
  { studentIndex, requestingUserId, userRole, stage = null, role = null, source = null }
) => {
  // CHỈ Trưởng Bộ Môn (TBM) mới có quyền bỏ đánh rớt (trên tất cả đề tài KLTN)
  if (userRole !== "TBM") {
    throw new AppError(
      "Chỉ Trưởng Bộ Môn (TBM) mới có quyền bỏ đánh rớt / mở lại đánh giá cho sinh viên.",
      403,
      "FORBIDDEN_ROLE"
    );
  }

  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  await assertThesisNotLockedByOldTerm(thesis, {
    studentIndex,
    actionName: "bỏ đánh rớt khóa luận",
  });

  if (thesis.status === "COMPLETED") {
    throw new AppError("Khóa luận đã hoàn thành và không thể thay đổi trạng thái.", 400);
  }

  const requestedStage = normalizeEvaluationStage(stage || role);

  let lecturer = await Lecturer.findOne({ userId: requestingUserId }).select("_id").lean();
  if (!lecturer) {
    lecturer = await Lecturer.findById(requestingUserId).select("_id").lean();
  }

  if (!thesis.scores) {
    thesis.scores = {};
  }

  const isTwo = thesis.studentCount === 2 && thesis.secondStudentId;
  const targetIndex = Number(studentIndex) === 2 ? 2 : 1;

  if (targetIndex === 2 && !isTwo) {
    throw new AppError("Đề tài này chỉ có 1 sinh viên, không thể thao tác trên sinh viên 2", 400);
  }

  const isCurrentlyFailed =
    targetIndex === 2
      ? Boolean(thesis.scores.isStudent2Failed)
      : Boolean(thesis.scores.isStudent1Failed);

  if (!isCurrentlyFailed) {
    throw new AppError(
      `Sinh viên ${targetIndex} hiện không ở trạng thái bị đánh dấu rớt.`,
      400,
      "STUDENT_NOT_FAILED"
    );
  }

  const prevStage =
    targetIndex === 1
      ? thesis.scores.student1FailedStage || "SUPERVISOR"
      : thesis.scores.student2FailedStage || "SUPERVISOR";
  const rawPrevStages =
    targetIndex === 1
      ? thesis.scores.student1FailedStages
      : thesis.scores.student2FailedStages;
  const prevStages = (
    Array.isArray(rawPrevStages) && rawPrevStages.length > 0 ? rawPrevStages : [prevStage]
  )
    .map((st) => normalizeEvaluationStage(st) || st)
    .filter(Boolean);

  const targetStage = requestedStage || prevStage || "SUPERVISOR";

  const studentKey = targetIndex === 2 ? "student2" : "student1";
  const isStudentPublished =
    Boolean(thesis.publishedScores?.finalScore) ||
    thesis.studentScoreStatus?.[studentKey]?.status === "PUBLISHED";

  if (isStudentPublished) {
    throw new AppError(
      "Kết quả của sinh viên này đã được TBM xác nhận/công bố. Không thể bỏ đánh rớt trái quy trình.",
      400,
      "SCORE_ALREADY_PUBLISHED"
    );
  }

  const now = new Date();
  const previousFailedBy =
    targetIndex === 1 ? thesis.scores.student1FailedBy || null : thesis.scores.student2FailedBy || null;
  const previousFailedAt =
    targetIndex === 1 ? thesis.scores.student1FailedAt || null : thesis.scores.student2FailedAt || null;
  const previousFailReason =
    targetIndex === 1 ? thesis.scores.student1FailReason || null : thesis.scores.student2FailReason || null;
  const previousComment = getStageComment(thesis, targetStage, lecturer?._id || requestingUserId);
  const previousStageScore =
    targetIndex === 1
      ? (targetStage === "SUPERVISOR"
          ? thesis.scores.student1SupervisorScore
          : targetStage === "REVIEWER_1"
            ? thesis.scores.student1Reviewer1Score
            : targetStage === "REVIEWER_2"
              ? thesis.scores.student1Reviewer2Score
              : targetStage === "COUNCIL"
                ? thesis.scores.student1CouncilScore
                : thesis.scores.student1FinalScore) ?? 0
      : (targetStage === "SUPERVISOR"
          ? thesis.scores.student2SupervisorScore
          : targetStage === "REVIEWER_1"
            ? thesis.scores.student2Reviewer1Score
            : targetStage === "REVIEWER_2"
              ? thesis.scores.student2Reviewer2Score
              : targetStage === "COUNCIL"
                ? thesis.scores.student2CouncilScore
                : thesis.scores.student2FinalScore) ?? 0;

  // TBM unmarks fail completely across all failed stages for the target student
  const stagesToReset = prevStages.length > 0 ? prevStages : [targetStage];

  const isAssignedPB1 = Boolean(
    thesis.reviewer1Id ||
    (Array.isArray(thesis.reviewers) && thesis.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
  );
  const isAssignedPB2 = Boolean(
    thesis.reviewer2Id ||
    (Array.isArray(thesis.reviewers) && thesis.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
  );

  if (targetIndex === 1) {
    thesis.scores.isStudent1Failed = false;
    thesis.scores.student1FailReason = null;
    thesis.scores.student1FailedBy = null;
    thesis.scores.student1FailedAt = null;
    thesis.scores.student1FailedStage = null;
    thesis.scores.student1FailedStages = [];
    thesis.scores.isStudent1Reopened = true;
    thesis.scores.student1ReopenedAt = now;
    thesis.scores.student1ReopenedBy = requestingUserId || null;
    thesis.scores.student1ReopenedStage = targetStage;

    // Chỉ gỡ điểm 0 tại đúng giai đoạn bị đánh dấu rớt của SV1; không đụng điểm các vai trò khác và không đụng SV2
    if (stagesToReset.includes("SUPERVISOR")) {
      thesis.scores.student1SupervisorScore = null;
    }
    if (stagesToReset.includes("REVIEWER_1")) {
      thesis.scores.student1Reviewer1Score = null;
    }
    if (stagesToReset.includes("REVIEWER_2")) {
      thesis.scores.student1Reviewer2Score = null;
    }
    if (stagesToReset.includes("REVIEWER_1") || stagesToReset.includes("REVIEWER_2")) {
      const s1_pb1 = thesis.scores.student1Reviewer1Score;
      const s1_pb2 = thesis.scores.student1Reviewer2Score;
      if (isAssignedPB1 && isAssignedPB2) {
        thesis.scores.student1ReviewerScore =
          s1_pb1 != null && s1_pb2 != null ? Number(((s1_pb1 + s1_pb2) / 2).toFixed(2)) : null;
      } else if (isAssignedPB1) {
        thesis.scores.student1ReviewerScore = s1_pb1 ?? null;
      } else if (isAssignedPB2) {
        thesis.scores.student1ReviewerScore = s1_pb2 ?? null;
      } else {
        thesis.scores.student1ReviewerScore = null;
      }
    }
    if (stagesToReset.includes("COUNCIL")) {
      if (Array.isArray(thesis.scores.councilLecturerScores)) {
        thesis.scores.councilLecturerScores.forEach((c) => {
          if (c.student1Score === 0) {
            c.student1Score = null;
          }
          const cS1 = c.student1Score;
          const cS2 = isTwo && !thesis.scores.isStudent2Failed ? c.student2Score : null;
          if (cS1 != null && cS2 != null) {
            c.score = Number(((cS1 + cS2) / 2).toFixed(2));
          } else {
            c.score = cS1 ?? cS2 ?? null;
          }
        });
        const s1List = thesis.scores.councilLecturerScores
          .map((e) => e.student1Score)
          .filter((v) => v !== null && v !== undefined);
        thesis.scores.student1CouncilScore =
          s1List.length >= 2
            ? Number((s1List.reduce((acc, curr) => acc + Number(curr), 0) / s1List.length).toFixed(2))
            : null;
      } else {
        thesis.scores.student1CouncilScore = null;
      }
    }
    const s1Sup = thesis.scores.student1SupervisorScore;
    const s1Rev = thesis.scores.student1ReviewerScore;
    const s1Coun = thesis.scores.student1CouncilScore;
    thesis.scores.student1FinalScore =
      s1Sup != null && s1Rev != null && s1Coun != null
        ? Number((s1Sup * 0.5 + s1Rev * 0.3 + s1Coun * 0.2).toFixed(2))
        : null;
  } else {
    thesis.scores.isStudent2Failed = false;
    thesis.scores.student2FailReason = null;
    thesis.scores.student2FailedBy = null;
    thesis.scores.student2FailedAt = null;
    thesis.scores.student2FailedStage = null;
    thesis.scores.student2FailedStages = [];
    thesis.scores.isStudent2Reopened = true;
    thesis.scores.student2ReopenedAt = now;
    thesis.scores.student2ReopenedBy = requestingUserId || null;
    thesis.scores.student2ReopenedStage = targetStage;

    // Chỉ gỡ điểm 0 tại đúng giai đoạn bị đánh dấu rớt của SV2; không đụng điểm các vai trò khác và không đụng SV1
    if (stagesToReset.includes("SUPERVISOR")) {
      thesis.scores.student2SupervisorScore = null;
    }
    if (stagesToReset.includes("REVIEWER_1")) {
      thesis.scores.student2Reviewer1Score = null;
    }
    if (stagesToReset.includes("REVIEWER_2")) {
      thesis.scores.student2Reviewer2Score = null;
    }
    if (stagesToReset.includes("REVIEWER_1") || stagesToReset.includes("REVIEWER_2")) {
      const s2_pb1 = thesis.scores.student2Reviewer1Score;
      const s2_pb2 = thesis.scores.student2Reviewer2Score;
      if (isAssignedPB1 && isAssignedPB2) {
        thesis.scores.student2ReviewerScore =
          s2_pb1 != null && s2_pb2 != null ? Number(((s2_pb1 + s2_pb2) / 2).toFixed(2)) : null;
      } else if (isAssignedPB1) {
        thesis.scores.student2ReviewerScore = s2_pb1 ?? null;
      } else if (isAssignedPB2) {
        thesis.scores.student2ReviewerScore = s2_pb2 ?? null;
      } else {
        thesis.scores.student2ReviewerScore = null;
      }
    }
    if (stagesToReset.includes("COUNCIL")) {
      if (Array.isArray(thesis.scores.councilLecturerScores)) {
        thesis.scores.councilLecturerScores.forEach((c) => {
          if (c.student2Score === 0) {
            c.student2Score = null;
          }
          const cS1 = !thesis.scores.isStudent1Failed ? c.student1Score : null;
          const cS2 = c.student2Score;
          if (cS1 != null && cS2 != null) {
            c.score = Number(((cS1 + cS2) / 2).toFixed(2));
          } else {
            c.score = cS1 ?? cS2 ?? null;
          }
        });
        const s2List = thesis.scores.councilLecturerScores
          .map((e) => e.student2Score)
          .filter((v) => v !== null && v !== undefined);
        thesis.scores.student2CouncilScore =
          s2List.length >= 2
            ? Number((s2List.reduce((acc, curr) => acc + Number(curr), 0) / s2List.length).toFixed(2))
            : null;
      } else {
        thesis.scores.student2CouncilScore = null;
      }
    }
    const s2Sup = thesis.scores.student2SupervisorScore;
    const s2Rev = thesis.scores.student2ReviewerScore;
    const s2Coun = thesis.scores.student2CouncilScore;
    thesis.scores.student2FinalScore =
      s2Sup != null && s2Rev != null && s2Coun != null
        ? Number((s2Sup * 0.5 + s2Rev * 0.3 + s2Coun * 0.2).toFixed(2))
        : null;
  }

  // Recompute group scores without modifying the other student's individual scores
  const s1Failed = Boolean(thesis.scores.isStudent1Failed);
  const s2Failed = Boolean(thesis.scores.isStudent2Failed);

  if (isTwo) {
    if (!s1Failed && !s2Failed) {
      const s1_sup = thesis.scores.student1SupervisorScore;
      const s2_sup = thesis.scores.student2SupervisorScore;
      if (s1_sup != null && s2_sup != null) {
        thesis.scores.supervisorScore = Number(((s1_sup + s2_sup) / 2).toFixed(2));
      } else {
        thesis.scores.supervisorScore = s1_sup ?? s2_sup ?? null;
      }

      const s1_r1 = thesis.scores.student1Reviewer1Score;
      const s2_r1 = thesis.scores.student2Reviewer1Score;
      if (s1_r1 != null && s2_r1 != null) {
        thesis.scores.reviewer1Score = Number(((s1_r1 + s2_r1) / 2).toFixed(2));
      } else {
        thesis.scores.reviewer1Score = s1_r1 ?? s2_r1 ?? null;
      }

      const s1_r2 = thesis.scores.student1Reviewer2Score;
      const s2_r2 = thesis.scores.student2Reviewer2Score;
      if (s1_r2 != null && s2_r2 != null) {
        thesis.scores.reviewer2Score = Number(((s1_r2 + s2_r2) / 2).toFixed(2));
      } else {
        thesis.scores.reviewer2Score = s1_r2 ?? s2_r2 ?? null;
      }

      const s1_rev = thesis.scores.student1ReviewerScore;
      const s2_rev = thesis.scores.student2ReviewerScore;
      if (s1_rev != null && s2_rev != null) {
        thesis.scores.reviewerScore = Number(((s1_rev + s2_rev) / 2).toFixed(2));
      } else {
        thesis.scores.reviewerScore = s1_rev ?? s2_rev ?? null;
      }

      const s1_coun = thesis.scores.student1CouncilScore;
      const s2_coun = thesis.scores.student2CouncilScore;
      if (s1_coun != null && s2_coun != null) {
        thesis.scores.councilScore = Number(((s1_coun + s2_coun) / 2).toFixed(2));
      } else {
        thesis.scores.councilScore = s1_coun ?? s2_coun ?? null;
      }

      const s1_fin = thesis.scores.student1FinalScore;
      const s2_fin = thesis.scores.student2FinalScore;
      if (s1_fin != null && s2_fin != null) {
        thesis.scores.finalScore = Number(((s1_fin + s2_fin) / 2).toFixed(2));
        thesis.status = "GRADED";
      } else {
        thesis.scores.finalScore = null;
      }
    } else if (s1Failed && !s2Failed) {
      thesis.scores.supervisorScore = thesis.scores.student2SupervisorScore ?? null;
      thesis.scores.reviewer1Score = thesis.scores.student2Reviewer1Score ?? null;
      thesis.scores.reviewer2Score = thesis.scores.student2Reviewer2Score ?? null;
      thesis.scores.reviewerScore = thesis.scores.student2ReviewerScore ?? null;
      thesis.scores.councilScore = thesis.scores.student2CouncilScore ?? null;
      thesis.scores.finalScore = thesis.scores.student2FinalScore ?? null;
    } else if (s2Failed && !s1Failed) {
      thesis.scores.supervisorScore = thesis.scores.student1SupervisorScore ?? null;
      thesis.scores.reviewer1Score = thesis.scores.student1Reviewer1Score ?? null;
      thesis.scores.reviewer2Score = thesis.scores.student1Reviewer2Score ?? null;
      thesis.scores.reviewerScore = thesis.scores.student1ReviewerScore ?? null;
      thesis.scores.councilScore = thesis.scores.student1CouncilScore ?? null;
      thesis.scores.finalScore = thesis.scores.student1FinalScore ?? null;
    }
  } else {
    thesis.scores.supervisorScore = thesis.scores.student1SupervisorScore ?? null;
    thesis.scores.reviewer1Score = thesis.scores.student1Reviewer1Score ?? null;
    thesis.scores.reviewer2Score = thesis.scores.student1Reviewer2Score ?? null;
    thesis.scores.reviewerScore = thesis.scores.student1ReviewerScore ?? null;
    thesis.scores.councilScore = thesis.scores.student1CouncilScore ?? null;
    thesis.scores.finalScore = thesis.scores.student1FinalScore ?? null;
  }

  // Restore thesis status if it was REJECTED or became GRADED solely due to fail-marking
  const noFinalScoresRemaining =
    thesis.scores.finalScore == null &&
    thesis.scores.student1FinalScore == null &&
    thesis.scores.student2FinalScore == null;
  if (thesis.status === "REJECTED" || (thesis.status === "GRADED" && noFinalScoresRemaining)) {
    if (thesis.councilId) {
      thesis.status = "IN_PROGRESS";
    } else if (
      thesis.reviewer1Id ||
      thesis.reviewer2Id ||
      (Array.isArray(thesis.reviewers) && thesis.reviewers.length > 0)
    ) {
      thesis.status = "ASSIGNED_REVIEWERS";
    } else {
      thesis.status = "APPROVED";
    }
  }

  const targetStudentId = targetIndex === 2 ? thesis.secondStudentId : thesis.studentId;
  const historyEntry = {
    studentId: targetStudentId || null,
    studentIndex: targetIndex,
    action: "UNMARK_FAIL",
    performedBy: requestingUserId || null,
    performedRole: userRole || "TBM",
    performedAt: now,
    previousScore: previousStageScore,
    newScore: null,
    previousStatus: "FAIL",
    newStatus: "REOPENED",
    reason: "TBM bỏ đánh rớt / mở lại đánh giá cho sinh viên",
    details: {
      stage: targetStage,
      lecturerId: lecturer?._id || null,
      source: source || null,
      previousFailedBy,
      previousFailedAt,
      previousFailReason,
      previousFailedStage: prevStage || null,
      previousComment,
    },
  };

  const failedField = targetIndex === 2 ? "scores.isStudent2Failed" : "scores.isStudent1Failed";
  const updated = await Thesis.findOneAndUpdate(
    {
      _id: thesis._id,
      [failedField]: true,
      status: { $ne: "COMPLETED" },
    },
    {
      $set: {
        scores: thesis.scores,
        status: thesis.status,
      },
      $push: {
        scoreHistory: historyEntry,
      },
    },
    { new: true }
  );

  if (!updated) {
    throw new AppError(
      `Sinh viên ${targetIndex} đã được mở lại đánh giá trước đó hoặc trạng thái đề tài đã thay đổi.`,
      409,
      "REOPEN_CONFLICT"
    );
  }

  return await Thesis.findById(thesis._id)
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
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("councilId");
};

// ====================
// 2. Grade Thesis by Lecturer
// ====================
const gradeThesisByLecturer = async (
  thesisId,
  arg2,
  arg3 = {},
) => {
  let requestingUserId;
  let payload;
  if (typeof arg2 === "object" && arg2 !== null) {
    payload = arg2;
    requestingUserId = arg2.userId || arg2.requestingUserId;
  } else {
    requestingUserId = arg2;
    payload = arg3;
  }

  const { role, roleType, score, student1Score, student2Score, comment, userRole } = payload;
  const activeRole = role || roleType || "SUPERVISOR";

  if (userRole !== "TBM" && userRole !== "LECTURER") {
    throw new AppError("Bạn không có quyền thực hiện thao tác này", 403, "FORBIDDEN_ROLE");
  }
  const isAdminOrTbm = userRole === "TBM";

  let lecturer = await Lecturer.findOne({ userId: requestingUserId }).populate(
    "userId",
  );
  if (!lecturer) {
    lecturer = await Lecturer.findById(requestingUserId).populate("userId");
  }
  if (!lecturer && !isAdminOrTbm) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  // Giảng viên chỉ được chấm trong học kỳ chưa đóng (ACTIVE); TBM được phép nhập điểm cho kỳ cũ chưa công bố
  if (!thesis.academicTermId) {
    throw new AppError("Đề tài khóa luận chưa được gắn với học kỳ hợp lệ.", 400, "ACADEMIC_TERM_REQUIRED");
  }
  if (!isAdminOrTbm) {
    await assertDocTermWritable(thesis, "chấm điểm khóa luận");
  }
  await assertThesisNotLockedByOldTerm(thesis, {
    actionName: "chỉnh sửa điểm khóa luận",
  });

  // 1. RULE: Permanent Lock if Thesis is COMPLETED or already published (must use adjust API)
  if (thesis.status === "COMPLETED" || thesis.publishedScores?.finalScore) {
    throw new AppError(
      "Điểm khóa luận đã được công bố/hoàn tất. Vui lòng sử dụng chức năng điều chỉnh điểm đã công bố.",
      400,
      "SCORE_ALREADY_PUBLISHED",
    );
  }
  if (thesis.status === "REJECTED") {
    throw new AppError(
      "Đề tài đã bị từ chối / không đạt (FAIL). Không thể nhập hoặc chỉnh sửa điểm.",
      400,
    );
  }

  const hasExplicitS1 =
    student1Score !== undefined && student1Score !== null && student1Score !== "";
  const hasExplicitS2 =
    student2Score !== undefined && student2Score !== null && student2Score !== "";
  const s1 = hasExplicitS1
    ? Number(student1Score)
    : !hasExplicitS2 && score !== undefined && score !== null && score !== ""
    ? Number(score)
    : null;
  const s2 = hasExplicitS2 ? Number(student2Score) : null;

  if (s1 !== null && (isNaN(s1) || s1 < 0 || s1 > 10)) {
    throw new AppError("Điểm sinh viên 1 phải từ 0 đến 10", 400);
  }
  if (s2 !== null && (isNaN(s2) || s2 < 0 || s2 > 10)) {
    throw new AppError("Điểm sinh viên 2 phải từ 0 đến 10", 400);
  }

  const effectiveScore =
    s1 !== null && s2 !== null
      ? Number(((s1 + s2) / 2).toFixed(2))
      : s1 !== null
      ? s1
      : s2 !== null
      ? s2
      : null;

  if (effectiveScore === null) {
    throw new AppError("Vui lòng nhập điểm đánh giá hợp lệ (0 - 10)", 400);
  }

  const lecIdStr = lecturer?._id?.toString() || null;

  if (!thesis.scores) {
    thesis.scores = {};
  }

  const normalizedActiveStage = normalizeEvaluationStage(activeRole) || "SUPERVISOR";
  const wasStudent1Reopened = Boolean(thesis.scores.isStudent1Reopened);
  const wasStudent2Reopened = Boolean(thesis.scores.isStudent2Reopened);
  const prevReopenMeta1 = {
    reopenedAt: thesis.scores.student1ReopenedAt || null,
    reopenedBy: thesis.scores.student1ReopenedBy || null,
    reopenedStage: thesis.scores.student1ReopenedStage || null,
  };
  const prevReopenMeta2 = {
    reopenedAt: thesis.scores.student2ReopenedAt || null,
    reopenedBy: thesis.scores.student2ReopenedBy || null,
    reopenedStage: thesis.scores.student2ReopenedStage || null,
  };
  const prevS1StageScore =
    normalizedActiveStage === "SUPERVISOR"
      ? thesis.scores.student1SupervisorScore
      : normalizedActiveStage === "REVIEWER_1"
        ? thesis.scores.student1Reviewer1Score
        : normalizedActiveStage === "REVIEWER_2"
          ? thesis.scores.student1Reviewer2Score
          : normalizedActiveStage === "COUNCIL"
            ? thesis.scores.student1CouncilScore
            : null;
  const prevS2StageScore =
    normalizedActiveStage === "SUPERVISOR"
      ? thesis.scores.student2SupervisorScore
      : normalizedActiveStage === "REVIEWER_1"
        ? thesis.scores.student2Reviewer1Score
        : normalizedActiveStage === "REVIEWER_2"
          ? thesis.scores.student2Reviewer2Score
          : normalizedActiveStage === "COUNCIL"
            ? thesis.scores.student2CouncilScore
            : null;
  const prevStageComment = getStageComment(thesis, normalizedActiveStage, lecturer?._id || requestingUserId);

  // Check Grading Period for Thesis (Enforced for all roles: GVHD, GVPB1, GVPB2, Council)
  const now = new Date();
  if (thesis.academicTermId) {
    const allPeriods = await ThesisGradingPeriod.find({
      academicTermId: thesis.academicTermId,
    });

    if (allPeriods.length === 0) {
      throw new AppError("Chưa tạo thời gian nhập điểm KLTN. Chưa thể chấm điểm.", 400);
    }

    const activePeriod = allPeriods.find(
      (p) => now >= new Date(p.startDate) && now <= new Date(p.endDate),
    );
    if (!activePeriod) {
      const hasUpcoming = allPeriods.some((p) => now < new Date(p.startDate));
      if (hasUpcoming) {
        throw new AppError("Đợt nhập điểm KLTN chưa bắt đầu.", 400);
      }
      throw new AppError("Đã hết thời gian nhập điểm KLTN. Không thể nhập hoặc chỉnh sửa điểm.", 400);
    }
  }

  const isPBKAssigned = Boolean(
    thesis.reviewer1Id ||
    thesis.reviewer2Id ||
    (Array.isArray(thesis.reviewers) && thesis.reviewers.length > 0) ||
    thesis.status === "ASSIGNED_REVIEWERS" ||
    thesis.status === "DEFENSE"
  );
  const isAssignedRev1 = Boolean(
    thesis.reviewer1Id ||
    (Array.isArray(thesis.reviewers) && thesis.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
  );
  const isAssignedRev2 = Boolean(
    thesis.reviewer2Id ||
    (Array.isArray(thesis.reviewers) && thesis.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
  );

  const hasSupervisorGraded = Boolean(
    thesis.scores?.supervisorScore != null ||
    thesis.scores?.student1SupervisorScore != null ||
    thesis.scores?.student2SupervisorScore != null
  );
  const hasReviewer1Graded = Boolean(
    thesis.scores?.reviewer1Score != null ||
    thesis.scores?.student1Reviewer1Score != null ||
    thesis.scores?.student2Reviewer1Score != null
  );
  const hasReviewer2Graded = Boolean(
    thesis.scores?.reviewer2Score != null ||
    thesis.scores?.student1Reviewer2Score != null ||
    thesis.scores?.student2Reviewer2Score != null
  );
  const hasReviewersGraded =
    (isAssignedRev1 ? hasReviewer1Graded : true) &&
    (isAssignedRev2 ? hasReviewer2Graded : true) &&
    (hasReviewer1Graded || hasReviewer2Graded || thesis.scores?.reviewerScore != null);

  // Official fail-stage classification (strictly from studentXFailedStage / studentXFailedStages, never inferred from score === 0)
  const sv1FailedStages = getOfficialFailedStagesForStudent(thesis.scores, 1);
  const sv2FailedStages = getOfficialFailedStagesForStudent(thesis.scores, 2);
  const sv1FailedAtSupervisor = sv1FailedStages.includes("SUPERVISOR");
  const sv2FailedAtSupervisor = sv2FailedStages.includes("SUPERVISOR");
  const sv1FailedAtReviewer =
    sv1FailedStages.includes("REVIEWER_1") || sv1FailedStages.includes("REVIEWER_2");
  const sv2FailedAtReviewer =
    sv2FailedStages.includes("REVIEWER_1") || sv2FailedStages.includes("REVIEWER_2");
  const sv1BlockedAtReviewer = Boolean(thesis.scores.isStudent1Failed) && (sv1FailedAtSupervisor || sv1FailedAtReviewer);
  const sv2BlockedAtReviewer = Boolean(thesis.scores.isStudent2Failed) && (sv2FailedAtSupervisor || sv2FailedAtReviewer);
  const sv1BlockedAtCouncil = Boolean(thesis.scores.isStudent1Failed);
  const sv2BlockedAtCouncil = Boolean(thesis.scores.isStudent2Failed);

  if (activeRole === "SUPERVISOR" || activeRole === "GVHD") {
    if (isPBKAssigned) {
      throw new AppError(
        "Đề tài đã được phân công phản biện khóa luận (PBK). Giảng viên hướng dẫn không thể chỉnh sửa điểm.",
        400,
      );
    }
    const isSup = Boolean(
      lecIdStr && (thesis.supervisorId?._id || thesis.supervisorId)?.toString() === lecIdStr,
    );
    if (!isAdminOrTbm && !isSup) {
      throw new AppError(
        "Bạn không phải là giảng viên hướng dẫn của đề tài này",
        403,
      );
    }
    if (thesis.scores?.isSupervisorScoreLocked) {
      throw new AppError("Điểm hướng dẫn của đề tài này đang bị khóa. Vui lòng mở khóa để chỉnh sửa.", 400);
    }

    // Check Criteria Checklist
    const criteriaTermFilter = thesis.academicTermId
      ? { academicTermId: thesis.academicTermId }
      : { academicTermId: { $in: [] } };
    let activeCriteria = await ThesisEvaluationCriteria.find({
      isActive: true,
      ...criteriaTermFilter,
    }).sort({ order: 1 });

    if (activeCriteria.length === 0 && thesis.academicTermId) {
      await seedDefaultCriteria(thesis.academicTermId);
      activeCriteria = await ThesisEvaluationCriteria.find({
        isActive: true,
        academicTermId: thesis.academicTermId,
      }).sort({ order: 1 });
    }

    const requiredCriteria = activeCriteria.filter((c) => c.isRequired !== false);
    const hasIncomingCriteria =
      Array.isArray(payload.checkedCriteriaIds) || Array.isArray(payload.criteriaEvaluations);
    const incomingEvaluations = payload.criteriaEvaluations || [];
    const incomingCheckedIds = Array.isArray(payload.checkedCriteriaIds)
      ? payload.checkedCriteriaIds.map((id) => id.toString())
      : Array.isArray(payload.criteriaEvaluations)
      ? incomingEvaluations
          .filter((e) => e.isPassed)
          .map((e) => (e.criteriaId?._id || e.criteriaId)?.toString())
      : Array.isArray(thesis.criteriaEvaluations) && thesis.criteriaEvaluations.length > 0
      ? thesis.criteriaEvaluations
          .filter((e) => e.isPassed)
          .map((e) => (e.criteriaId?._id || e.criteriaId)?.toString())
      : thesis.isCriteriaPassed
      ? activeCriteria.map((c) => c._id.toString())
      : [];

    // Check if all required criteria are checked
    const allRequiredPassed = requiredCriteria.every((rc) =>
      incomingCheckedIds.includes(rc._id.toString()),
    );

    if (!allRequiredPassed && requiredCriteria.length > 0) {
      throw new AppError(
        "Chưa đủ điều kiện nhập điểm. Vui lòng hoàn thành tất cả tiêu chí đánh giá.",
        400,
      );
    }

    // Save criteria evaluations when provided or not yet saved
    if (hasIncomingCriteria || !Array.isArray(thesis.criteriaEvaluations) || thesis.criteriaEvaluations.length === 0) {
      thesis.criteriaEvaluations = activeCriteria.map((c) => ({
        criteriaId: c._id,
        criteriaName: c.name,
        isPassed: incomingCheckedIds.includes(c._id.toString()),
        evaluatedAt: new Date(),
      }));
    }
    thesis.isCriteriaPassed = true;

    const isTwoStudentThesis = Boolean(thesis.studentCount === 2 && thesis.secondStudentId);
    if (s1 !== null && !thesis.scores.isStudent1Failed) {
      thesis.scores.student1SupervisorScore = s1;
    }
    if (s2 !== null && isTwoStudentThesis && !thesis.scores.isStudent2Failed) {
      thesis.scores.student2SupervisorScore = s2;
    }

    const finalS1 = !thesis.scores.isStudent1Failed
      ? (thesis.scores.student1SupervisorScore ?? null)
      : null;
    const finalS2 =
      isTwoStudentThesis && !thesis.scores.isStudent2Failed
        ? (thesis.scores.student2SupervisorScore ?? null)
        : null;
    if (finalS1 !== null && finalS2 !== null) {
      thesis.scores.supervisorScore = Number(((finalS1 + finalS2) / 2).toFixed(2));
    } else if (finalS1 !== null || finalS2 !== null) {
      thesis.scores.supervisorScore = finalS1 ?? finalS2;
    } else if (
      thesis.scores.isStudent1Failed &&
      (!isTwoStudentThesis || thesis.scores.isStudent2Failed)
    ) {
      thesis.scores.supervisorScore = 0;
    } else {
      thesis.scores.supervisorScore = effectiveScore;
    }
    if (comment !== undefined) thesis.supervisorComment = comment ? comment.trim() : null;
  } else if (
    activeRole === "REVIEWER_1" ||
    activeRole === "REVIEWER1" ||
    activeRole === "GVPB_KIN" ||
    activeRole === "REVIEW_BLIND" ||
    activeRole === "PRIVATE_REVIEWER"
  ) {
    if (isThesisAssignedToCouncilRoom(thesis)) {
      throw new AppError(
        "Đề tài đã được phân công phòng hội đồng bảo vệ. Giảng viên phản biện không thể chấm hoặc chỉnh sửa điểm.",
        400,
        "REVIEWER_STAGE_LOCKED_BY_COUNCIL",
      );
    }
    if (!hasSupervisorGraded) {
      throw new AppError(
        "Giảng viên hướng dẫn chưa hoàn thành chấm điểm. Chưa thể thực hiện chấm điểm phản biện.",
        400,
      );
    }
    const isRev1Legacy = Boolean(lecIdStr && thesis.reviewer1Id?.toString() === lecIdStr);
    const isRev1Array = Boolean(
      lecIdStr &&
        Array.isArray(thesis.reviewers) &&
        thesis.reviewers.some(
          (r) =>
            (r.lecturerId?.toString() || r.lecturerId?._id?.toString()) === lecIdStr &&
            r.isPrivateReviewer,
        ),
    );
    if (!isAdminOrTbm && !isRev1Legacy && !isRev1Array) {
      throw new AppError(
        "Bạn không được phân công chấm Phản biện Kín (GVPB_KIN) cho đề tài này",
        403,
      );
    }
    if (thesis.scores?.isReviewer1ScoreLocked) {
      throw new AppError("Điểm phản biện kín của đề tài này đang bị khóa. Vui lòng mở khóa để chỉnh sửa.", 400);
    }
    const isTwoStudentThesis = Boolean(thesis.studentCount === 2 && thesis.secondStudentId);
    if (s1 !== null && !sv1BlockedAtReviewer) {
      thesis.scores.student1Reviewer1Score = s1;
    }
    if (s2 !== null && isTwoStudentThesis && !sv2BlockedAtReviewer) {
      thesis.scores.student2Reviewer1Score = s2;
    }

    const finalS1 = !sv1BlockedAtReviewer ? (thesis.scores.student1Reviewer1Score ?? null) : null;
    const finalS2 = isTwoStudentThesis && !sv2BlockedAtReviewer ? (thesis.scores.student2Reviewer1Score ?? null) : null;
    if (finalS1 !== null && finalS2 !== null) {
      thesis.scores.reviewer1Score = Number(((finalS1 + finalS2) / 2).toFixed(2));
    } else if (finalS1 !== null || finalS2 !== null) {
      thesis.scores.reviewer1Score = finalS1 ?? finalS2;
    } else {
      thesis.scores.reviewer1Score = sv1FailedAtReviewer || sv2FailedAtReviewer ? 0 : null;
    }
    if (comment !== undefined) thesis.reviewer1Comment = comment ? comment.trim() : null;
  } else if (
    activeRole === "REVIEWER_2" ||
    activeRole === "REVIEWER2" ||
    activeRole === "GVPB_2" ||
    activeRole === "GVPB2"
  ) {
    if (isThesisAssignedToCouncilRoom(thesis)) {
      throw new AppError(
        "Đề tài đã được phân công phòng hội đồng bảo vệ. Giảng viên phản biện không thể chấm hoặc chỉnh sửa điểm.",
        400,
        "REVIEWER_STAGE_LOCKED_BY_COUNCIL",
      );
    }
    if (!hasSupervisorGraded) {
      throw new AppError(
        "Giảng viên hướng dẫn chưa hoàn thành chấm điểm. Chưa thể thực hiện chấm điểm phản biện.",
        400,
      );
    }
    const isRev2Legacy = Boolean(lecIdStr && thesis.reviewer2Id?.toString() === lecIdStr);
    const isRev2Array = Boolean(
      lecIdStr &&
        Array.isArray(thesis.reviewers) &&
        thesis.reviewers.some(
          (r) =>
            (r.lecturerId?.toString() || r.lecturerId?._id?.toString()) === lecIdStr &&
            r.isCouncilReviewer,
        ),
    );
    if (!isAdminOrTbm && !isRev2Legacy && !isRev2Array) {
      throw new AppError(
        "Bạn không được phân công chấm Phản biện 2 (GVPB_2) cho đề tài này",
        403,
      );
    }
    if (thesis.scores?.isReviewer2ScoreLocked) {
      throw new AppError("Điểm phản biện 2 của đề tài này đang bị khóa. Vui lòng mở khóa để chỉnh sửa.", 400);
    }

    const isTwoStudentThesis = Boolean(thesis.studentCount === 2 && thesis.secondStudentId);
    if (s1 !== null && !sv1BlockedAtReviewer) {
      thesis.scores.student1Reviewer2Score = s1;
    }
    if (s2 !== null && isTwoStudentThesis && !sv2BlockedAtReviewer) {
      thesis.scores.student2Reviewer2Score = s2;
    }

    const finalS1 = !sv1BlockedAtReviewer ? (thesis.scores.student1Reviewer2Score ?? null) : null;
    const finalS2 = isTwoStudentThesis && !sv2BlockedAtReviewer ? (thesis.scores.student2Reviewer2Score ?? null) : null;
    if (finalS1 !== null && finalS2 !== null) {
      thesis.scores.reviewer2Score = Number(((finalS1 + finalS2) / 2).toFixed(2));
    } else if (finalS1 !== null || finalS2 !== null) {
      thesis.scores.reviewer2Score = finalS1 ?? finalS2;
    } else {
      thesis.scores.reviewer2Score = sv1FailedAtReviewer || sv2FailedAtReviewer ? 0 : null;
    }

    if (comment !== undefined) thesis.reviewer2Comment = comment ? comment.trim() : null;
  } else if (
    activeRole === "COUNCIL" ||
    activeRole === "COUNCIL_MEMBER" ||
    activeRole === "GV_HOIDONG" ||
    activeRole === "HOIDONG" ||
    activeRole === "GVPB_HOIDONG"
  ) {
    if (!isAdminOrTbm) {
      if (!thesis.councilId) {
        throw new AppError("Đề tài chưa được phân công hội đồng bảo vệ.", 403);
      }
      const councilDoc = await Council.findById(thesis.councilId).select("lecturers").lean();
      const isCouncilMember = Boolean(
        councilDoc &&
          Array.isArray(councilDoc.lecturers) &&
          councilDoc.lecturers.some(
            (m) => (m.lecturerId?.toString() || m.lecturerId?._id?.toString()) === lecIdStr
          )
      );
      if (!isCouncilMember) {
        throw new AppError(
          "Bạn không thuộc hội đồng bảo vệ được phân công cho đề tài này",
          403,
        );
      }
    }
    if (!hasReviewersGraded) {
      throw new AppError(
        "Chưa thể chấm điểm hội đồng do các giảng viên phản biện được phân công chưa hoàn tất chấm điểm.",
        400,
      );
    }
    // Store this lecturer's individual council score
    if (!Array.isArray(thesis.scores.councilLecturerScores)) {
      thesis.scores.councilLecturerScores = [];
    }
    const actingUser = !lecturer
      ? await User.findById(requestingUserId).select("fullName").lean()
      : null;
    const councilEntryId = lecturer?._id || requestingUserId;
    const councilEntryKey = councilEntryId?.toString();
    const existingIdx = thesis.scores.councilLecturerScores.findIndex(
      (entry) => (entry.lecturerId?.toString() || entry.lecturerId?._id?.toString()) === councilEntryKey
    );
    const isTwoCouncilThesis = Boolean(thesis.studentCount === 2 && thesis.secondStudentId);
    const councilS1 = !sv1BlockedAtCouncil ? s1 : null;
    const councilS2 = isTwoCouncilThesis && !sv2BlockedAtCouncil ? s2 : null;
    const councilEntryScore =
      councilS1 !== null && councilS2 !== null
        ? Number(((councilS1 + councilS2) / 2).toFixed(2))
        : councilS1 !== null
          ? councilS1
          : councilS2 !== null
            ? councilS2
            : null;
    const lecturerScoreData = {
      lecturerId: councilEntryId,
      lecturerName:
        lecturer?.userId?.fullName ||
        lecturer?.fullName ||
        actingUser?.fullName ||
        (userRole === "ADMIN" ? "Quản trị viên (Admin)" : "Giảng viên Hội đồng"),
      student1Score: councilS1,
      student2Score: councilS2,
      score: councilEntryScore,
      comment: comment !== undefined ? (comment ? comment.trim() : null) : null,
      gradedAt: new Date(),
    };

    if (existingIdx >= 0) {
      thesis.scores.councilLecturerScores[existingIdx] = lecturerScoreData;
    } else {
      thesis.scores.councilLecturerScores.push(lecturerScoreData);
    }

    // Auto-compute average council score from councilLecturerScores ONLY when at least 2 council lecturers have graded
    const validScores = thesis.scores.councilLecturerScores.filter(
      (entry) => entry && entry.score !== null && entry.score !== undefined
    );
    if (validScores.length >= 2) {
      const sum = validScores.reduce((acc, curr) => acc + Number(curr.score), 0);
      thesis.scores.councilScore = Number((sum / validScores.length).toFixed(2));
    } else {
      thesis.scores.councilScore = null;
    }

    if (sv1BlockedAtCouncil) {
      if (!sv1FailedStages.includes("COUNCIL")) {
        thesis.scores.student1CouncilScore = null;
      }
    } else {
      const s1List = thesis.scores.councilLecturerScores
        .map((e) => e.student1Score)
        .filter((v) => v !== null && v !== undefined);
      if (s1List.length >= 2) {
        thesis.scores.student1CouncilScore = Number(
          (s1List.reduce((acc, curr) => acc + Number(curr), 0) / s1List.length).toFixed(2)
        );
      } else {
        thesis.scores.student1CouncilScore = null;
      }
    }

    if (!isTwoCouncilThesis || sv2BlockedAtCouncil) {
      if (!sv2FailedStages.includes("COUNCIL")) {
        thesis.scores.student2CouncilScore = null;
      }
    } else {
      const s2List = thesis.scores.councilLecturerScores
        .map((e) => e.student2Score)
        .filter((v) => v !== null && v !== undefined);
      if (s2List.length >= 2) {
        thesis.scores.student2CouncilScore = Number(
          (s2List.reduce((acc, curr) => acc + Number(curr), 0) / s2List.length).toFixed(2)
        );
      } else {
        thesis.scores.student2CouncilScore = null;
      }
    }
  } else {
    throw new AppError("Vai trò đánh giá không hợp lệ", 400);
  }

  // Auto-calculate combined reviewer score (Nếu phân công 2 GVPB thì trung bình cộng khi cả 2 chấm xong; nếu phân công 1 GVPB thì lấy điểm của 1 GVPB đó luôn)
  const isAssignedPB1 = Boolean(
    thesis.reviewer1Id ||
    (Array.isArray(thesis.reviewers) && thesis.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
  );
  const isAssignedPB2 = Boolean(
    thesis.reviewer2Id ||
    (Array.isArray(thesis.reviewers) && thesis.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
  );

  const hasPB1 = thesis.scores.reviewer1Score !== null && thesis.scores.reviewer1Score !== undefined;
  const hasPB2 = thesis.scores.reviewer2Score !== null && thesis.scores.reviewer2Score !== undefined;

  if (isAssignedPB1 && isAssignedPB2) {
    if (hasPB1 && hasPB2) {
      thesis.scores.reviewerScore = Number(((thesis.scores.reviewer1Score + thesis.scores.reviewer2Score) / 2).toFixed(2));
    } else {
      thesis.scores.reviewerScore = null;
    }
  } else if (isAssignedPB1) {
    if (hasPB1) {
      thesis.scores.reviewerScore = thesis.scores.reviewer1Score;
    } else {
      thesis.scores.reviewerScore = null;
    }
  } else if (isAssignedPB2) {
    if (hasPB2) {
      thesis.scores.reviewerScore = thesis.scores.reviewer2Score;
    } else {
      thesis.scores.reviewerScore = null;
    }
  } else {
    thesis.scores.reviewerScore = null;
  }

  // Student 1 combined reviewer score (respect official fail stages: GVHD fail -> null; GVPB fail -> preserve 0; else require all assigned reviewers)
  const s1_pb1 = thesis.scores.student1Reviewer1Score;
  const s1_pb2 = thesis.scores.student1Reviewer2Score;
  let s1_rev = null;
  if (sv1FailedAtSupervisor) {
    s1_rev = null;
  } else if (sv1FailedAtReviewer) {
    s1_rev = 0;
  } else if (isAssignedPB1 && isAssignedPB2) {
    if (s1_pb1 != null && s1_pb2 != null) {
      s1_rev = Number(((s1_pb1 + s1_pb2) / 2).toFixed(2));
    }
  } else if (isAssignedPB1) {
    if (s1_pb1 != null) s1_rev = s1_pb1;
  } else if (isAssignedPB2) {
    if (s1_pb2 != null) s1_rev = s1_pb2;
  }
  thesis.scores.student1ReviewerScore = s1_rev;

  // Student 2 combined reviewer score (respect official fail stages)
  const s2_pb1 = thesis.scores.student2Reviewer1Score;
  const s2_pb2 = thesis.scores.student2Reviewer2Score;
  let s2_rev = null;
  if (sv2FailedAtSupervisor) {
    s2_rev = null;
  } else if (sv2FailedAtReviewer) {
    s2_rev = 0;
  } else if (isAssignedPB1 && isAssignedPB2) {
    if (s2_pb1 != null && s2_pb2 != null) {
      s2_rev = Number(((s2_pb1 + s2_pb2) / 2).toFixed(2));
    }
  } else if (isAssignedPB1) {
    if (s2_pb1 != null) s2_rev = s2_pb1;
  } else if (isAssignedPB2) {
    if (s2_pb2 != null) s2_rev = s2_pb2;
  }
  thesis.scores.student2ReviewerScore = s2_rev;

  // Auto-calculate final score: GVHD (50%) + PB Kín (30%) + Hội đồng (20%)
  const isTwoStudentGroup = Boolean(thesis.studentCount === 2 && thesis.secondStudentId);
  const hasSup = thesis.scores.supervisorScore !== null && thesis.scores.supervisorScore !== undefined;
  const hasRev = thesis.scores.reviewerScore !== null && thesis.scores.reviewerScore !== undefined;
  const hasCoun = thesis.scores.councilScore !== null && thesis.scores.councilScore !== undefined;

  if (hasSup && hasRev && hasCoun) {
    const final =
      thesis.scores.supervisorScore * 0.5 +
      thesis.scores.reviewerScore * 0.3 +
      thesis.scores.councilScore * 0.2;

    thesis.scores.finalScore = Number(final.toFixed(2));
    thesis.status = "GRADED";
  } else {
    thesis.scores.finalScore = null;
  }

  // Calculate individual final scores independently for SV1 and SV2.
  // Never fallback to group councilScore for a 2-student group; never overwrite a failed student's final score.
  const s1_sup = thesis.scores.student1SupervisorScore;
  const s2_sup = thesis.scores.student2SupervisorScore;
  const s1_coun = isTwoStudentGroup
    ? (thesis.scores.student1CouncilScore ?? null)
    : (thesis.scores.student1CouncilScore ?? (hasCoun ? thesis.scores.councilScore : null));
  const s2_coun = isTwoStudentGroup
    ? (thesis.scores.student2CouncilScore ?? null)
    : null;

  if (thesis.scores.isStudent1Failed) {
    thesis.scores.student1FinalScore = 0;
  } else if (s1_sup != null && s1_rev != null && s1_coun != null) {
    thesis.scores.student1FinalScore = Number(
      (
        s1_sup * 0.5 +
        s1_rev * 0.3 +
        s1_coun * 0.2
      ).toFixed(2),
    );
  } else {
    thesis.scores.student1FinalScore = null;
  }

  if (isTwoStudentGroup) {
    if (thesis.scores.isStudent2Failed) {
      thesis.scores.student2FinalScore = 0;
    } else if (s2_sup != null && s2_rev != null && s2_coun != null) {
      thesis.scores.student2FinalScore = Number(
        (
          s2_sup * 0.5 +
          s2_rev * 0.3 +
          s2_coun * 0.2
        ).toFixed(2),
      );
    } else {
      thesis.scores.student2FinalScore = null;
    }
  } else {
    thesis.scores.student2FinalScore = null;
  }

  // Nếu ít nhất một SV đã có kết quả tổng kết cá nhân đầy đủ (hoặc cả nhóm đã đủ), cập nhật trạng thái GRADED
  if (
    thesis.status !== "COMPLETED" &&
    (thesis.scores.student1FinalScore != null ||
      (isTwoStudentGroup && thesis.scores.student2FinalScore != null))
  ) {
    thesis.status = "GRADED";
  }

  // Cập nhật trạng thái sau khi đánh giá lại cho sinh viên đã được mở lại và lưu lịch sử không ghi đè
  const nextStageComment = getStageComment(thesis, normalizedActiveStage, lecturer?._id || requestingUserId);
  const commentChanged = (prevStageComment || "") !== (nextStageComment || "");
  if (!Array.isArray(thesis.scoreHistory)) {
    thesis.scoreHistory = [];
  }

  if (s1 !== null && !thesis.scores.isStudent1Failed) {
    thesis.scores.isStudent1Reopened = false;
    if (wasStudent1Reopened) {
      thesis.scoreHistory.push({
        studentId: thesis.studentId || null,
        studentIndex: 1,
        action: "REGRADE_AFTER_REOPEN",
        performedBy: requestingUserId || null,
        performedRole: userRole || "LECTURER",
        performedAt: now,
        previousScore: prevS1StageScore ?? 0,
        newScore: s1,
        previousStatus: "REOPENED",
        newStatus: s1 >= THESIS_PASS_SCORE ? "PASS" : "FAIL",
        reason: "Đánh giá lại sau khi mở lại đánh giá",
        details: {
          stage: normalizedActiveStage,
          role: activeRole,
          previousComment: prevStageComment,
          newComment: nextStageComment,
          commentChanged,
          ...prevReopenMeta1,
        },
      });
    }
  }

  if (s2 !== null && isTwoStudentGroup && !thesis.scores.isStudent2Failed) {
    thesis.scores.isStudent2Reopened = false;
    if (wasStudent2Reopened) {
      thesis.scoreHistory.push({
        studentId: thesis.secondStudentId || null,
        studentIndex: 2,
        action: "REGRADE_AFTER_REOPEN",
        performedBy: requestingUserId || null,
        performedRole: userRole || "LECTURER",
        performedAt: now,
        previousScore: prevS2StageScore ?? 0,
        newScore: s2,
        previousStatus: "REOPENED",
        newStatus: s2 >= THESIS_PASS_SCORE ? "PASS" : "FAIL",
        reason: "Đánh giá lại sau khi mở lại đánh giá",
        details: {
          stage: normalizedActiveStage,
          role: activeRole,
          previousComment: prevStageComment,
          newComment: nextStageComment,
          commentChanged,
          ...prevReopenMeta2,
        },
      });
    }
  }

  thesis.markModified("scores");
  await thesis.save();

  return await Thesis.findById(thesis._id)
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
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("academicTermId");
};

// ====================
// GVHD Evaluates Criteria Directly
// ====================
const evaluateCriteriaBySupervisor = async (
  thesisId,
  arg2,
  arg3 = {},
) => {
  let requestingUserId;
  let payload;
  if (typeof arg2 === "object" && arg2 !== null) {
    payload = arg2;
    requestingUserId = arg2.userId || arg2.requestingUserId;
  } else {
    requestingUserId = arg2;
    payload = arg3;
  }

  const lecturer = await Lecturer.findOne({ userId: requestingUserId }).populate("userId");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }


  const term = thesis.academicTermId ? await AcademicTerm.findById(thesis.academicTermId) : null;
  if (term && term.status === "CLOSED") {
    throw new AppError("Học kỳ của khóa luận này đã kết thúc (CLOSED). Giảng viên chỉ được xem lại dữ liệu lịch sử, không thể chỉnh sửa đánh giá tiêu chí.", 400);
  }

  if (thesis.status === "COMPLETED") {
    throw new AppError("Khóa luận đã hoàn thành và không thể chỉnh sửa đánh giá tiêu chí.", 400);
  }
  if (thesis.status === "REJECTED") {
    throw new AppError("Đề tài đã bị từ chối / không đạt (FAIL).", 400);
  }

  const isSup = thesis.supervisorId?.toString() === lecturer._id.toString();
  if (!isSup) {
    throw new AppError("Bạn không phải là giảng viên hướng dẫn của đề tài này", 403);
  }

  const isPBKAssigned = Boolean(
    thesis.reviewer1Id ||
    thesis.reviewer2Id ||
    (Array.isArray(thesis.reviewers) && thesis.reviewers.length > 0) ||
    thesis.status === "ASSIGNED_REVIEWERS" ||
    thesis.status === "DEFENSE"
  );
  if (isPBKAssigned) {
    throw new AppError("Đề tài đã được phân công phản biện khóa luận (PBK). Không thể chỉnh sửa đánh giá tiêu chí.", 400);
  }

  const criteriaTermFilter = thesis.academicTermId
    ? { academicTermId: thesis.academicTermId }
    : { academicTermId: { $in: [] } };
  let activeCriteria = await ThesisEvaluationCriteria.find({
    isActive: true,
    ...criteriaTermFilter,
  }).sort({ order: 1 });

  if (activeCriteria.length === 0 && thesis.academicTermId) {
    await seedDefaultCriteria(thesis.academicTermId);
    activeCriteria = await ThesisEvaluationCriteria.find({
      isActive: true,
      academicTermId: thesis.academicTermId,
    }).sort({ order: 1 });
  }

  const requiredCriteria = activeCriteria.filter((c) => c.isRequired !== false);
  const incomingCheckedIds = Array.isArray(payload.checkedCriteriaIds)
    ? payload.checkedCriteriaIds.map((id) => id.toString())
    : (payload.criteriaEvaluations || [])
        .filter((e) => e.isPassed)
        .map((e) => (e.criteriaId?._id || e.criteriaId)?.toString());

  const allRequiredPassed =
    requiredCriteria.length === 0 ||
    requiredCriteria.every((rc) => incomingCheckedIds.includes(rc._id.toString()));

  thesis.criteriaEvaluations = activeCriteria.map((c) => ({
    criteriaId: c._id,
    criteriaName: c.name,
    isPassed: incomingCheckedIds.includes(c._id.toString()),
    evaluatedAt: new Date(),
  }));
  thesis.isCriteriaPassed = allRequiredPassed;

  await thesis.save();

  return await Thesis.findById(thesis._id)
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
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("academicTermId");
};

// ====================
// Toggle Score Lock for Single Thesis
// ====================
const toggleThesisScoreLock = async (thesisId, { roleType = "SUPERVISOR", isLocked, userId }) => {
  const lecturer = await Lecturer.findOne({ userId }).populate("userId");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }



  if (thesis.status === "COMPLETED") {
    throw new AppError("Khóa luận đã hoàn thành (COMPLETED), không thể thay đổi trạng thái khóa.", 400);
  }

  if (!thesis.scores) {
    thesis.scores = {};
  }

  const lecIdStr = lecturer._id.toString();
  const normalizedRole = roleType?.toUpperCase() || "SUPERVISOR";

  if (normalizedRole === "SUPERVISOR" || normalizedRole === "GVHD") {
    if (thesis.supervisorId?.toString() !== lecIdStr) {
      throw new AppError("Bạn không phải là giảng viên hướng dẫn của đề tài này", 403);
    }
    thesis.scores.isSupervisorScoreLocked = Boolean(isLocked);
  } else if (normalizedRole === "REVIEWER_1" || normalizedRole === "REVIEWER1" || normalizedRole === "GVPB_KIN") {
    const isRev1 = thesis.reviewer1Id?.toString() === lecIdStr ||
      (Array.isArray(thesis.reviewers) && thesis.reviewers.some(r => (r.lecturerId?.toString() || r.lecturerId?._id?.toString()) === lecIdStr && r.isPrivateReviewer));
    if (!isRev1) {
      throw new AppError("Bạn không được phân công phản biện 1 cho đề tài này", 403);
    }
    thesis.scores.isReviewer1ScoreLocked = Boolean(isLocked);
  } else if (normalizedRole === "REVIEWER_2" || normalizedRole === "REVIEWER2" || normalizedRole === "GVPB_HOIDONG") {
    const isRev2 = thesis.reviewer2Id?.toString() === lecIdStr ||
      (Array.isArray(thesis.reviewers) && thesis.reviewers.some(r => (r.lecturerId?.toString() || r.lecturerId?._id?.toString()) === lecIdStr && r.isCouncilReviewer));
    if (!isRev2) {
      throw new AppError("Bạn không được phân công phản biện hội đồng cho đề tài này", 403);
    }
    thesis.scores.isReviewer2ScoreLocked = Boolean(isLocked);
  }

  await thesis.save();
  return thesis;
};

// ====================
// Toggle All Scores Lock for Assigned Theses
// ====================
const toggleAllThesisScoresLock = async ({ academicTermId, roleType = "SUPERVISOR", isLocked, userId }) => {
  const scope = await resolveTargetTerm(academicTermId, {
    allowAll: false,
    allowDefaultActive: false,
    required: true,
  });
  await assertTermIsWritable(scope.termId, "khóa hoặc mở khóa điểm khóa luận");

  const lecturer = await Lecturer.findOne({ userId }).populate("userId");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const lecId = lecturer._id;
  const normalizedRole = roleType?.toUpperCase() || "SUPERVISOR";

  const query = { status: { $ne: "COMPLETED" }, academicTermId: scope.termId };

  let updateField = "";
  if (normalizedRole === "SUPERVISOR" || normalizedRole === "GVHD") {
    query.supervisorId = lecId;
    updateField = "scores.isSupervisorScoreLocked";
  } else if (normalizedRole === "REVIEWER_1" || normalizedRole === "REVIEWER1" || normalizedRole === "GVPB_KIN") {
    query.$or = [{ reviewer1Id: lecId }, { "reviewers.lecturerId": lecId, "reviewers.isPrivateReviewer": true }];
    updateField = "scores.isReviewer1ScoreLocked";
  } else if (normalizedRole === "REVIEWER_2" || normalizedRole === "REVIEWER2" || normalizedRole === "GVPB_HOIDONG") {
    query.$or = [{ reviewer2Id: lecId }, { "reviewers.lecturerId": lecId, "reviewers.isCouncilReviewer": true }];
    updateField = "scores.isReviewer2ScoreLocked";
  }

  if (updateField) {
    await Thesis.updateMany(query, { $set: { [updateField]: Boolean(isLocked) } });
  } else {
    await Thesis.updateMany({ ...query, supervisorId: lecId }, { $set: { "scores.isSupervisorScoreLocked": Boolean(isLocked) } });
    await Thesis.updateMany({ ...query, reviewer1Id: lecId }, { $set: { "scores.isReviewer1ScoreLocked": Boolean(isLocked) } });
    await Thesis.updateMany({ ...query, reviewer2Id: lecId }, { $set: { "scores.isReviewer2ScoreLocked": Boolean(isLocked) } });
  }

  return { success: true, isLocked: Boolean(isLocked) };
};

// ==========================================
// PHASE 12: THESIS EVALUATION & FINAL SCORE
// ==========================================

// ====================
// 1. Get Theses For Evaluation (AcademicTerm-aware)
// ====================
const getThesesForEvaluation = async ({ search = "", status = "ALL", academicTermId = "", page = null, limit = null } = {}) => {
  const scope = await resolveTargetTerm(academicTermId, { allowAll: true });
  // All active theses with supervisor assigned (including completed/rejected for evaluation records)
  const baseQuery = {
    supervisorId: { $ne: null },
    status: { $nin: ["PENDING_SUPERVISOR_APPROVAL", "SUPERVISOR_REJECTED"] },
    ...termFilter(scope),
  };

  if (status && status !== "ALL") {
    baseQuery.status = status;
  }

  // Multi-field search (truy vấn trực tiếp User theo regex thay vì nạp toàn bộ Student/Lecturer vào RAM)
  if (search && search.trim()) {
    const term = escapeRegex(search.trim());
    const regex = new RegExp(term, "i");

    const matchingUserIds = (await User.find({ fullName: regex }).select("_id").lean()).map((u) => u._id);

    const [matchingStudents, matchingLecturers] = await Promise.all([
      Student.find({
        $or: [
          { studentCode: regex },
          ...(matchingUserIds.length > 0 ? [{ userId: { $in: matchingUserIds } }] : []),
        ],
      })
        .select("_id")
        .lean(),
      matchingUserIds.length > 0
        ? Lecturer.find({ userId: { $in: matchingUserIds } }).select("_id").lean()
        : Promise.resolve([]),
    ]);

    const allStudentIds = matchingStudents.map((s) => s._id);
    const allLecturerIds = matchingLecturers.map((l) => l._id);

    if (!baseQuery.$and) {
      baseQuery.$and = [];
    }
    baseQuery.$and.push({
      $or: [
        { thesisTitle: regex },
        { studentId: { $in: allStudentIds } },
        { secondStudentId: { $in: allStudentIds } },
        { supervisorId: { $in: allLecturerIds } },
        { reviewer1Id: { $in: allLecturerIds } },
        { reviewer2Id: { $in: allLecturerIds } },
        { "reviewers.lecturerId": { $in: allLecturerIds } },
      ],
    });
  }

  let thesisFind = Thesis.find(baseQuery).sort({ createdAt: -1 });
  const hasPagination = page !== null && limit !== null;
  if (hasPagination) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, parseInt(limit, 10) || 20);
    thesisFind = thesisFind.skip((pageNum - 1) * limitNum).limit(limitNum);
  }

  const theses = await thesisFind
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
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewers.lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("academicTermId")
    .populate("scoreHistory.performedBy", "fullName email role")
    .lean();

  const allEligibleQuery = {
    supervisorId: { $ne: null },
    status: { $ne: "REJECTED" },
    ...termFilter(scope),
  };
  const allEligible = await Thesis.find(allEligibleQuery).select("status scores publishedScores").lean();

  const totalEligible = allEligible.length;
  const gradedCount = allEligible.filter((t) => t.status === "GRADED").length;
  const completedCount = allEligible.filter(
    (t) => t.status === "COMPLETED",
  ).length;
  const pendingGradeCount = allEligible.filter((t) => {
    const s = t.scores;
    const scoreHD = s?.supervisorScore ?? s?.student1SupervisorScore;
    if (scoreHD === null || scoreHD === undefined) return true;
    const isAssignedPB1 = Boolean(
      t.reviewer1Id ||
      (Array.isArray(t.reviewers) && t.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId))
    );
    const isAssignedPB2 = Boolean(
      t.reviewer2Id ||
      (Array.isArray(t.reviewers) && t.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId))
    );
    const s1 = s?.reviewer1Score ?? s?.student1Reviewer1Score;
    const s2 = s?.reviewer2Score ?? s?.student1Reviewer2Score;
    const hasPB1 = s1 !== null && s1 !== undefined;
    const hasPB2 = s2 !== null && s2 !== undefined;

    if (isAssignedPB1 && isAssignedPB2) {
      if (!hasPB1 || !hasPB2) return true;
    } else if (isAssignedPB1) {
      if (!hasPB1) return true;
    } else if (isAssignedPB2) {
      if (!hasPB2) return true;
    } else {
      return true;
    }
    return false;
  }).length;

  return {
    theses,
    stats: {
      totalEligible,
      gradedCount,
      completedCount,
      pendingGradeCount,
    },
  };
};

// ====================
// 2. TBM Completes Thesis Evaluation (Xác nhận & Chốt sổ đề tài)
// ====================
const completeThesisEvaluation = async (thesisId, tbmUserId) => {
  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  if (!thesis.academicTermId) {
    throw new AppError("Đề tài khóa luận chưa gắn với học kỳ hợp lệ.", 400, "ACADEMIC_TERM_REQUIRED");
  }
  await assertThesisNotLockedByOldTerm(thesis, {
    actionName: "hoàn tất lại đánh giá khóa luận đã công bố",
  });

  if (thesis.status === "REJECTED" || thesis.status === "COMPLETED") {
    throw new AppError(
      `Đề tài đang ở trạng thái "${thesis.status}", không thể chốt lại đánh giá.`,
      400,
    );
  }

  if (!thesis.scores) {
    thesis.scores = {};
  }
  const s = thesis.scores;
  const isTwoStudentGroup = Boolean(thesis.studentCount === 2 && thesis.secondStudentId);

  const avgNonNull = (...vals) => {
    const nums = vals.filter((v) => v !== null && v !== undefined && !isNaN(Number(v))).map(Number);
    if (nums.length === 0) return null;
    return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));
  };

  // Recompute derived reviewer / council scores per student ONLY from existing individual scores (never fabricate 0)
  const isAssignedPB1 = Boolean(
    thesis.reviewer1Id ||
      (Array.isArray(thesis.reviewers) && thesis.reviewers.some((r) => r.isPrivateReviewer && r.lecturerId)),
  );
  const isAssignedPB2 = Boolean(
    thesis.reviewer2Id ||
      (Array.isArray(thesis.reviewers) && thesis.reviewers.some((r) => r.isCouncilReviewer && r.lecturerId)),
  );

  const computeIndividualReviewer = (pb1, pb2) => {
    if (isAssignedPB1 && isAssignedPB2) {
      return pb1 != null && pb2 != null ? Number(((Number(pb1) + Number(pb2)) / 2).toFixed(2)) : null;
    }
    if (isAssignedPB1) return pb1 != null ? Number(pb1) : null;
    if (isAssignedPB2) return pb2 != null ? Number(pb2) : null;
    return null;
  };

  if (s.student1ReviewerScore == null) {
    const derivedS1Rev = computeIndividualReviewer(s.student1Reviewer1Score, s.student1Reviewer2Score);
    if (derivedS1Rev != null) s.student1ReviewerScore = derivedS1Rev;
  }
  if (isTwoStudentGroup && s.student2ReviewerScore == null) {
    const derivedS2Rev = computeIndividualReviewer(s.student2Reviewer1Score, s.student2Reviewer2Score);
    if (derivedS2Rev != null) s.student2ReviewerScore = derivedS2Rev;
  }

  if (Array.isArray(s.councilLecturerScores) && s.councilLecturerScores.length > 0) {
    if (s.student1CouncilScore == null) {
      const s1List = s.councilLecturerScores
        .map((e) => e.student1Score)
        .filter((v) => v !== null && v !== undefined);
      if (s1List.length >= 2) {
        s.student1CouncilScore = Number(
          (s1List.reduce((acc, curr) => acc + Number(curr), 0) / s1List.length).toFixed(2),
        );
      }
    }
    if (isTwoStudentGroup && s.student2CouncilScore == null) {
      const s2List = s.councilLecturerScores
        .map((e) => e.student2Score)
        .filter((v) => v !== null && v !== undefined);
      if (s2List.length >= 2) {
        s.student2CouncilScore = Number(
          (s2List.reduce((acc, curr) => acc + Number(curr), 0) / s2List.length).toFixed(2),
        );
      }
    }
  }

  // 1. Final score for Student 1 — distinguish missing (null) vs explicit 0 vs failed
  if (s.isStudent1Failed) {
    s.student1FinalScore = 0;
  } else if (
    s.student1FinalScore == null &&
    s.student1SupervisorScore != null &&
    s.student1ReviewerScore != null &&
    s.student1CouncilScore != null
  ) {
    s.student1FinalScore = Number(
      (
        Number(s.student1SupervisorScore) * 0.5 +
        Number(s.student1ReviewerScore) * 0.3 +
        Number(s.student1CouncilScore) * 0.2
      ).toFixed(2),
    );
  }

  // 2. Final score for Student 2 (if group) — completely independent from Student 1
  if (isTwoStudentGroup) {
    if (s.isStudent2Failed) {
      s.student2FinalScore = 0;
    } else if (
      s.student2FinalScore == null &&
      s.student2SupervisorScore != null &&
      s.student2ReviewerScore != null &&
      s.student2CouncilScore != null
    ) {
      s.student2FinalScore = Number(
        (
          Number(s.student2SupervisorScore) * 0.5 +
          Number(s.student2ReviewerScore) * 0.3 +
          Number(s.student2CouncilScore) * 0.2
        ).toFixed(2),
      );
    }
  }

  // 3. Thesis overall summary scores (only from non-null values, never coercing null -> 0)
  if (s.supervisorScore == null) {
    s.supervisorScore = isTwoStudentGroup
      ? avgNonNull(s.student1SupervisorScore, s.student2SupervisorScore)
      : (s.student1SupervisorScore ?? null);
  }
  if (s.reviewer1Score == null) {
    s.reviewer1Score = isTwoStudentGroup
      ? avgNonNull(s.student1Reviewer1Score, s.student2Reviewer1Score)
      : (s.student1Reviewer1Score ?? null);
  }
  if (s.reviewer2Score == null) {
    s.reviewer2Score = isTwoStudentGroup
      ? avgNonNull(s.student1Reviewer2Score, s.student2Reviewer2Score)
      : (s.student1Reviewer2Score ?? null);
  }
  if (s.reviewerScore == null) {
    s.reviewerScore = isTwoStudentGroup
      ? avgNonNull(s.student1ReviewerScore, s.student2ReviewerScore)
      : (s.student1ReviewerScore ?? null);
  }
  if (s.councilScore == null) {
    s.councilScore = isTwoStudentGroup
      ? avgNonNull(s.student1CouncilScore, s.student2CouncilScore)
      : (s.student1CouncilScore ?? null);
  }
  if (s.finalScore == null) {
    s.finalScore = isTwoStudentGroup
      ? avgNonNull(s.student1FinalScore, s.student2FinalScore)
      : (s.student1FinalScore ?? null);
  }

  // Lock all scores
  s.isSupervisorScoreLocked = true;
  s.isReviewer1ScoreLocked = true;
  s.isReviewer2ScoreLocked = true;

  thesis.status = "COMPLETED";
  thesis.markModified("scores");
  await thesis.save();

  return await Thesis.findById(thesis._id)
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
    .populate({
      path: "reviewer1Id",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "reviewer2Id",
      populate: { path: "userId", select: "fullName email phone" },
    });
};

// ==========================================
// 8. KLTN Topic Management (GV -> TBM -> SV FIFO)
// ==========================================

/**
 * Giảng viên tạo danh sách nhiều đề tài KLTN cùng lúc (hỗ trợ array hoặc string ngăn cách dòng/dấu phẩy)
 */
const batchCreateTopicsByLecturer = async ({
  userId,
  topics = [],
  topicListRaw = "",
  defaultMaxGroups = 1,
  defaultDescription = "",
  academicTermId = null,
  fields = [],
}) => {
  const lecturer = await Lecturer.findOne({ userId }).populate("userId");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên tương ứng với tài khoản này", 404);
  }

  // Resolve active term
  if (!academicTermId) {
    throw new AppError("Vui lòng chọn học kỳ áp dụng cho danh sách đề tài", 400);
  }

  const validTerm = await AcademicTerm.findById(academicTermId);
  if (!validTerm) {
    throw new AppError("Học kỳ được chọn không tồn tại trong hệ thống", 404);
  }
  if (validTerm.status === "CLOSED") {
    throw new AppError("Học kỳ này đã kết thúc (CLOSED). Giảng viên chỉ được xem lại dữ liệu, không thể tạo hoặc đề xuất thêm đề tài mới.", 400);
  }
  const termId = validTerm._id;

  const topicDocs = [];

  // 1. Process array of topic objects/strings if provided
  if (Array.isArray(topics) && topics.length > 0) {
    for (const item of topics) {
      const rawTitle = (typeof item === "string" ? item : item.title || "").trim();
      const cleanedTitle = rawTitle.replace(/^[-*•\d.)\s]+/, "").trim();
      const title = formatTopicTitle(cleanedTitle);
      if (!title || title.length < 3) continue;

      const desc = (typeof item === "object" ? item.description : "") || defaultDescription || null;

      topicDocs.push({
        title,
        supervisorId: lecturer._id,
        academicTermId: termId,
        maxGroups: 1,
        currentGroups: 0,
        description: desc,
        fields: (typeof item === "object" && Array.isArray(item.fields)) ? item.fields : (Array.isArray(fields) ? fields : []),
        status: "PENDING",
      });
    }
  } else if (topicListRaw && typeof topicListRaw === "string" && topicListRaw.trim()) {
    // 2. Process raw string input (mỗi dòng là một đề tài riêng biệt - tách theo ký tự xuống dòng \n)
    const rawLines = topicListRaw.split(/\r?\n/);

    for (const line of rawLines) {
      const cleanedLine = line.trim().replace(/^[-*•\d.)\s]+/, "").trim();
      const title = formatTopicTitle(cleanedLine);
      if (!title || title.length < 3) continue;

      topicDocs.push({
        title,
        supervisorId: lecturer._id,
        academicTermId: termId,
        maxGroups: 1,
        currentGroups: 0,
        description: defaultDescription || null,
        fields: Array.isArray(fields) ? fields : [],
        status: "PENDING",
      });
    }
  }

  if (topicDocs.length === 0) {
    throw new AppError("Vui lòng nhập ít nhất một tên đề tài hợp lệ", 400);
  }

  const createdTopics = await ThesisTopic.insertMany(topicDocs);

  // Notify TBM
  try {
    const tbms = await User.find({ role: "TBM", isActive: true });
    for (const tbm of tbms) {
      await notificationService.createNotification({
        recipientId: tbm._id,
        type: "THESIS",
        title: "Đề xuất đề tài KLTN mới",
        message: `Giảng viên ${lecturer.userId?.fullName || lecturer.lecturerCode} vừa gửi ${createdTopics.length} đề tài KLTN chờ duyệt.`,
        link: "/tbm/theses",
      });
    }
  } catch (err) {
    console.warn("Failed to notify TBM on topic creation:", err.message);
  }

  return createdTopics;
};

/**
 * Giảng viên xem danh sách đề tài do mình tạo
 */
const getMyCreatedTopics = async ({ userId, academicTermId = null, status = null }) => {
  const scope = await resolveTargetTerm(academicTermId);
  const lecturer = await Lecturer.findOne({ userId });
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const query = { supervisorId: lecturer._id, ...termFilter(scope) };
  if (status && status !== "ALL") query.status = status;

  return await ThesisTopic.find(query)
    .populate("academicTermId", "code name")
    .populate({
      path: "registeredGroups.studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "registeredGroups.secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("registeredGroups.thesisId", "status scores finalScore")
    .sort({ createdAt: -1 });
};

/**
 * TBM xem danh sách tất cả đề tài do các GV gửi lên
 */
const getTopicsForTbm = async ({ status = null, academicTermId = null, search = "", supervisorId = null }) => {
  const scope = await resolveTargetTerm(academicTermId, { allowAll: true });
  const query = { ...termFilter(scope) };
  if (status && status !== "ALL") query.status = status;
  if (supervisorId) query.supervisorId = supervisorId;

  if (search && search.trim()) {
    const rawSearch = search.trim();
    const escapedSearch = rawSearch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const searchRegex = { $regex: escapedSearch, $options: "i" };

    // 1. Tìm Users (fullName, email, username)
    const matchingUsers = await User.find({
      $or: [
        { fullName: searchRegex },
        { email: searchRegex },
        { username: searchRegex },
      ],
    }).select("_id");
    const userIds = matchingUsers.map((u) => u._id);

    // 2. Tìm Giảng viên (lecturerCode, academicTitle, specialization, hoặc userId match)
    const matchingLecturers = await Lecturer.find({
      $or: [
        { lecturerCode: searchRegex },
        { academicTitle: searchRegex },
        { department: searchRegex },
        { specialization: searchRegex },
        { userId: { $in: userIds } },
      ],
    }).select("_id");
    const lecturerIds = matchingLecturers.map((l) => l._id);

    // 3. Tìm Sinh viên (studentCode, className hoặc userId match)
    const matchingStudents = await Student.find({
      $or: [
        { studentCode: searchRegex },
        { className: searchRegex },
        { userId: { $in: userIds } },
      ],
    }).select("_id");
    const studentIds = matchingStudents.map((s) => s._id);

    // Kết hợp tìm kiếm đa trường
    query.$or = [
      { title: searchRegex },
      { description: searchRegex },
      { supervisorId: { $in: lecturerIds } },
      { "registeredGroups.studentCode": searchRegex },
      { "registeredGroups.secondStudentCode": searchRegex },
      { "registeredGroups.studentId": { $in: studentIds } },
      { "registeredGroups.secondStudentId": { $in: studentIds } },
    ];
  }

  return await ThesisTopic.find(query)
    .populate({
      path: "supervisorId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("academicTermId", "code name")
    .populate({
      path: "registeredGroups.studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "registeredGroups.secondStudentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .sort({ createdAt: -1 });
};

/**
 * TBM phê duyệt đề tài
 */
const approveTopicByTbm = async (topicId, tbmUserId) => {
  const topic = await ThesisTopic.findById(topicId).populate({
    path: "supervisorId",
    populate: { path: "userId", select: "fullName email" },
  });

  if (!topic) {
    throw new AppError("Không tìm thấy đề tài yêu cầu", 404);
  }

  await assertDocTermWritable(topic, "phê duyệt đề tài khóa luận");

  topic.status = "APPROVED";
  topic.approvedAt = new Date();
  topic.approvedBy = tbmUserId || null;
  topic.rejectionReason = null;
  topic.rejectedAt = null;
  await topic.save();

  // Notify supervisor
  try {
    let recipientUserId = topic.supervisorId?.userId?._id || topic.supervisorId?.userId;
    if (!recipientUserId && topic.supervisorId) {
      const lec = await Lecturer.findById(topic.supervisorId).select("userId");
      recipientUserId = lec?.userId;
    }

    if (recipientUserId) {
      await notificationService.createNotification({
        recipientId: recipientUserId,
        senderId: tbmUserId || null,
        type: "THESIS",
        title: "Đề tài KLTN đã được duyệt",
        message: `Đề tài "${topic.title}" của bạn đã được Trưởng Bộ Môn phê duyệt và mở cho sinh viên đăng ký.`,
        referenceId: topic._id,
        referenceModel: "ThesisTopic",
        link: "/lecturer/theses?tab=topics",
      });
    }
  } catch (err) {
    console.warn("Notification error on topic approval:", err.message);
  }

  return topic;
};

/**
 * TBM từ chối đề tài
 */
const rejectTopicByTbm = async (topicId, tbmUserId, reason = "") => {
  const topic = await ThesisTopic.findById(topicId).populate({
    path: "supervisorId",
    populate: { path: "userId", select: "fullName email" },
  });

  if (!topic) {
    throw new AppError("Không tìm thấy đề tài yêu cầu", 404);
  }

  await assertDocTermWritable(topic, "từ chối đề tài khóa luận");

  topic.status = "REJECTED";
  topic.rejectedAt = new Date();
  topic.approvedBy = tbmUserId || null;
  topic.rejectionReason = reason?.trim() || "Chưa đạt yêu cầu chuyên môn";
  await topic.save();

  // Notify supervisor
  try {
    let recipientUserId = topic.supervisorId?.userId?._id || topic.supervisorId?.userId;
    if (!recipientUserId && topic.supervisorId) {
      const lec = await Lecturer.findById(topic.supervisorId).select("userId");
      recipientUserId = lec?.userId;
    }

    if (recipientUserId) {
      await notificationService.createNotification({
        recipientId: recipientUserId,
        senderId: tbmUserId || null,
        type: "THESIS",
        title: "Đề tài KLTN bị từ chối",
        message: `Đề tài "${topic.title}" chưa được phê duyệt: ${topic.rejectionReason}`,
        referenceId: topic._id,
        referenceModel: "ThesisTopic",
        link: "/lecturer/theses?tab=topics",
      });
    }
  } catch (err) {
    console.warn("Notification error on topic rejection:", err.message);
  }

  return topic;
};

/**
 * Kiểm tra số lượng sinh viên đã đăng ký vào từng đề tài dựa trên dữ liệu thực tế trong database
 * Áp dụng thống nhất cho cả TBM và GVHD
 */
export const checkTopicHasRegisteredStudents = async (topic) => {
  if (!topic) return false;

  // 1. Kiểm tra registeredGroups trong đề tài
  if (
    Array.isArray(topic.registeredGroups) &&
    topic.registeredGroups.some((g) => g.status !== "CANCELLED")
  ) {
    return true;
  }

  // 2. Kiểm tra currentGroups
  if (typeof topic.currentGroups === "number" && topic.currentGroups > 0) {
    return true;
  }

  // 3. Kiểm tra số bản ghi Thesis thực tế trong database
  const count = await Thesis.countDocuments({
    topicId: topic._id,
    status: { $nin: ["REJECTED", "CANCELLED"] },
  });
  if (count > 0) {
    return true;
  }

  return false;
};

/**
 * Cập nhật thông tin đề tài trực tiếp (TBM, ADMIN hoặc GVHD quản lý đề tài)
 */
const updateTopic = async (topicId, userId, updateData = {}, req = null) => {
  const topic = await ThesisTopic.findById(topicId);
  if (!topic) {
    throw new AppError("Không tìm thấy đề tài yêu cầu", 404);
  }

  await assertDocTermWritable(topic, "chỉnh sửa đề tài khóa luận");

  const user = await User.findById(userId);
  if (!user) {
    throw new AppError("Người dùng không hợp lệ", 401);
  }

  // Phân quyền Backend:
  // - GVHD chỉ được thao tác với đề tài thuộc quyền quản lý của mình
  // - TBM/ADMIN quản lý trong phạm vi bộ môn / hệ thống
  if (user.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId });
    const supervisorLecturerId = topic.supervisorId?._id || topic.supervisorId;
    if (
      !lecturer ||
      !supervisorLecturerId ||
      supervisorLecturerId.toString() !== lecturer._id.toString()
    ) {
      throw new AppError("Bạn chỉ có quyền chỉnh sửa đề tài do chính mình quản lý", 403);
    }
  } else if (user.role !== "TBM" && user.role !== "ADMIN") {
    throw new AppError("Bạn không có quyền chỉnh sửa đề tài này", 403);
  }

  const oldTitle = topic.title;
  let isTitleChanged = false;
  let newTitle = oldTitle;

  if (updateData.title && updateData.title.trim()) {
    const formattedTitle = formatTopicTitle(updateData.title);
    if (formattedTitle !== oldTitle) {
      topic.title = formattedTitle;
      newTitle = formattedTitle;
      isTitleChanged = true;
    }
  }

  if (updateData.description !== undefined) {
    topic.description = updateData.description ? updateData.description.trim() : null;
  }

  if (updateData.status && ["PENDING", "APPROVED", "REJECTED"].includes(updateData.status)) {
    if (user.role === "TBM" || user.role === "ADMIN") {
      topic.status = updateData.status;
    }
  }

  // Cập nhật trên chính bản ghi đề tài hiện tại, không tạo đề tài mới, không đổi mã định danh
  await topic.save();

  // Đồng bộ tiêu đề sang Thesis nếu đã có nhóm sinh viên đăng ký
  // Không làm mất danh sách sinh viên đã đăng ký, không thay đổi thứ tự FIFO
  if (isTitleChanged) {
    const thesisIds = (topic.registeredGroups || []).map((g) => g.thesisId).filter(Boolean);
    if (thesisIds.length > 0) {
      await Thesis.updateMany({ _id: { $in: thesisIds } }, { thesisTitle: newTitle });
    }
    await Thesis.updateMany({ topicId: topic._id }, { thesisTitle: newTitle });

    // Bắt buộc ghi Log khi đổi tên đề tài thành công
    const roleDisplay = user.role === "LECTURER" ? "GVHD" : user.role;
    const accountCode = user.code || user.username || user.email || user._id;
    await logActivity(req, {
      userId: user._id,
      role: roleDisplay,
      action: "UPDATE_THESIS_TITLE",
      module: "THESIS",
      targetId: topic._id,
      targetModel: "ThesisTopic",
      status: "SUCCESS",
      description: `Người thực hiện: ${user.fullName} | Vai trò: ${roleDisplay} | Mã tài khoản: ${accountCode} | ID tài khoản: ${user._id} | ID đề tài: ${topic._id} | Tên cũ: "${oldTitle}" | Tên mới: "${newTitle}" | Thời gian: ${new Date().toISOString()} | Kết quả: thành công`,
    });
  }

  return topic;
};

/**
 * Giảng viên gửi yêu cầu chỉnh sửa đề tài đến TBM
 */
const requestEditTopicByLecturer = async (topicId, userId, { title, description }) => {
  if (!title || !title.trim()) {
    throw new AppError("Tên đề tài không được để trống", 400);
  }

  const lecturer = await Lecturer.findOne({ userId }).populate("userId");
  const topic = await ThesisTopic.findById(topicId);

  if (!topic) {
    throw new AppError("Không tìm thấy đề tài yêu cầu", 404);
  }

  await assertDocTermWritable(topic, "gửi yêu cầu chỉnh sửa đề tài");

  // Check ownership (if lecturer role)
  if (lecturer && topic.supervisorId?.toString() !== lecturer._id.toString()) {
    throw new AppError("Bạn không có quyền chỉnh sửa đề tài này", 403);
  }

  topic.editRequest = {
    newTitle: formatTopicTitle(title),
    newDescription: description !== undefined ? (description ? description.trim() : null) : topic.description,
    requestedAt: new Date(),
    status: "PENDING",
    rejectReason: null,
    reviewedAt: null,
    reviewedBy: null,
  };

  await topic.save();

  // Gửi thông báo đến tất cả TBM
  try {
    const tbms = await User.find({ role: "TBM", isActive: true });
    const lecName = lecturer?.userId?.fullName || lecturer?.lecturerCode || "Giảng viên";
    for (const tbm of tbms) {
      await notificationService.createNotification({
        recipientId: tbm._id,
        senderId: userId || null,
        type: "THESIS",
        title: "Yêu cầu chỉnh sửa đề tài KLTN",
        message: `Giảng viên ${lecName} đã gửi yêu cầu chỉnh sửa đề tài "${topic.title}". Vui lòng xem xét và duyệt.`,
        referenceId: topic._id,
        referenceModel: "ThesisTopic",
        link: "/tbm/theses?tab=proposed",
      });
    }
  } catch (err) {
    console.warn("Notification error on topic edit request:", err.message);
  }

  return topic;
};

/**
 * Giảng viên gửi yêu cầu xóa đề tài đến TBM
 */
const requestDeleteTopicByLecturer = async (topicId, userId, { reason = "" } = {}) => {
  const lecturer = await Lecturer.findOne({ userId }).populate("userId");
  const topic = await ThesisTopic.findById(topicId);

  if (!topic) {
    throw new AppError("Không tìm thấy đề tài yêu cầu", 404);
  }

  await assertDocTermWritable(topic, "gửi yêu cầu xóa đề tài");

  if (lecturer && topic.supervisorId?.toString() !== lecturer._id.toString()) {
    throw new AppError("Bạn không có quyền xóa đề tài này", 403);
  }

  // Kiểm tra số lượng sinh viên đã đăng ký vào đề tài
  const hasRegisteredStudents = await checkTopicHasRegisteredStudents(topic);
  if (hasRegisteredStudents) {
    throw new AppError("Không thể xóa đề tài vì đã có sinh viên đăng ký.", 400);
  }

  topic.deleteRequest = {
    reason: reason?.trim() || "Giảng viên yêu cầu xóa đề tài",
    requestedAt: new Date(),
    status: "PENDING",
    rejectReason: null,
    reviewedAt: null,
    reviewedBy: null,
  };

  await topic.save();

  // Gửi thông báo đến tất cả TBM
  try {
    const tbms = await User.find({ role: "TBM", isActive: true });
    const lecName = lecturer?.userId?.fullName || lecturer?.lecturerCode || "Giảng viên";
    for (const tbm of tbms) {
      await notificationService.createNotification({
        recipientId: tbm._id,
        senderId: userId || null,
        type: "THESIS",
        title: "Yêu cầu xóa đề tài KLTN",
        message: `Giảng viên ${lecName} đã gửi yêu cầu xóa đề tài "${topic.title}". Vui lòng xem xét và duyệt.`,
        referenceId: topic._id,
        referenceModel: "ThesisTopic",
        link: "/tbm/theses?tab=proposed",
      });
    }
  } catch (err) {
    console.warn("Notification error on topic delete request:", err.message);
  }

  return topic;
};

/**
 * TBM phê duyệt yêu cầu chỉnh sửa đề tài
 */
const approveEditTopicByTbm = async (topicId, tbmUserId, req = null) => {
  const topic = await ThesisTopic.findById(topicId).populate({
    path: "supervisorId",
    populate: { path: "userId", select: "fullName email" },
  });

  if (!topic) {
    throw new AppError("Không tìm thấy đề tài yêu cầu", 404);
  }

  if (!topic.editRequest || topic.editRequest.status !== "PENDING") {
    throw new AppError("Đề tài không có yêu cầu chỉnh sửa đang chờ duyệt", 400);
  }

  const oldTitle = topic.title;
  const newTitle = formatTopicTitle(topic.editRequest.newTitle);
  const newDesc = topic.editRequest.newDescription;
  const isTitleChanged = newTitle && newTitle !== oldTitle;

  topic.title = newTitle;
  if (newDesc !== undefined) {
    topic.description = newDesc;
  }

  topic.editRequest.status = "APPROVED";
  topic.editRequest.reviewedAt = new Date();
  topic.editRequest.reviewedBy = tbmUserId || null;

  await topic.save();

  // Đồng bộ tiêu đề sang Thesis nếu đã có nhóm sinh viên đăng ký và thông báo cho sinh viên
  if (topic.registeredGroups && topic.registeredGroups.length > 0) {
    const thesisIds = topic.registeredGroups.map((g) => g.thesisId).filter(Boolean);
    if (thesisIds.length > 0) {
      await Thesis.updateMany({ _id: { $in: thesisIds } }, { thesisTitle: topic.title });

      try {
        const theses = await Thesis.find({ _id: { $in: thesisIds } })
          .populate({ path: "studentId", populate: { path: "userId" } })
          .populate({ path: "secondStudentId", populate: { path: "userId" } });

        for (const th of theses) {
          const s1UserId = th.studentId?.userId?._id || th.studentId?.userId;
          if (s1UserId) {
            await notificationService.createNotification({
              recipientId: s1UserId,
              senderId: tbmUserId || null,
              type: "THESIS",
              title: "Đề tài khóa luận đã được cập nhật",
              message: `Đề tài khóa luận "${oldTitle}" của bạn đã được đổi tên thành "${newTitle}".`,
              referenceId: th._id,
              referenceModel: "Thesis",
              link: "/student/thesis",
            });
          }
          const s2UserId = th.secondStudentId?.userId?._id || th.secondStudentId?.userId;
          if (s2UserId) {
            await notificationService.createNotification({
              recipientId: s2UserId,
              senderId: tbmUserId || null,
              type: "THESIS",
              title: "Đề tài khóa luận đã được cập nhật",
              message: `Đề tài khóa luận "${oldTitle}" của bạn đã được đổi tên thành "${newTitle}".`,
              referenceId: th._id,
              referenceModel: "Thesis",
              link: "/student/thesis",
            });
          }
        }
      } catch (stErr) {
        console.warn("Notification error to students on topic edit:", stErr.message);
      }
    }
  }

  // Đồng bộ sang bất kỳ Thesis nào liên kết với topic
  await Thesis.updateMany({ topicId: topic._id }, { thesisTitle: topic.title });

  // Ghi Log khi đổi tên đề tài thành công
  if (isTitleChanged) {
    const tbmUser = await User.findById(tbmUserId);
    const tbmName = tbmUser?.fullName || "Trưởng bộ môn";
    await logActivity(req, {
      userId: tbmUserId,
      role: "TBM",
      action: "UPDATE_THESIS_TITLE",
      module: "THESIS",
      targetId: topic._id,
      targetModel: "ThesisTopic",
      status: "SUCCESS",
      description: `Người thực hiện: ${tbmName} | Vai trò: TBM | ID tài khoản: ${tbmUserId} | ID đề tài: ${topic._id} | Tên cũ: "${oldTitle}" | Tên mới: "${newTitle}" | Thời gian: ${new Date().toISOString()} | Kết quả: thành công`,
    });
  }

  // Gửi thông báo đến GVHD
  try {
    let recipientUserId = topic.supervisorId?.userId?._id || topic.supervisorId?.userId;
    if (!recipientUserId && topic.supervisorId) {
      const lec = await Lecturer.findById(topic.supervisorId).select("userId");
      recipientUserId = lec?.userId;
    }

    if (recipientUserId) {
      await notificationService.createNotification({
        recipientId: recipientUserId,
        senderId: tbmUserId || null,
        type: "THESIS",
        title: "Yêu cầu chỉnh sửa đề tài đã được duyệt",
        message: `Yêu cầu đổi tên đề tài từ "${oldTitle}" thành "${newTitle}" của bạn đã được Trưởng Bộ Môn phê duyệt.`,
        referenceId: topic._id,
        referenceModel: "ThesisTopic",
        link: "/lecturer/theses?tab=topics",
      });
    }
  } catch (err) {
    console.warn("Notification error on approve topic edit:", err.message);
  }

  return topic;
};

/**
 * TBM từ chối yêu cầu chỉnh sửa đề tài
 */
const rejectEditTopicByTbm = async (topicId, tbmUserId, reason = "") => {
  const topic = await ThesisTopic.findById(topicId).populate({
    path: "supervisorId",
    populate: { path: "userId", select: "fullName email" },
  });

  if (!topic) {
    throw new AppError("Không tìm thấy đề tài yêu cầu", 404);
  }

  if (!topic.editRequest || topic.editRequest.status !== "PENDING") {
    throw new AppError("Đề tài không có yêu cầu chỉnh sửa đang chờ duyệt", 400);
  }

  topic.editRequest.status = "REJECTED";
  topic.editRequest.rejectReason = reason?.trim() || "Chưa đạt yêu cầu";
  topic.editRequest.reviewedAt = new Date();
  topic.editRequest.reviewedBy = tbmUserId || null;

  await topic.save();

  // Gửi thông báo đến GVHD
  try {
    let recipientUserId = topic.supervisorId?.userId?._id || topic.supervisorId?.userId;
    if (!recipientUserId && topic.supervisorId) {
      const lec = await Lecturer.findById(topic.supervisorId).select("userId");
      recipientUserId = lec?.userId;
    }

    if (recipientUserId) {
      await notificationService.createNotification({
        recipientId: recipientUserId,
        senderId: tbmUserId || null,
        type: "THESIS",
        title: "Yêu cầu chỉnh sửa đề tài bị từ chối",
        message: `Yêu cầu chỉnh sửa đề tài "${topic.title}" của bạn đã bị từ chối: ${topic.editRequest.rejectReason}`,
        referenceId: topic._id,
        referenceModel: "ThesisTopic",
        link: "/lecturer/theses?tab=topics",
      });
    }
  } catch (err) {
    console.warn("Notification error on reject topic edit:", err.message);
  }

  return topic;
};

/**
 * TBM phê duyệt yêu cầu xóa đề tài
 */
const approveDeleteTopicByTbm = async (topicId, tbmUserId, req = null) => {
  const topic = await ThesisTopic.findById(topicId).populate({
    path: "supervisorId",
    populate: { path: "userId", select: "fullName email" },
  });

  if (!topic) {
    throw new AppError("Không tìm thấy đề tài yêu cầu", 404);
  }

  if (!topic.deleteRequest || topic.deleteRequest.status !== "PENDING") {
    throw new AppError("Đề tài không có yêu cầu xóa đang chờ duyệt", 400);
  }

  const tbmUser = await User.findById(tbmUserId);
  const tbmName = tbmUser?.fullName || "Trưởng bộ môn";
  const topicTitle = topic.title;
  const topicIdCopy = topic._id;

  // KIỂM TRA SỐ LƯỢNG SINH VIÊN ĐÃ ĐĂNG KÝ VÀO ĐỀ TÀI DỰA TRÊN DỮ LIỆU THỰC TẾ TRONG DATABASE
  const hasRegisteredStudents = await checkTopicHasRegisteredStudents(topic);

  if (hasRegisteredStudents) {
    // Nếu thao tác xóa bị từ chối do đề tài đã có sinh viên đăng ký, không xóa dữ liệu và ghi Log FAILED
    await logActivity(req, {
      userId: tbmUserId,
      role: "TBM",
      action: "DELETE_THESIS",
      module: "THESIS",
      targetId: topicIdCopy,
      targetModel: "ThesisTopic",
      status: "FAILED",
      errorMessage: "Không thể xóa đề tài vì đã có sinh viên đăng ký.",
      description: `Người thực hiện: ${tbmName} | Vai trò: TBM | ID tài khoản: ${tbmUserId} | ID đề tài: ${topicIdCopy} | Tên đề tài: "${topicTitle}" | Thao tác phê duyệt xóa bị từ chối do đề tài đã có sinh viên đăng ký`,
    });

    throw new AppError("Không thể xóa đề tài vì đã có sinh viên đăng ký.", 400);
  }

  // Gửi thông báo đến GVHD trước khi xóa
  try {
    let recipientUserId = topic.supervisorId?.userId?._id || topic.supervisorId?.userId;
    if (!recipientUserId && topic.supervisorId) {
      const lec = await Lecturer.findById(topic.supervisorId).select("userId");
      recipientUserId = lec?.userId;
    }

    if (recipientUserId) {
      await notificationService.createNotification({
        recipientId: recipientUserId,
        senderId: tbmUserId || null,
        type: "THESIS",
        title: "Yêu cầu xóa đề tài đã được duyệt",
        message: `Yêu cầu xóa đề tài "${topicTitle}" của bạn đã được Trưởng Bộ Môn phê duyệt. Đề tài đã được xóa khỏi hệ thống.`,
        referenceId: null,
        referenceModel: null,
        link: "/lecturer/theses?tab=topics",
      });
    }
  } catch (err) {
    console.warn("Notification error on approve topic delete:", err.message);
  }

  await ThesisTopic.findByIdAndDelete(topicId);

  // Bắt buộc ghi Log khi xóa đề tài thành công
  await logActivity(req, {
    userId: tbmUserId,
    role: "TBM",
    action: "DELETE_THESIS",
    module: "THESIS",
    targetId: topicIdCopy,
    targetModel: "ThesisTopic",
    status: "SUCCESS",
    description: `Người thực hiện: ${tbmName} | Vai trò: TBM | ID tài khoản: ${tbmUserId} | ID đề tài: ${topicIdCopy} | Tên đề tài trước khi xóa: "${topicTitle}" | Thời gian: ${new Date().toISOString()} | Kết quả: thành công`,
  });

  return { success: true, message: `Đã phê duyệt xóa đề tài "${topicTitle}" thành công` };
};

/**
 * TBM từ chối yêu cầu xóa đề tài
 */
const rejectDeleteTopicByTbm = async (topicId, tbmUserId, reason = "") => {
  const topic = await ThesisTopic.findById(topicId).populate({
    path: "supervisorId",
    populate: { path: "userId", select: "fullName email" },
  });

  if (!topic) {
    throw new AppError("Không tìm thấy đề tài yêu cầu", 404);
  }

  if (!topic.deleteRequest || topic.deleteRequest.status !== "PENDING") {
    throw new AppError("Đề tài không có yêu cầu xóa đang chờ duyệt", 400);
  }

  topic.deleteRequest.status = "REJECTED";
  topic.deleteRequest.rejectReason = reason?.trim() || "Không đồng ý xóa đề tài";
  topic.deleteRequest.reviewedAt = new Date();
  topic.deleteRequest.reviewedBy = tbmUserId || null;

  await topic.save();

  // Gửi thông báo đến GVHD
  try {
    let recipientUserId = topic.supervisorId?.userId?._id || topic.supervisorId?.userId;
    if (!recipientUserId && topic.supervisorId) {
      const lec = await Lecturer.findById(topic.supervisorId).select("userId");
      recipientUserId = lec?.userId;
    }

    if (recipientUserId) {
      await notificationService.createNotification({
        recipientId: recipientUserId,
        senderId: tbmUserId || null,
        type: "THESIS",
        title: "Yêu cầu xóa đề tài bị từ chối",
        message: `Yêu cầu xóa đề tài "${topic.title}" của bạn đã bị từ chối: ${topic.deleteRequest.rejectReason}`,
        referenceId: topic._id,
        referenceModel: "ThesisTopic",
        link: "/lecturer/theses?tab=topics",
      });
    }
  } catch (err) {
    console.warn("Notification error on reject topic delete:", err.message);
  }

  return topic;
};

/**
 * Xóa đề tài trực tiếp (TBM hoặc GVHD) - Kiểm tra số lượng sinh viên đã đăng ký và ghi Log
 */
const deleteTopic = async (topicId, userId, req = null) => {
  const topic = await ThesisTopic.findById(topicId).populate({
    path: "supervisorId",
    populate: { path: "userId", select: "fullName email" },
  });

  if (!topic) {
    throw new AppError("Không tìm thấy đề tài yêu cầu", 404);
  }

  await assertDocTermWritable(topic, "xóa đề tài khóa luận");

  const user = await User.findById(userId);
  if (!user) {
    throw new AppError("Người dùng không hợp lệ", 401);
  }

  // Phân quyền Backend:
  // - GVHD chỉ được xóa đề tài do chính mình quản lý
  // - TBM/ADMIN được xóa trong phạm vi bộ môn / hệ thống
  if (user.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId });
    const supervisorLecturerId = topic.supervisorId?._id || topic.supervisorId;
    if (
      !lecturer ||
      !supervisorLecturerId ||
      supervisorLecturerId.toString() !== lecturer._id.toString()
    ) {
      throw new AppError("Bạn chỉ có quyền xóa đề tài do chính mình quản lý", 403);
    }
  } else if (user.role !== "TBM" && user.role !== "ADMIN") {
    throw new AppError("Bạn không có quyền xóa đề tài này", 403);
  }

  const roleDisplay = user.role === "LECTURER" ? "GVHD" : user.role;
  const accountCode = user.code || user.username || user.email || user._id;
  const topicTitle = topic.title;
  const topicIdCopy = topic._id;

  // KIỂM TRA SỐ LƯỢNG SINH VIÊN ĐÃ ĐĂNG KÝ VÀO ĐỀ TÀI DỰA TRÊN DỮ LIỆU THỰC TẾ TRONG DATABASE
  const hasRegisteredStudents = await checkTopicHasRegisteredStudents(topic);

  if (hasRegisteredStudents) {
    // Nếu thao tác xóa bị từ chối do đề tài đã có sinh viên đăng ký, không xóa dữ liệu và ghi Log FAILED
    await logActivity(req, {
      userId: user._id,
      role: roleDisplay,
      action: "DELETE_THESIS",
      module: "THESIS",
      targetId: topicIdCopy,
      targetModel: "ThesisTopic",
      status: "FAILED",
      errorMessage: "Không thể xóa đề tài vì đã có sinh viên đăng ký.",
      description: `Người thực hiện: ${user.fullName} | Vai trò: ${roleDisplay} | Mã tài khoản: ${accountCode} | ID tài khoản: ${user._id} | ID đề tài: ${topicIdCopy} | Tên đề tài: "${topicTitle}" | Thao tác xóa bị từ chối do đề tài đã có sinh viên đăng ký`,
    });

    throw new AppError("Không thể xóa đề tài vì đã có sinh viên đăng ký.", 400);
  }

  // Gửi thông báo cho Giảng viên hướng dẫn của đề tài (nếu TBM/ADMIN thực hiện xóa)
  try {
    let recipientUserId = topic.supervisorId?.userId?._id || topic.supervisorId?.userId;
    if (!recipientUserId && topic.supervisorId) {
      const lec = await Lecturer.findById(topic.supervisorId).select("userId");
      recipientUserId = lec?.userId;
    }

    if (recipientUserId && recipientUserId.toString() !== userId.toString()) {
      await notificationService.createNotification({
        recipientId: recipientUserId,
        senderId: userId || null,
        type: "THESIS",
        title: "Đề tài KLTN đã bị xóa",
        message: `Đề tài "${topicTitle}" của bạn đã bị xóa khỏi hệ thống bởi ${user.fullName}.`,
        referenceId: null,
        referenceModel: null,
        link: "/lecturer/theses?tab=topics",
      });
    }
  } catch (err) {
    console.warn("Notification error on topic deletion:", err.message);
  }

  await ThesisTopic.findByIdAndDelete(topicId);

  // Bắt buộc ghi Log khi xóa đề tài thành công
  await logActivity(req, {
    userId: user._id,
    role: roleDisplay,
    action: "DELETE_THESIS",
    module: "THESIS",
    targetId: topicIdCopy,
    targetModel: "ThesisTopic",
    status: "SUCCESS",
    description: `Người thực hiện: ${user.fullName} | Vai trò: ${roleDisplay} | Mã tài khoản: ${accountCode} | ID tài khoản: ${user._id} | ID đề tài: ${topicIdCopy} | Tên đề tài trước khi xóa: "${topicTitle}" | Thời gian: ${new Date().toISOString()} | Kết quả: thành công`,
  });

  return { success: true, message: `Đã xóa đề tài "${topicTitle}" thành công` };
};

/**
 * Sinh viên xem danh sách đề tài APPROVED
 */
const getApprovedTopicsForStudent = async ({
  academicTermId = null,
  search = "",
  userId = null,
  userRole = null,
}) => {
  // Free up any FIFO slots of expired groups
  await cleanupExpiredTheses();

  let student = null;
  if (userId) {
    student = await Student.findOne({ userId });
  }

  // 1. Identify active/open academic term for registration
  let targetTerm = null;
  if (userRole === "STUDENT" || (student && !["ADMIN", "TBM", "LECTURER"].includes(userRole))) {
    const scope = await resolveStudentActiveTerm(academicTermId, { required: false });
    targetTerm = scope.term;
  } else {
    if (academicTermId) {
      targetTerm = await AcademicTerm.findById(academicTermId).lean();
    }
    if (!targetTerm) {
      try {
        targetTerm = await academicTermService.getCurrentAcademicTerm(new Date());
      } catch (e) {
        // ignore
      }
    }
  }

  // If no term is found
  if (!targetTerm) {
    return [];
  }

  // Student can ONLY see topics when registration is actually OPEN for that term
  if (student) {
    if (targetTerm.status === "CLOSED") {
      return [];
    }

    const now = new Date();
    const isLocked = Boolean(targetTerm.thesis?.isRegistrationLocked);
    let isExpired = false;
    let isUpcoming = false;

    if (targetTerm.thesis?.registrationStart) {
      const start = normalizeStartBoundaryVN(targetTerm.thesis.registrationStart);
      if (start && now < start) isUpcoming = true;
    }
    if (targetTerm.thesis?.registrationEnd) {
      const end = normalizeEndBoundaryVN(targetTerm.thesis.registrationEnd);
      if (end && now > end) isExpired = true;
    }

    if (isLocked || isExpired || isUpcoming) {
      return [];
    }
  }

  // Strictly filter by this specific academic term:
  const query = {
    status: "APPROVED",
    academicTermId: targetTerm._id,
  };
  const andConditions = [];

  if (typeof search === "string" && search.trim()) {
    const q = escapeRegex(search.trim());

    // Find matched users (Lecturers)
    const matchedUsers = await User.find({
      $or: [
        { fullName: { $regex: q, $options: "i" } },
        { username: { $regex: q, $options: "i" } },
        { email: { $regex: q, $options: "i" } },
      ],
    }).select("_id");
    const userIds = matchedUsers.map((u) => u._id);

    // Find matched lecturers
    const matchedLecturers = await Lecturer.find({
      $or: [
        { userId: { $in: userIds } },
        { lecturerCode: { $regex: q, $options: "i" } },
        { academicTitle: { $regex: q, $options: "i" } },
        { department: { $regex: q, $options: "i" } },
        { specialization: { $regex: q, $options: "i" } },
      ],
    }).select("_id");
    const matchedSupervisorIds = matchedLecturers.map((l) => l._id);

    andConditions.push({
      $or: [
        { title: { $regex: q, $options: "i" } },
        { description: { $regex: q, $options: "i" } },
        { supervisorId: { $in: matchedSupervisorIds } },
      ],
    });
  }

  if (andConditions.length > 0) {
    query.$and = andConditions;
  }

  const topics = await ThesisTopic.find(query)
    .populate({
      path: "supervisorId",
      select: "lecturerCode academicTitle department specialization userId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("academicTermId", "code name academicYear")
    .sort({ createdAt: -1 });

  return topics.map((t) => {
    const isFull = t.currentGroups >= t.maxGroups;
    const isRegisteredByMe = student
      ? t.registeredGroups?.some(
          (g) =>
            g.studentId?.toString() === student._id.toString() ||
            g.secondStudentId?.toString() === student._id.toString()
        )
      : false;

    return {
      _id: t._id,
      title: t.title,
      description: t.description,
      fields: t.fields || [],
      maxGroups: t.maxGroups,
      currentGroups: t.currentGroups,
      isFull,
      availableSlots: Math.max(0, t.maxGroups - t.currentGroups),
      status: isFull ? "FULL" : "AVAILABLE",
      supervisorId: t.supervisorId,
      supervisor: {
        _id: t.supervisorId?._id,
        fullName: t.supervisorId?.userId?.fullName || "Chưa cập nhật",
        lecturerCode: t.supervisorId?.lecturerCode || "",
        academicTitle: t.supervisorId?.academicTitle || "",
        email: t.supervisorId?.userId?.email || "",
      },
      academicTerm: t.academicTermId,
      isRegisteredByMe,
      createdAt: t.createdAt,
    };
  });
};

/**
 * Sinh viên chọn đề tài (FIFO Database Atomic Registration)
 */
const registerTopicByStudent = async ({
  userId,
  topicId,
  studentCount = 1,
  secondStudentCode = null,
  secondStudentId = null,
}) => {
  // 1. Identify SV1
  const student1 = await Student.findOne({ userId }).populate("userId");
  if (!student1) {
    throw new AppError("Không tìm thấy thông tin sinh viên đăng ký", 404);
  }

  // 2. Identify Topic and its Academic Term
  const topicToRegister = await ThesisTopic.findById(topicId);
  if (!topicToRegister) {
    throw new AppError("Đề tài không tồn tại trong hệ thống", 404);
  }
  if (topicToRegister.status !== "APPROVED") {
    throw new AppError("Đề tài này chưa được Trưởng Bộ Môn phê duyệt để đăng ký", 400);
  }
  if (!topicToRegister.academicTermId) {
    throw new AppError("Đề tài chưa được gán học kỳ áp dụng hợp lệ", 400);
  }

  const topicTerm = await AcademicTerm.findById(topicToRegister.academicTermId);
  if (!topicTerm) {
    throw new AppError("Không tìm thấy học kỳ tương ứng với đề tài này", 404);
  }

  // Sinh viên chỉ được đăng ký đề tài thuộc học kỳ ACTIVE hiện tại
  await resolveStudentActiveTerm(topicTerm._id, { required: true });
  await assertTermIsWritable(topicTerm._id, {
    requireActive: true,
    actionName: "đăng ký đề tài khóa luận",
  });

  // 3. Validate Registration Window & Lock Status for this specific term
  validateThesisRegistrationWindow(topicTerm);

  // 4. Kiểm tra điều kiện đăng ký KLTN của SV1 xuyên suốt lịch sử học kỳ
  const sv1Eligibility = await checkThesisEligibility(student1._id, topicTerm._id);
  if (!sv1Eligibility.canRegister) {
    throw new AppError(
      sv1Eligibility.reason ||
        `Sinh viên ${student1.userId?.fullName || student1.studentCode} không đủ điều kiện đăng ký đề tài khóa luận.`,
      409,
      sv1Eligibility.code || "THESIS_NOT_ELIGIBLE",
    );
  }

  // Also check in ThesisTopic registeredGroups
  const sv1TopicReg = await ThesisTopic.findOne({
    academicTermId: topicTerm._id,
    $or: [
      { "registeredGroups.studentId": student1._id },
      { "registeredGroups.secondStudentId": student1._id },
    ],
  });

  if (sv1TopicReg) {
    throw new AppError(
      `Sinh viên ${student1.userId?.fullName || student1.studentCode} đã đăng ký đề tài "${sv1TopicReg.title}" trong học kỳ này`,
      409,
      "THESIS_ALREADY_REGISTERED",
    );
  }

  // 5. Handle 2-Student Group Registration
  let student2 = null;
  const isTwoStudents = Number(studentCount) === 2;

  if (isTwoStudents) {
    if (secondStudentId) {
      student2 = await Student.findById(secondStudentId).populate("userId");
    } else if (secondStudentCode && secondStudentCode.trim()) {
      student2 = await Student.findOne({
        studentCode: secondStudentCode.trim().toUpperCase(),
      }).populate("userId");
    }

    if (!student2) {
      throw new AppError("Vui lòng chọn hoặc nhập MSSV hợp lệ của sinh viên thứ hai", 400);
    }

    if (student2._id.toString() === student1._id.toString()) {
      throw new AppError("Sinh viên thứ hai không được trùng với sinh viên thứ nhất", 400);
    }

    // Kiểm tra điều kiện đăng ký KLTN của SV2 xuyên suốt lịch sử học kỳ (không tiết lộ điểm cá nhân)
    const sv2Eligibility = await checkThesisEligibility(student2._id, topicTerm._id);
    if (!sv2Eligibility.canRegister) {
      const sv2Label = student2.userId?.fullName || student2.studentCode;
      let sv2Msg = `Sinh viên thứ hai (${sv2Label}) không đủ điều kiện tham gia nhóm KLTN.`;
      if (sv2Eligibility.status === "PASSED") {
        sv2Msg = `Sinh viên thứ hai (${sv2Label}) đã hoàn thành và đạt Khóa luận tốt nghiệp ở học kỳ trước, không thể tham gia nhóm mới.`;
      } else if (sv2Eligibility.status === "PENDING_PREVIOUS_RESULT") {
        sv2Msg = `Sinh viên thứ hai (${sv2Label}) còn hồ sơ Khóa luận tốt nghiệp ở học kỳ trước chưa có kết quả cuối cùng, không thể tham gia nhóm mới.`;
      } else if (sv2Eligibility.status === "ACTIVE_IN_TERM") {
        sv2Msg = `Sinh viên thứ hai (${sv2Label}) đã tham gia đề tài khác trong học kỳ này.`;
      }
      throw new AppError(sv2Msg, 409, sv2Eligibility.code || "THESIS_NOT_ELIGIBLE");
    }

    const sv2TopicReg = await ThesisTopic.findOne({
      academicTermId: topicTerm._id,
      $or: [
        { "registeredGroups.studentId": student2._id },
        { "registeredGroups.secondStudentId": student2._id },
      ],
    });

    if (sv2TopicReg) {
      throw new AppError(
        `Sinh viên thứ hai (${student2.userId?.fullName || student2.studentCode}) đã đăng ký đề tài "${sv2TopicReg.title}" trong học kỳ này`,
        409,
        "THESIS_ALREADY_REGISTERED",
      );
    }
  }

  // 5. ATOMIC FIFO REGISTRATION IN MONGODB
  // Condition: status == APPROVED && currentGroups < maxGroups && student not already in registeredGroups
  const registrationTimestamp = new Date();

  const updatedTopic = await ThesisTopic.findOneAndUpdate(
    {
      _id: topicId,
      status: "APPROVED",
      $expr: { $lt: ["$currentGroups", "$maxGroups"] },
      "registeredGroups.studentId": { $ne: student1._id },
      "registeredGroups.secondStudentId": { $ne: student1._id },
    },
    {
      $inc: { currentGroups: 1 },
      $push: {
        registeredGroups: {
          groupOrder: 0, // updated right below
          studentId: student1._id,
          studentCode: student1.studentCode,
          secondStudentId: student2 ? student2._id : null,
          secondStudentCode: student2 ? student2.studentCode : null,
          registeredAt: registrationTimestamp,
          status: "REGISTERED",
        },
      },
    },
    { returnDocument: "after" }
  );

  if (!updatedTopic) {
    // Determine exact cause for precise Vietnamese error message
    const existing = await ThesisTopic.findById(topicId);
    if (!existing) {
      throw new AppError("Đề tài không tồn tại trong hệ thống", 404);
    }
    if (existing.status !== "APPROVED") {
      throw new AppError("Đề tài này chưa được Trưởng Bộ Môn phê duyệt để đăng ký", 400);
    }
    if (existing.currentGroups >= existing.maxGroups) {
      throw new AppError("Đề tài đã đủ số lượng nhóm đăng ký (FIFO). Vui lòng chọn đề tài khác.", 409);
    }
    throw new AppError("Bạn hoặc thành viên nhóm đã đăng ký đề tài này rồi", 400);
  }

  // 6. Set groupOrder and create synchronized Thesis record
  const groupOrder = updatedTopic.registeredGroups.length;
  const isPendingSv2 = isTwoStudents && student2;
  const initialStatus = isPendingSv2 ? "WAITING_FOR_STUDENT2_CONFIRMATION" : "PENDING_SUPERVISOR_APPROVAL";
  const student2Status = isPendingSv2 ? "PENDING" : null;
  const expiresAt = isPendingSv2 ? new Date(Date.now() + 60 * 60 * 1000) : null;

  let thesis;
  try {
    thesis = await Thesis.create({
      expiresAt,
      academicTermId: updatedTopic.academicTermId || topicTerm._id,
      studentId: student1._id,
      secondStudentId: student2 ? student2._id : null,
      studentCount: student2 ? 2 : 1,
      student2Status,
      thesisTitle: updatedTopic.title,
      supervisorId: updatedTopic.supervisorId,
      topicId: updatedTopic._id,
      status: initialStatus,
      description: updatedTopic.description,
      fields: updatedTopic.fields || [],
      submittedAt: isPendingSv2 ? null : new Date(),
      startDate: topicTerm.startDate || null,
      endDate: topicTerm.endDate || null,
    });
  } catch (createErr) {
    // Rollback slot FIFO trên ThesisTopic nếu tạo Thesis thất bại (BUG-025)
    try {
      await ThesisTopic.updateOne(
        { _id: updatedTopic._id, "registeredGroups.studentId": student1._id },
        {
          $inc: { currentGroups: -1 },
          $pull: { registeredGroups: { studentId: student1._id, registeredAt: registrationTimestamp } },
        },
      );
      await ThesisTopic.updateOne(
        { _id: updatedTopic._id, currentGroups: { $lt: 0 } },
        { $set: { currentGroups: 0 } },
      );
    } catch (rollbackErr) {
      console.error("[registerTopicByStudent] FIFO rollback failed:", rollbackErr.message);
    }
    throw createErr;
  }

  // Link thesisId & groupOrder in topic's registeredGroups entry
  await ThesisTopic.updateOne(
    { _id: updatedTopic._id, "registeredGroups.studentId": student1._id },
    {
      $set: {
        "registeredGroups.$.groupOrder": groupOrder,
        "registeredGroups.$.thesisId": thesis._id,
      },
    }
  );

  // Update student registration status
  await Student.findByIdAndUpdate(student1._id, { thesisRegistered: true });
  if (student2) {
    await Student.findByIdAndUpdate(student2._id, { thesisRegistered: true });
  }

  const sv1Name = student1.userId?.fullName || student1.studentCode;
  const sv1Code = student1.studentCode;

  if (isPendingSv2) {
    // Send notification to SV2 ONLY
    try {
      if (student2.userId?._id) {
        await notificationService.createNotification({
          recipientId: student2.userId._id,
          type: "THESIS",
          title: "Lời mời tham gia nhóm Khóa luận tốt nghiệp",
          message: `Sinh viên ${sv1Name} (${sv1Code}) đã mời bạn tham gia nhóm làm đề tài Khóa luận: "${updatedTopic.title}". Vui lòng vào hệ thống để xác nhận hoặc từ chối.`,
          referenceId: thesis._id,
          referenceModel: "Thesis",
          link: "/student/thesis",
        });
      }
    } catch (err) {
      console.warn("Notification error:", err.message);
    }
  } else {
    // 1 Student: Send notification to supervisor immediately
    try {
      const supervisor = await Lecturer.findById(updatedTopic.supervisorId).populate("userId");
      if (supervisor?.userId?._id) {
        await notificationService.createNotification({
          recipientId: supervisor.userId._id,
          type: "THESIS",
          title: "Sinh viên đăng ký đề tài KLTN - Cần duyệt",
          message: `Sinh viên ${sv1Name} (${sv1Code}) vừa đăng ký đề tài "${updatedTopic.title}". Vui lòng vào duyệt đề tài.`,
          referenceId: thesis._id,
          referenceModel: "Thesis",
          link: "/lecturer/theses",
        });
      }
    } catch (err) {
      console.warn("Notification error:", err.message);
    }
  }

  return {
    topic: updatedTopic,
    thesis,
    groupOrder,
    registeredAt: registrationTimestamp,
  };
};

/**
 * Tìm kiếm sinh viên có trong database để ghép nhóm
 */
const searchStudentsForGroup = async (
  query,
  requestingUserId = null,
  academicTermId = null,
  userRole = null,
) => {
  if (typeof query !== "string" || !query.trim()) return [];
  const scope = await resolveTargetTerm(academicTermId, { userRole });

  const requestingStudent = requestingUserId
    ? await Student.findOne({ userId: requestingUserId })
    : null;
  const regex = new RegExp(escapeRegex(query.trim()), "i");

  // Search by code
  const studentsByCode = await Student.find({
    ...(requestingStudent ? { _id: { $ne: requestingStudent._id } } : {}),
    studentCode: regex,
  })
    .populate("userId", "fullName email phone")
    .limit(10)
    .lean();

  // Search by name from User
  const users = await User.find({
    fullName: regex,
    role: "STUDENT",
    ...(requestingUserId ? { _id: { $ne: requestingUserId } } : {}),
  })
    .select("_id")
    .limit(10);

  const studentsByName = await Student.find({
    userId: { $in: users.map((u) => u._id) },
    ...(requestingStudent ? { _id: { $ne: requestingStudent._id } } : {}),
  })
    .populate("userId", "fullName email phone")
    .limit(10)
    .lean();

  // Merge & deduplicate
  const map = new Map();
  [...studentsByCode, ...studentsByName].forEach((s) => {
    if (s && s._id && s.userId) {
      map.set(s._id.toString(), s);
    }
  });
  const allMatches = Array.from(map.values()).slice(0, 10);

  // Check active thesis for each student CHỈ trong học kỳ đang chọn
  const activeTheses = await Thesis.find({
    $or: [
      { studentId: { $in: allMatches.map((s) => s._id) } },
      { secondStudentId: { $in: allMatches.map((s) => s._id) } },
    ],
    status: { $in: ACTIVE_THESIS_STATUSES },
    ...termFilter(scope),
  }).select("studentId secondStudentId thesisTitle");

  const results = await Promise.all(
    allMatches.map(async (s) => {
      const active = activeTheses.find(
        (t) =>
          t.studentId?.toString() === s._id.toString() ||
          t.secondStudentId?.toString() === s._id.toString(),
      );
      const eligibility = await checkThesisEligibility(s._id, scope.termId);
      let ineligibleReason = null;
      if (!eligibility.canRegister) {
        if (eligibility.status === "PASSED") {
          ineligibleReason = "Đã hoàn thành và đạt KLTN ở học kỳ trước";
        } else if (eligibility.status === "PENDING_PREVIOUS_RESULT") {
          ineligibleReason = "Còn hồ sơ KLTN kỳ trước chưa có kết quả cuối cùng";
        } else if (eligibility.status === "ACTIVE_IN_TERM") {
          ineligibleReason = "Đã tham gia đề tài khác trong học kỳ hiện tại";
        } else {
          ineligibleReason = "Không đủ điều kiện tham gia nhóm KLTN";
        }
      }

      return {
        _id: s._id,
        studentCode: s.studentCode,
        fullName: s.userId?.fullName || "—",
        email: s.userId?.email || "—",
        phone: s.userId?.phone || "—",
        className: s.className || "—",
        major:
          s.major ||
          (s.className?.startsWith("DHCNTT")
            ? "Công nghệ Thông tin"
            : s.className?.startsWith("DHKTPM")
            ? "Kỹ thuật Phần mềm"
            : s.className?.startsWith("DHKHDL")
            ? "Khoa học Dữ liệu"
            : "Công nghệ Thông tin"),
        dateOfBirth: s.dateOfBirth || null,
        gpa: s.gpa || null,
        isInActiveThesis: Boolean(active || !eligibility.canRegister),
        canJoinThesisGroup: Boolean(eligibility.canRegister),
        eligibilityStatus: eligibility.status,
        ineligibleReason,
        activeThesisTitle: active?.thesisTitle || null,
      };
    }),
  );

  return results;
};

// ====================
// Thesis Evaluation Criteria Management
// ====================
const DEFAULT_CRITERIA = [
  {
    name: "Đã nộp code",
    description: "Sinh viên đã nộp source code theo yêu cầu của GVHD",
    isRequired: true,
    isActive: true,
    order: 1,
  },
  {
    name: "Đủ báo cáo",
    description: "Sinh viên nộp đầy đủ báo cáo định kỳ theo quy định",
    isRequired: true,
    isActive: true,
    order: 2,
  },
  {
    name: "Đi báo cáo đầy đủ",
    description: "Sinh viên tham gia đầy đủ các buổi gặp và báo cáo tiến độ với GVHD",
    isRequired: true,
    isActive: true,
    order: 3,
  },
  {
    name: "Hoàn thành các yêu cầu của GVHD",
    description: "Sinh viên hoàn thành các nội dung và yêu cầu chuyên môn được GVHD giao",
    isRequired: true,
    isActive: true,
    order: 4,
  },
];

const seedDefaultCriteria = async (academicTermId = null) => {
  const scope = await resolveTargetTerm(academicTermId);
  if (!scope.termId) return;
  const count = await ThesisEvaluationCriteria.countDocuments({ academicTermId: scope.termId });
  if (count === 0) {
    const docs = DEFAULT_CRITERIA.map((c) => ({
      ...c,
      academicTermId: scope.termId,
    }));
    await ThesisEvaluationCriteria.insertMany(docs);
  }
};

const getThesisEvaluationCriteria = async ({ academicTermId = null, includeInactive = false, userRole = null } = {}) => {
  const scope = await resolveTargetTerm(academicTermId, { userRole });
  if (scope.termId && scope.term?.status !== "CLOSED") {
    await seedDefaultCriteria(scope.termId);
  }

  const query = { ...termFilter(scope) };
  if (!includeInactive) {
    query.isActive = true;
  }

  const criteria = await ThesisEvaluationCriteria.find(query)
    .sort({ order: 1, createdAt: 1 })
    .populate("createdBy", "fullName email");

  return criteria;
};

const createThesisEvaluationCriteria = async ({
  name,
  description = null,
  isRequired = true,
  isActive = true,
  order = 0,
  academicTermId = null,
  userId,
}) => {
  if (!name || !name.trim()) {
    throw new AppError("Tên tiêu chí không được để trống", 400);
  }

  const scope = await resolveTargetTerm(academicTermId, {
    allowAll: false,
    allowDefaultActive: true,
    required: true,
  });
  await assertTermIsWritable(scope.termId, "tạo tiêu chí đánh giá khóa luận");

  const criteria = await ThesisEvaluationCriteria.create({
    name: name.trim(),
    description: description ? description.trim() : null,
    isRequired: Boolean(isRequired),
    isActive: isActive !== undefined ? Boolean(isActive) : true,
    order: Number(order) || 0,
    academicTermId: scope.termId,
    createdBy: userId || null,
  });

  return criteria;
};

const updateThesisEvaluationCriteria = async (id, data) => {
  const criteria = await ThesisEvaluationCriteria.findById(id);
  if (!criteria) {
    throw new AppError("Không tìm thấy tiêu chí đánh giá", 404);
  }

  if (criteria.academicTermId) {
    await assertTermIsWritable(criteria.academicTermId, "cập nhật tiêu chí đánh giá khóa luận");
  }

  if (data.name !== undefined) criteria.name = data.name.trim();
  if (data.description !== undefined) criteria.description = data.description ? data.description.trim() : null;
  if (data.isRequired !== undefined) criteria.isRequired = Boolean(data.isRequired);
  if (data.isActive !== undefined) criteria.isActive = Boolean(data.isActive);
  if (data.order !== undefined) criteria.order = Number(data.order);
  if (data.academicTermId !== undefined) {
    if (!data.academicTermId) {
      throw new AppError("Tiêu chí đánh giá phải gắn với một học kỳ cụ thể.", 400);
    }
    await assertTermIsWritable(data.academicTermId, "chuyển học kỳ của tiêu chí đánh giá khóa luận");
    criteria.academicTermId = data.academicTermId;
  }

  await criteria.save();
  return criteria;
};

const deleteThesisEvaluationCriteria = async (id) => {
  const criteria = await ThesisEvaluationCriteria.findById(id);
  if (!criteria) {
    throw new AppError("Không tìm thấy tiêu chí đánh giá", 404);
  }
  if (criteria.academicTermId) {
    await assertTermIsWritable(criteria.academicTermId, "xóa tiêu chí đánh giá khóa luận");
  }

  // Check if this criteria is referenced in any evaluated Thesis
  const isUsed = await Thesis.exists({
    "criteriaEvaluations.criteriaId": criteria._id,
  });

  if (isUsed) {
    // Soft delete to maintain historical evaluation records
    criteria.isActive = false;
    await criteria.save();
    return { message: "Tiêu chí đã được sử dụng trong đánh giá nên đã được chuyển sang trạng thái Ẩn (Inactive)", criteria };
  }

  await ThesisEvaluationCriteria.findByIdAndDelete(id);
  return { message: "Xóa tiêu chí đánh giá thành công", id };
};

// ====================
// Thesis Grading Periods Management
// ====================
const getThesisGradingPeriods = async ({ academicTermId = null, userRole = null } = {}) => {
  const scope = await resolveTargetTerm(academicTermId, { allowAll: true, userRole });
  const query = { ...termFilter(scope) };

  const periods = await ThesisGradingPeriod.find(query)
    .sort({ startDate: -1 })
    .populate("academicTermId", "name code academicYear")
    .populate("createdBy", "fullName email");

  const now = new Date();
  const withStatus = periods.map((p) => {
    const obj = p.toObject();
    const start = new Date(p.startDate);
    const end = new Date(p.endDate);
    if (now < start) {
      obj.computedStatus = "UPCOMING";
    } else if (now > end) {
      obj.computedStatus = "EXPIRED";
    } else {
      obj.computedStatus = "ACTIVE";
    }
    return obj;
  });

  return withStatus;
};

const createThesisGradingPeriod = async ({
  name,
  academicTermId,
  startDate,
  endDate,
  notificationScope = "LECTURER_ONLY",
  description = null,
  userId,
}) => {
  if (!name || !name.trim()) throw new AppError("Tên đợt nhập điểm là bắt buộc", 400);
  if (!academicTermId) throw new AppError("Vui lòng chọn học kỳ áp dụng", 400);
  if (!startDate || !endDate) throw new AppError("Vui lòng chọn đầy đủ thời gian bắt đầu và kết thúc", 400);

  await assertTermIsWritable(academicTermId, "tạo đợt nhập điểm khóa luận");

  const start = new Date(startDate);
  const end = new Date(endDate);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    throw new AppError("Thời gian bắt đầu hoặc kết thúc không hợp lệ", 400);
  }
  if (end <= start) {
    throw new AppError("Thời gian kết thúc phải sau thời gian bắt đầu", 400);
  }

  const period = await ThesisGradingPeriod.create({
    name: name.trim(),
    academicTermId,
    startDate: start,
    endDate: end,
    notificationScope: notificationScope === "PUBLIC" ? "PUBLIC" : "LECTURER_ONLY",
    description: description ? description.trim() : null,
    createdBy: userId || null,
  });

  // Handle Notifications
  try {
    const term = await AcademicTerm.findById(academicTermId);
    const termName = term ? `${term.name} (${term.code})` : "";
    const formattedStart = start.toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric" });
    const formattedEnd = end.toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric" });

    const notifTitle = `Thông báo mở đợt nhập điểm KLTN: ${period.name}`;
    const notifMessage = `${description ? `${description.trim()}\n` : ""}Thời gian mở nhập điểm: ${formattedStart} đến ${formattedEnd} (Học kỳ: ${termName}).`;

    if (period.notificationScope === "PUBLIC") {
      await notificationService.createNotificationForRole(["LECTURER", "TBM", "STUDENT"], {
        senderId: userId,
        type: "THESIS",
        title: notifTitle,
        message: notifMessage,
        referenceId: period._id,
        referenceModel: "Schedule",
        priority: "HIGH",
      });
    } else {
      // Send strictly to supervisors of theses in this academic term
      const theses = await Thesis.find({
        academicTermId,
        supervisorId: { $ne: null },
      }).select("supervisorId");

      const supervisorIds = [...new Set(theses.map((t) => t.supervisorId.toString()))];
      const lecturers = await Lecturer.find({ _id: { $in: supervisorIds } }).select("userId");

      for (const lec of lecturers) {
        if (lec.userId) {
          await notificationService.createNotification({
            recipientId: lec.userId,
            senderId: userId,
            type: "THESIS",
            title: notifTitle,
            message: notifMessage,
            referenceId: period._id,
            referenceModel: "Schedule",
            priority: "HIGH",
          });
        }
      }
    }
  } catch (err) {
    console.error("Error broadcasting grading period notification:", err.message);
  }

  return period;
};

const updateThesisGradingPeriod = async (id, data, userId) => {
  const period = await ThesisGradingPeriod.findById(id);
  if (!period) throw new AppError("Không tìm thấy đợt nhập điểm", 404);
  await assertTermIsWritable(period.academicTermId, "cập nhật đợt nhập điểm khóa luận");

  if (data.name !== undefined) period.name = data.name.trim();
  if (data.startDate !== undefined) period.startDate = new Date(data.startDate);
  if (data.endDate !== undefined) period.endDate = new Date(data.endDate);
  if (data.notificationScope !== undefined) period.notificationScope = data.notificationScope;
  if (data.description !== undefined) period.description = data.description ? data.description.trim() : null;

  if (period.endDate <= period.startDate) {
    throw new AppError("Thời gian kết thúc phải sau thời gian bắt đầu", 400);
  }

  await period.save();
  return period;
};

const deleteThesisGradingPeriod = async (id) => {
  const period = await ThesisGradingPeriod.findById(id);
  if (!period) throw new AppError("Không tìm thấy đợt nhập điểm", 404);
  await assertTermIsWritable(period.academicTermId, "xóa đợt nhập điểm khóa luận");
  await ThesisGradingPeriod.findByIdAndDelete(id);
  return { message: "Xóa đợt nhập điểm thành công", id };
};

const processExpiredGradingPeriods = async (academicTermId) => {
  const scope = await resolveTargetTerm(academicTermId, {
    allowAll: false,
    allowDefaultActive: false,
    required: true,
  });
  await assertTermIsWritable(scope.termId, "xử lý đợt chấm điểm quá hạn");

  const now = new Date();
  const expiredPeriods = await ThesisGradingPeriod.find({
    academicTermId: scope.termId,
    endDate: { $lt: now },
  });
  if (expiredPeriods.length === 0) {
    return { processedThesesCount: 0, failedTheses: [] };
  }

  const incompleteTheses = await Thesis.find({
    academicTermId: scope.termId,
    status: { $in: ["APPROVED", "ASSIGNED_REVIEWERS", "IN_PROGRESS", "SUBMITTED"] },
    $or: [
      { "scores.supervisorScore": null },
      { "scores.supervisorScore": { $exists: false } },
      { isCriteriaPassed: false },
    ],
  }).populate({ path: "studentId", populate: { path: "userId", select: "fullName email" } });

  const failedTheses = [];
  for (const t of incompleteTheses) {
    t.status = "REJECTED";
    t.rejectionReason = "Không hoàn thành đánh giá điều kiện hoặc không có điểm GVHD đúng thời hạn quy định (FAIL KLTN)";
    t.rejectedAt = new Date();
    await t.save();
    failedTheses.push({
      _id: t._id,
      thesisTitle: t.thesisTitle,
      studentName: t.studentId?.userId?.fullName || "Sinh viên",
    });
  }

  return {
    processedThesesCount: failedTheses.length,
    failedTheses,
  };
};

// ====================
// Publish Scores (TBM) - Theo học kỳ cụ thể (cho phép cả học kỳ cũ CLOSED)
// ====================
const publishScores = async ({ academicTermId, selectedScores }) => {
  const scope = await resolveTargetTerm(academicTermId, {
    allowAll: false,
    allowDefaultActive: false,
    required: true,
  });

  const query = { academicTermId: scope.termId };
  const now = new Date();
  const deadlineAt = new Date(now.getTime() + AUTO_FAIL_WINDOW_MS);
  const isPublishingFinal = Boolean(selectedScores?.finalScore);

  const setFields = {
    "publishedScores.supervisorScore": Boolean(selectedScores?.supervisorScore),
    "publishedScores.reviewer1Score": Boolean(selectedScores?.reviewer1Score),
    "publishedScores.reviewerScore": Boolean(selectedScores?.reviewer1Score || selectedScores?.reviewerScore),
    "publishedScores.reviewer2Score": Boolean(selectedScores?.reviewer2Score),
    "publishedScores.councilScore": Boolean(selectedScores?.councilScore),
    "publishedScores.finalScore": isPublishingFinal,
  };

  const result = await Thesis.updateMany(query, { $set: setFields });

  // Khi công bố kết quả cuối cùng, ghi nhận thời điểm công bố & mốc thời hạn 72 giờ cho các đề tài chưa có mốc công bố
  if (isPublishingFinal) {
    await Thesis.updateMany(
      { ...query, scorePublishedAt: null },
      {
        $set: {
          scorePublishedAt: now,
          scoreCompletionDeadlineAt: deadlineAt,
        },
      },
    );
    await Thesis.updateMany(
      { ...query, "studentScoreStatus.student1.publishedAt": null },
      {
        $set: {
          "studentScoreStatus.student1.status": "PUBLISHED",
          "studentScoreStatus.student1.publishedAt": now,
          "studentScoreStatus.student1.completionDeadlineAt": deadlineAt,
          "studentScoreStatus.student1.autoFailProcessed": false,
        },
      },
    );
    await Thesis.updateMany(
      { ...query, secondStudentId: { $ne: null }, "studentScoreStatus.student2.publishedAt": null },
      {
        $set: {
          "studentScoreStatus.student2.status": "PUBLISHED",
          "studentScoreStatus.student2.publishedAt": now,
          "studentScoreStatus.student2.completionDeadlineAt": deadlineAt,
          "studentScoreStatus.student2.autoFailProcessed": false,
        },
      },
    );
  }

  return {
    success: true,
    matchedCount: result.matchedCount,
    modifiedCount: result.modifiedCount,
    selectedScores,
    publishedAt: isPublishingFinal ? now : null,
    completionDeadlineAt: isPublishingFinal ? deadlineAt : null,
  };
};

// ==========================================
// Helper: Xác định sinh viên mục tiêu (SV1 / SV2) trong hồ sơ KLTN
// ==========================================
const resolveThesisTargetStudent = (thesis, { studentId = null, studentIndex = null } = {}) => {
  const sv1Id = thesis.studentId?._id
    ? thesis.studentId._id.toString()
    : thesis.studentId?.toString() || null;
  const sv2Id = thesis.secondStudentId?._id
    ? thesis.secondStudentId._id.toString()
    : thesis.secondStudentId?.toString() || null;

  if (studentId) {
    const targetStr = String(studentId);
    if (sv1Id && targetStr === sv1Id) {
      return { studentIndex: 1, studentId: sv1Id };
    }
    if (sv2Id && targetStr === sv2Id) {
      return { studentIndex: 2, studentId: sv2Id };
    }
    throw new AppError("Sinh viên được chọn không thuộc hồ sơ khóa luận này.", 400, "STUDENT_NOT_IN_RECORD");
  }

  if (studentIndex !== null && studentIndex !== undefined && studentIndex !== "") {
    const idx = Number(studentIndex);
    if (idx === 2) {
      if (!sv2Id) {
        throw new AppError("Đề tài khóa luận này không có sinh viên 2.", 400, "SECOND_STUDENT_NOT_FOUND");
      }
      return { studentIndex: 2, studentId: sv2Id };
    }
    if (idx === 1) {
      return { studentIndex: 1, studentId: sv1Id };
    }
    throw new AppError("Chỉ số sinh viên không hợp lệ (chỉ hỗ trợ 1 hoặc 2).", 400);
  }

  return { studentIndex: 1, studentId: sv1Id };
};

const parseOptionalScore = (val, label) => {
  if (val === undefined || val === null || val === "") return undefined;
  const num = Number(val);
  if (isNaN(num) || num < 0 || num > 10) {
    throw new AppError(`${label} phải là số từ 0 đến 10.`, 400);
  }
  return Number(num.toFixed(2));
};

// ==========================================
// TBM: Nhập và lưu điểm nháp KLTN độc lập theo từng sinh viên (SV1 / SV2), hỗ trợ kỳ cũ
// ==========================================
const saveThesisDraftScoreByTbm = async (
  thesisId,
  {
    userId,
    userRole,
    academicTermId = null,
    studentId = null,
    studentIndex = null,
    supervisorScore,
    reviewer1Score,
    reviewer2Score,
    reviewerScore,
    councilScore,
    finalScore,
    comment,
  } = {},
) => {
  if (userRole !== "TBM") {
    throw new AppError("Chỉ Trưởng bộ môn (TBM) mới có quyền nhập điểm Khóa luận tốt nghiệp.", 403, "FORBIDDEN_TBM_ONLY");
  }

  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận.", 404);
  }

  if (!thesis.academicTermId) {
    throw new AppError("Đề tài khóa luận chưa được gắn với học kỳ hợp lệ.", 400, "ACADEMIC_TERM_REQUIRED");
  }
  if (academicTermId && !sameTerm(thesis.academicTermId, academicTermId)) {
    throw new AppError("Đề tài khóa luận không thuộc học kỳ đã chọn.", 400, "TERM_MISMATCH");
  }

  const blockedStatuses = [
    "REJECTED",
    "WAITING_FOR_STUDENT2_CONFIRMATION",
    "WAITING_FOR_SUPERVISOR_REQUEST",
    "PENDING_SUPERVISOR_APPROVAL",
    "PENDING_TBM_APPROVAL",
  ];
  if (blockedStatuses.includes(thesis.status)) {
    throw new AppError(
      `Đề tài đang ở trạng thái "${thesis.status}", không cho phép nhập điểm đánh giá.`,
      400,
      "INVALID_THESIS_STATUS",
    );
  }

  const target = resolveThesisTargetStudent(thesis, { studentId, studentIndex });
  const key = target.studentIndex === 2 ? "student2" : "student1";

  // Khóa cứng chỉnh sửa nếu hồ sơ KLTN thuộc học kỳ cũ đã công bố kết quả (HTTP 403)
  await assertThesisNotLockedByOldTerm(thesis, {
    studentIndex: target.studentIndex,
    actionName: "chỉnh sửa điểm khóa luận",
  });

  const currentStudentStatus = thesis.studentScoreStatus?.[key]?.status || "UNGRADED";
  const isLegacyPublished = Boolean(
    thesis.publishedScores?.finalScore &&
      ((target.studentIndex === 1 && thesis.scores?.student1FinalScore != null) ||
        (target.studentIndex === 2 && thesis.scores?.student2FinalScore != null)),
  );

  if (currentStudentStatus === "PUBLISHED" || isLegacyPublished) {
    throw new AppError(
      `Điểm của sinh viên ${target.studentIndex} đã được công bố. Không thể cập nhật qua API lưu điểm nháp; vui lòng sử dụng chức năng điều chỉnh điểm đã công bố.`,
      400,
      "SCORE_ALREADY_PUBLISHED",
    );
  }

  const parsedSup = parseOptionalScore(supervisorScore, "Điểm GVHD");
  const parsedRev1 = parseOptionalScore(reviewer1Score, "Điểm Phản biện 1");
  const parsedRev2 = parseOptionalScore(reviewer2Score, "Điểm Phản biện 2");
  const parsedRev = parseOptionalScore(reviewerScore, "Điểm Phản biện");
  const parsedCouncil = parseOptionalScore(councilScore, "Điểm Hội đồng");
  const parsedFinal = parseOptionalScore(finalScore, "Điểm tổng kết");

  if (
    parsedSup === undefined &&
    parsedRev1 === undefined &&
    parsedRev2 === undefined &&
    parsedRev === undefined &&
    parsedCouncil === undefined &&
    parsedFinal === undefined
  ) {
    throw new AppError("Vui lòng nhập ít nhất một cột điểm hợp lệ (0 - 10).", 400);
  }

  if (!thesis.draftScores) thesis.draftScores = {};
  if (!thesis.studentScoreStatus) {
    thesis.studentScoreStatus = {
      student1: { status: "UNGRADED", result: "PENDING" },
      student2: { status: "UNGRADED", result: "PENDING" },
    };
  }
  if (!thesis.studentScoreStatus[key]) {
    thesis.studentScoreStatus[key] = { status: "UNGRADED", result: "PENDING" };
  }

  const prefix = target.studentIndex === 2 ? "student2" : "student1";
  const previousScore = thesis.draftScores[`${prefix}FinalScore`] ?? null;

  if (parsedSup !== undefined) thesis.draftScores[`${prefix}SupervisorScore`] = parsedSup;
  if (parsedRev1 !== undefined) thesis.draftScores[`${prefix}Reviewer1Score`] = parsedRev1;
  if (parsedRev2 !== undefined) thesis.draftScores[`${prefix}Reviewer2Score`] = parsedRev2;
  if (parsedRev !== undefined) {
    thesis.draftScores[`${prefix}ReviewerScore`] = parsedRev;
  } else if (parsedRev1 !== undefined || parsedRev2 !== undefined) {
    const r1 = thesis.draftScores[`${prefix}Reviewer1Score`];
    const r2 = thesis.draftScores[`${prefix}Reviewer2Score`];
    if (r1 != null && r2 != null) {
      thesis.draftScores[`${prefix}ReviewerScore`] = Number(((r1 + r2) / 2).toFixed(2));
    } else if (r1 != null) {
      thesis.draftScores[`${prefix}ReviewerScore`] = r1;
    } else if (r2 != null) {
      thesis.draftScores[`${prefix}ReviewerScore`] = r2;
    }
  }
  if (parsedCouncil !== undefined) thesis.draftScores[`${prefix}CouncilScore`] = parsedCouncil;

  if (parsedFinal !== undefined) {
    thesis.draftScores[`${prefix}FinalScore`] = parsedFinal;
  } else {
    const sSup = thesis.draftScores[`${prefix}SupervisorScore`];
    const sRev = thesis.draftScores[`${prefix}ReviewerScore`];
    const sCoun = thesis.draftScores[`${prefix}CouncilScore`];
    if (sSup != null && sRev != null && sCoun != null) {
      thesis.draftScores[`${prefix}FinalScore`] = Number((sSup * 0.5 + sRev * 0.3 + sCoun * 0.2).toFixed(2));
    }
  }

  if (comment !== undefined) {
    thesis.draftScores[`${prefix}Comment`] = comment ? String(comment).trim() : null;
  }

  const now = new Date();
  thesis.draftScores[`${prefix}UpdatedBy`] = userId;
  thesis.draftScores[`${prefix}UpdatedAt`] = now;

  thesis.studentScoreStatus[key].status = "DRAFT";
  thesis.studentScoreStatus[key].lastEditedBy = userId;
  thesis.studentScoreStatus[key].lastEditedAt = now;

  const newScore = thesis.draftScores[`${prefix}FinalScore`] ?? null;

  if (!Array.isArray(thesis.scoreHistory)) thesis.scoreHistory = [];
  thesis.scoreHistory.push({
    studentId: target.studentId,
    studentIndex: target.studentIndex,
    action: "SAVE_DRAFT",
    performedBy: userId,
    performedRole: "TBM",
    performedAt: now,
    previousScore,
    newScore,
    previousStatus: currentStudentStatus,
    newStatus: "DRAFT",
    details: {
      supervisorScore: thesis.draftScores[`${prefix}SupervisorScore`] ?? null,
      reviewer1Score: thesis.draftScores[`${prefix}Reviewer1Score`] ?? null,
      reviewer2Score: thesis.draftScores[`${prefix}Reviewer2Score`] ?? null,
      reviewerScore: thesis.draftScores[`${prefix}ReviewerScore`] ?? null,
      councilScore: thesis.draftScores[`${prefix}CouncilScore`] ?? null,
      finalScore: newScore,
    },
  });

  // Lưu điểm nháp KHÔNG tự động công bố và KHÔNG chuyển thesis.status sang GRADED / COMPLETED
  thesis.markModified("draftScores");
  thesis.markModified("studentScoreStatus");
  thesis.markModified("scoreHistory");
  await thesis.save();

  const populated = await Thesis.findById(thesis._id)
    .populate({ path: "studentId", populate: { path: "userId", select: "fullName email phone" } })
    .populate({ path: "secondStudentId", populate: { path: "userId", select: "fullName email phone" } })
    .populate({ path: "supervisorId", populate: { path: "userId", select: "fullName email phone" } })
    .populate("academicTermId")
    .populate("scoreHistory.performedBy", "fullName email role");

  return {
    thesis: populated,
    auditInfo: {
      thesisId: String(thesis._id),
      academicTermId: String(thesis.academicTermId),
      studentId: target.studentId,
      studentIndex: target.studentIndex,
      operationType: "SAVE_DRAFT",
      previousScore,
      newScore,
      previousStatus: currentStudentStatus,
      newStatus: "DRAFT",
    },
  };
};

// ==========================================
// TBM: Xác nhận và Công bố điểm KLTN độc lập theo từng sinh viên (SV1 / SV2 hoặc cả nhóm), hỗ trợ kỳ cũ
// ==========================================
const publishThesisScoreByTbm = async (
  thesisId,
  { userId, userRole, studentId = null, studentIndex = null } = {},
) => {
  if (userRole !== "TBM") {
    throw new AppError("Chỉ Trưởng bộ môn (TBM) mới có quyền xác nhận và công bố điểm KLTN.", 403, "FORBIDDEN_TBM_ONLY");
  }

  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận.", 404);
  }
  if (!thesis.academicTermId) {
    throw new AppError("Đề tài khóa luận chưa gắn với học kỳ hợp lệ.", 400, "ACADEMIC_TERM_REQUIRED");
  }
  if (thesis.status === "REJECTED") {
    throw new AppError("Đề tài đã bị từ chối, không thể công bố điểm.", 400);
  }

  const isTwoStudentGroup = Boolean(thesis.studentCount === 2 && thesis.secondStudentId);
  const targets = [];
  if (studentId || (studentIndex !== null && studentIndex !== undefined && studentIndex !== "")) {
    targets.push(resolveThesisTargetStudent(thesis, { studentId, studentIndex }));
  } else {
    targets.push(resolveThesisTargetStudent(thesis, { studentIndex: 1 }));
    if (isTwoStudentGroup) {
      targets.push(resolveThesisTargetStudent(thesis, { studentIndex: 2 }));
    }
  }

  if (!thesis.scores) thesis.scores = {};
  if (!thesis.draftScores) thesis.draftScores = {};
  if (!thesis.publishedScores) thesis.publishedScores = {};
  if (!thesis.studentScoreStatus) {
    thesis.studentScoreStatus = {
      student1: { status: "UNGRADED", result: "PENDING" },
      student2: { status: "UNGRADED", result: "PENDING" },
    };
  }
  if (!Array.isArray(thesis.scoreHistory)) thesis.scoreHistory = [];

  const now = new Date();
  const publishedStudents = [];

  for (const target of targets) {
    const idx = target.studentIndex;
    const prefix = idx === 2 ? "student2" : "student1";
    const key = prefix;

    if (!thesis.studentScoreStatus[key]) {
      thesis.studentScoreStatus[key] = { status: "UNGRADED", result: "PENDING" };
    }

    const previousStatus = thesis.studentScoreStatus[key].status || "UNGRADED";
    const draftSup = thesis.draftScores[`${prefix}SupervisorScore`];
    const draftRev1 = thesis.draftScores[`${prefix}Reviewer1Score`];
    const draftRev2 = thesis.draftScores[`${prefix}Reviewer2Score`];
    const draftRev = thesis.draftScores[`${prefix}ReviewerScore`];
    const draftCouncil = thesis.draftScores[`${prefix}CouncilScore`];
    const draftFinal = thesis.draftScores[`${prefix}FinalScore`];

    // Copy điểm thành phần từ nháp sang điểm chính thức (chỉ cho đúng sinh viên này)
    if (draftSup != null) thesis.scores[`${prefix}SupervisorScore`] = draftSup;
    if (draftRev1 != null) thesis.scores[`${prefix}Reviewer1Score`] = draftRev1;
    if (draftRev2 != null) thesis.scores[`${prefix}Reviewer2Score`] = draftRev2;
    if (draftRev != null) thesis.scores[`${prefix}ReviewerScore`] = draftRev;
    if (draftCouncil != null) thesis.scores[`${prefix}CouncilScore`] = draftCouncil;

    // Xác định điểm cuối cùng cá nhân
    let computedFinal = draftFinal ?? thesis.scores[`${prefix}FinalScore`] ?? null;
    if (computedFinal == null) {
      const sSup = thesis.scores[`${prefix}SupervisorScore`];
      const sRev = thesis.scores[`${prefix}ReviewerScore`];
      const sCoun = thesis.scores[`${prefix}CouncilScore`];
      if (sSup != null && sRev != null && sCoun != null) {
        computedFinal = Number((Number(sSup) * 0.5 + Number(sRev) * 0.3 + Number(sCoun) * 0.2).toFixed(2));
      }
    }

    const isFailedFlag = idx === 2 ? Boolean(thesis.scores.isStudent2Failed) : Boolean(thesis.scores.isStudent1Failed);
    if (isFailedFlag && computedFinal == null) {
      computedFinal = 0;
    }

    if (computedFinal === null || computedFinal === undefined || isNaN(Number(computedFinal))) {
      throw new AppError(
        `Sinh viên ${idx} chưa có đủ điểm hợp lệ để xác nhận và công bố.`,
        400,
        "INCOMPLETE_SCORE",
      );
    }

    const numericFinal = Number(Number(computedFinal).toFixed(2));
    if (numericFinal < 0 || numericFinal > 10) {
      throw new AppError(`Điểm tổng kết của sinh viên ${idx} không hợp lệ (0 - 10).`, 400);
    }

    const previousFinalScore = thesis.scores[`${prefix}FinalScore`] ?? null;
    const outcome = !isFailedFlag && numericFinal >= THESIS_PASS_SCORE ? "PASS" : "FAIL";
    const deadlineAt = new Date(now.getTime() + AUTO_FAIL_WINDOW_MS);
    const colEval = evaluateStudentThreeScoreColumns(thesis, idx);

    thesis.scores[`${prefix}FinalScore`] = numericFinal;
    thesis.studentScoreStatus[key].status = "PUBLISHED";
    thesis.studentScoreStatus[key].result = outcome;
    thesis.studentScoreStatus[key].publishedAt = thesis.studentScoreStatus[key].publishedAt || now;
    thesis.studentScoreStatus[key].publishedBy = userId;
    thesis.studentScoreStatus[key].completionDeadlineAt =
      thesis.studentScoreStatus[key].completionDeadlineAt || deadlineAt;
    thesis.studentScoreStatus[key].autoFailProcessed = colEval.isComplete;
    thesis.studentScoreStatus[key].missingScoreColumns = colEval.missingColumns;
    thesis.studentScoreStatus[key].presentScoreColumns = colEval.presentColumns;
    thesis.studentScoreStatus[key].lastEditedBy = userId;
    thesis.studentScoreStatus[key].lastEditedAt = now;

    if (!thesis.scorePublishedAt) {
      thesis.scorePublishedAt = now;
      thesis.scoreCompletionDeadlineAt = deadlineAt;
    }

    if (thesis.scores[`${prefix}SupervisorScore`] != null) thesis.publishedScores.supervisorScore = true;
    if (thesis.scores[`${prefix}Reviewer1Score`] != null) thesis.publishedScores.reviewer1Score = true;
    if (thesis.scores[`${prefix}Reviewer2Score`] != null) thesis.publishedScores.reviewer2Score = true;
    if (thesis.scores[`${prefix}ReviewerScore`] != null) thesis.publishedScores.reviewerScore = true;
    if (thesis.scores[`${prefix}CouncilScore`] != null) thesis.publishedScores.councilScore = true;
    thesis.publishedScores.finalScore = true;

    thesis.scoreHistory.push({
      studentId: target.studentId,
      studentIndex: idx,
      action: "CONFIRM_PUBLISH",
      performedBy: userId,
      performedRole: "TBM",
      performedAt: now,
      previousScore: previousFinalScore ?? draftFinal ?? null,
      newScore: numericFinal,
      previousStatus,
      newStatus: "PUBLISHED",
      details: { outcome },
    });

    publishedStudents.push({
      studentId: target.studentId,
      studentIndex: idx,
      finalScore: numericFinal,
      outcome,
      previousStatus,
    });
  }

  // Cập nhật trường hiển thị chung finalScore CHỈ cho đề tài 1 sinh viên (không dùng TB nhóm quyết định đạt/rớt cá nhân)
  if (!isTwoStudentGroup && thesis.scores.student1FinalScore != null) {
    thesis.scores.finalScore = thesis.scores.student1FinalScore;
  }

  // Cập nhật trạng thái hồ sơ: COMPLETED nếu tất cả SV đã công bố, ngược lại GRADED
  const s1Published = thesis.studentScoreStatus.student1?.status === "PUBLISHED";
  const s2Published = !isTwoStudentGroup || thesis.studentScoreStatus.student2?.status === "PUBLISHED";
  thesis.status = s1Published && s2Published ? "COMPLETED" : "GRADED";

  thesis.markModified("scores");
  thesis.markModified("publishedScores");
  thesis.markModified("studentScoreStatus");
  thesis.markModified("scoreHistory");
  await thesis.save();

  // Gửi thông báo cho từng sinh viên được công bố điểm
  for (const ps of publishedStudents) {
    if (ps.studentId) {
      const stu = await Student.findById(ps.studentId).populate("userId");
      if (stu?.userId?._id) {
        await notificationService.createNotification({
          recipientId: stu.userId._id,
          type: "THESIS",
          title: "Công bố điểm Khóa luận tốt nghiệp",
          message: "Điểm Khóa luận tốt nghiệp của bạn đã được Trưởng bộ môn xác nhận và công bố chính thức.",
          referenceId: thesis._id,
          referenceModel: "Thesis",
          link: "/student/thesis",
        });
      }
    }
  }

  const populated = await Thesis.findById(thesis._id)
    .populate({ path: "studentId", populate: { path: "userId", select: "fullName email phone" } })
    .populate({ path: "secondStudentId", populate: { path: "userId", select: "fullName email phone" } })
    .populate({ path: "supervisorId", populate: { path: "userId", select: "fullName email phone" } })
    .populate("academicTermId")
    .populate("scoreHistory.performedBy", "fullName email role");

  const firstPub = publishedStudents[0] || {};
  return {
    thesis: populated,
    publishedStudents,
    auditInfo: {
      thesisId: String(thesis._id),
      academicTermId: String(thesis.academicTermId),
      studentId: firstPub.studentId || null,
      studentIndex: firstPub.studentIndex || 1,
      operationType: "CONFIRM_PUBLISH",
      previousScore: firstPub.finalScore ?? null,
      newScore: firstPub.finalScore ?? null,
      previousStatus: firstPub.previousStatus || "DRAFT",
      newStatus: "PUBLISHED",
      publishedStudents,
    },
  };
};

// ==========================================
// TBM: Điều chỉnh điểm KLTN đã công bố (Bắt buộc có lý do, độc lập SV1/SV2, hỗ trợ kỳ cũ)
// ==========================================
const adjustPublishedThesisScoreByTbm = async (
  thesisId,
  {
    userId,
    userRole,
    studentId = null,
    studentIndex = null,
    finalScore,
    supervisorScore,
    reviewer1Score,
    reviewer2Score,
    reviewerScore,
    councilScore,
    reason,
    exceptionApproved = false,
  } = {},
) => {
  if (userRole !== "TBM") {
    throw new AppError("Chỉ Trưởng bộ môn (TBM) mới có quyền điều chỉnh điểm KLTN đã công bố.", 403, "FORBIDDEN_TBM_ONLY");
  }

  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận.", 404);
  }
  if (!thesis.academicTermId) {
    throw new AppError("Đề tài khóa luận chưa gắn với học kỳ hợp lệ.", 400, "ACADEMIC_TERM_REQUIRED");
  }

  const target = resolveThesisTargetStudent(thesis, { studentId, studentIndex });

  // Hồ sơ KLTN thuộc học kỳ cũ đã công bố bị khóa chỉnh sửa thông thường (HTTP 403),
  // trừ trường hợp quy trình ngoại lệ có phê duyệt rõ ràng (exceptionApproved === true) kèm lý do bắt buộc.
  if (exceptionApproved !== true) {
    await assertThesisNotLockedByOldTerm(thesis, {
      studentIndex: target.studentIndex,
      actionName: "điều chỉnh điểm khóa luận đã công bố của học kỳ cũ",
    });
  }

  const cleanReason = typeof reason === "string" ? reason.trim() : "";
  if (!cleanReason) {
    throw new AppError("Bắt buộc nhập lý do khi điều chỉnh điểm đã công bố.", 400, "ADJUST_REASON_REQUIRED");
  }

  const idx = target.studentIndex;
  const prefix = idx === 2 ? "student2" : "student1";
  const key = prefix;

  const currentStatus = thesis.studentScoreStatus?.[key]?.status || "UNGRADED";
  const isPublished = Boolean(
    currentStatus === "PUBLISHED" ||
      ((thesis.status === "COMPLETED" || thesis.status === "GRADED") &&
        (thesis.scores?.[`${prefix}FinalScore`] != null ||
          (idx === 1 && thesis.scores?.finalScore != null))),
  );

  if (!isPublished) {
    throw new AppError(
      `Điểm của sinh viên ${idx} chưa được công bố. Vui lòng sử dụng chức năng chỉnh sửa điểm nháp.`,
      400,
      "SCORE_NOT_PUBLISHED",
    );
  }

  const parsedFinal = parseOptionalScore(finalScore, "Điểm tổng kết mới");
  const parsedSup = parseOptionalScore(supervisorScore, "Điểm GVHD mới");
  const parsedRev1 = parseOptionalScore(reviewer1Score, "Điểm Phản biện 1 mới");
  const parsedRev2 = parseOptionalScore(reviewer2Score, "Điểm Phản biện 2 mới");
  const parsedRev = parseOptionalScore(reviewerScore, "Điểm Phản biện mới");
  const parsedCouncil = parseOptionalScore(councilScore, "Điểm Hội đồng mới");

  if (!thesis.scores) thesis.scores = {};
  if (!thesis.studentScoreStatus) {
    thesis.studentScoreStatus = {
      student1: { status: "UNGRADED", result: "PENDING" },
      student2: { status: "UNGRADED", result: "PENDING" },
    };
  }
  if (!thesis.studentScoreStatus[key]) {
    thesis.studentScoreStatus[key] = { status: "PUBLISHED", result: "PENDING" };
  }

  const previousScore =
    thesis.scores[`${prefix}FinalScore`] ?? (idx === 1 ? thesis.scores.finalScore ?? null : null);

  if (parsedSup !== undefined) thesis.scores[`${prefix}SupervisorScore`] = parsedSup;
  if (parsedRev1 !== undefined) thesis.scores[`${prefix}Reviewer1Score`] = parsedRev1;
  if (parsedRev2 !== undefined) thesis.scores[`${prefix}Reviewer2Score`] = parsedRev2;
  if (parsedRev !== undefined) thesis.scores[`${prefix}ReviewerScore`] = parsedRev;
  if (parsedCouncil !== undefined) thesis.scores[`${prefix}CouncilScore`] = parsedCouncil;

  let newFinalScore = parsedFinal;
  if (newFinalScore === undefined) {
    const sSup = thesis.scores[`${prefix}SupervisorScore`];
    const sRev = thesis.scores[`${prefix}ReviewerScore`];
    const sCoun = thesis.scores[`${prefix}CouncilScore`];
    if (sSup != null && sRev != null && sCoun != null) {
      newFinalScore = Number((Number(sSup) * 0.5 + Number(sRev) * 0.3 + Number(sCoun) * 0.2).toFixed(2));
    }
  }

  if (newFinalScore === undefined || newFinalScore === null) {
    throw new AppError("Vui lòng nhập điểm tổng kết mới hợp lệ (0 - 10).", 400);
  }

  const now = new Date();
  thesis.scores[`${prefix}FinalScore`] = newFinalScore;

  const isTwoStudentGroup = Boolean(thesis.studentCount === 2 && thesis.secondStudentId);
  if (!isTwoStudentGroup && idx === 1) {
    thesis.scores.finalScore = newFinalScore;
  }

  // Cập nhật lại kết quả cá nhân (PASS >= 4.0 / FAIL < 4.0) mà KHÔNG ảnh hưởng sinh viên còn lại
  const outcome = newFinalScore >= THESIS_PASS_SCORE ? "PASS" : "FAIL";
  if (idx === 1 && newFinalScore >= THESIS_PASS_SCORE && thesis.scores.isStudent1Failed) {
    thesis.scores.isStudent1Failed = false;
    thesis.scores.student1FailReason = null;
  }
  if (idx === 2 && newFinalScore >= THESIS_PASS_SCORE && thesis.scores.isStudent2Failed) {
    thesis.scores.isStudent2Failed = false;
    thesis.scores.student2FailReason = null;
  }

  thesis.studentScoreStatus[key].status = "PUBLISHED";
  thesis.studentScoreStatus[key].result = outcome;
  thesis.studentScoreStatus[key].lastEditedBy = userId;
  thesis.studentScoreStatus[key].lastEditedAt = now;

  if (!Array.isArray(thesis.scoreHistory)) thesis.scoreHistory = [];
  thesis.scoreHistory.push({
    studentId: target.studentId,
    studentIndex: idx,
    action: "ADJUST_PUBLISHED",
    performedBy: userId,
    performedRole: "TBM",
    performedAt: now,
    previousScore,
    newScore: newFinalScore,
    previousStatus: "PUBLISHED",
    newStatus: "PUBLISHED",
    reason: cleanReason,
    details: { outcome },
  });

  thesis.markModified("scores");
  thesis.markModified("studentScoreStatus");
  thesis.markModified("scoreHistory");
  await thesis.save();

  const populated = await Thesis.findById(thesis._id)
    .populate({ path: "studentId", populate: { path: "userId", select: "fullName email phone" } })
    .populate({ path: "secondStudentId", populate: { path: "userId", select: "fullName email phone" } })
    .populate({ path: "supervisorId", populate: { path: "userId", select: "fullName email phone" } })
    .populate("academicTermId")
    .populate("scoreHistory.performedBy", "fullName email role");

  return {
    thesis: populated,
    previousScore,
    newScore: newFinalScore,
    reason: cleanReason,
    outcome,
    auditInfo: {
      thesisId: String(thesis._id),
      academicTermId: String(thesis.academicTermId),
      studentId: target.studentId,
      studentIndex: idx,
      operationType: "ADJUST_PUBLISHED",
      previousScore,
      newScore: newFinalScore,
      previousStatus: "PUBLISHED",
      newStatus: "PUBLISHED",
      reason: cleanReason,
      outcome,
    },
  };
};

// ==========================================
// TBM / ADMIN: Lấy lịch sử nhập, sửa, công bố và điều chỉnh điểm KLTN
// ==========================================
const getThesisScoreHistory = async (thesisId) => {
  if (!thesisId || !mongoose.Types.ObjectId.isValid(thesisId)) {
    throw new AppError("Mã đề tài khóa luận không hợp lệ.", 400);
  }

  const thesis = await Thesis.findById(thesisId)
    .populate({ path: "studentId", populate: { path: "userId", select: "fullName email" } })
    .populate({ path: "secondStudentId", populate: { path: "userId", select: "fullName email" } })
    .populate("academicTermId")
    .populate("scoreHistory.performedBy", "fullName email role")
    .lean();

  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận.", 404);
  }

  const auditLogs = await Log.find({
    module: "THESIS",
    targetId: thesis._id,
  })
    .sort({ createdAt: -1 })
    .populate("userId", "fullName email role")
    .lean();

  return {
    thesisId: thesis._id,
    thesisTitle: thesis.thesisTitle,
    academicTerm: thesis.academicTermId || null,
    student1: thesis.studentId || null,
    student2: thesis.secondStudentId || null,
    scores: thesis.scores || {},
    draftScores: thesis.draftScores || {},
    studentScoreStatus: thesis.studentScoreStatus || {},
    scoreHistory: thesis.scoreHistory || [],
    auditLogs,
  };
};

// ====================
// Student 2: Respond to Group Invitation (ACCEPT / REJECT)
// ====================
const respondStudent2Invitation = async (thesisId, userId, action) => {
  if (!["ACCEPT", "REJECT"].includes(action)) {
    throw new AppError("Hành động không hợp lệ (ACCEPT hoặc REJECT)", 400);
  }

  const student2 = await Student.findOne({ userId }).populate("userId");
  if (!student2) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const thesis = await Thesis.findById(thesisId)
    .populate({ path: "studentId", populate: { path: "userId" } })
    .populate({ path: "secondStudentId", populate: { path: "userId" } })
    .populate({ path: "supervisorId", populate: { path: "userId" } });

  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  await assertDocTermWritable(thesis, "phản hồi lời mời ghép nhóm khóa luận", {
    requireActive: true,
  });

  if (
    !thesis.secondStudentId ||
    thesis.secondStudentId._id.toString() !== student2._id.toString()
  ) {
    throw new AppError("Bạn không có lời mời tham gia đề tài này", 403);
  }

  assertThesisEditableByStudent(thesis, student2._id);

  if (thesis.status !== "WAITING_FOR_STUDENT2_CONFIRMATION") {
    throw new AppError("Lời mời tham gia đề tài này đã được xử lý hoặc không còn hiệu lực", 400);
  }

  const sv1 = thesis.studentId;
  const sv2Name = student2.userId?.fullName || student2.studentCode;
  const sv2Code = student2.studentCode;

  // Check if group registration has expired (60 minutes)
  if (isThesisExpired(thesis)) {
    await cancelExpiredThesis(thesis);
    throw new AppError("Thời hạn đăng ký nhóm (60 phút) đã hết hạn. Đề tài nhóm đã tự động bị hủy.", 400);
  }

  if (action === "ACCEPT") {
    const activeTermDoc = thesis.academicTermId
      ? await AcademicTerm.findById(thesis.academicTermId)
      : await academicTermService.getCurrentAcademicTerm(new Date());
    validateThesisRegistrationWindow(activeTermDoc);

    // Kiểm tra lại điều kiện KLTN của SV2 xuyên suốt lịch sử học kỳ trước khi chấp nhận lời mời
    const sv2Eligibility = await checkThesisEligibility(student2._id, activeTermDoc._id, {
      excludeThesisId: thesis._id,
    });
    if (!sv2Eligibility.canRegister) {
      throw new AppError(
        sv2Eligibility.reason || "Bạn không đủ điều kiện tham gia nhóm Khóa luận tốt nghiệp.",
        409,
        sv2Eligibility.code || "THESIS_NOT_ELIGIBLE",
      );
    }

    thesis.student2Status = "ACCEPTED";
    thesis.status = "WAITING_FOR_SUPERVISOR_REQUEST";
    if (!thesis.expiresAt) {
      thesis.expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    }
    await thesis.save();

    student2.thesisRegistered = true;
    await student2.save();

    // Notify SV1
    if (sv1.userId?._id) {
      await notificationService.createNotification({
        recipientId: sv1.userId._id,
        type: "THESIS",
        title: "Sinh viên 2 đã đồng ý tham gia nhóm",
        message: `Sinh viên ${sv2Name} (${sv2Code}) đã đồng ý tham gia nhóm đề tài "${thesis.thesisTitle}". Bạn có thể gửi yêu cầu đến Giảng viên hướng dẫn.`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/student/thesis",
      });
    }
  } else {
    // REJECT
    thesis.student2Status = "REJECTED";
    thesis.secondStudentId = null;
    thesis.studentCount = 1;
    thesis.status = "WAITING_FOR_SUPERVISOR_REQUEST";
    thesis.expiresAt = null;
    await thesis.save();

    // Release SV2
    student2.thesisRegistered = false;
    await student2.save();

    // If thesis was created from Topic, update registeredGroups
    if (thesis.topicId) {
      await ThesisTopic.updateOne(
        { _id: thesis.topicId, "registeredGroups.thesisId": thesis._id },
        {
          $set: {
            "registeredGroups.$.secondStudentId": null,
            "registeredGroups.$.secondStudentCode": null,
          },
        }
      );
    }

    // Notify SV1
    if (sv1.userId?._id) {
      await notificationService.createNotification({
        recipientId: sv1.userId._id,
        type: "THESIS",
        title: "Sinh viên 2 đã từ chối tham gia nhóm",
        message: `Sinh viên ${sv2Name} (${sv2Code}) đã từ chối tham gia nhóm đề tài "${thesis.thesisTitle}". Bạn có thể gửi yêu cầu GVHD với tư cách cá nhân hoặc mời sinh viên khác.`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/student/thesis",
      });
    }
  }

  return await Thesis.findById(thesis._id)
    .populate({ path: "studentId", populate: { path: "userId" } })
    .populate({ path: "secondStudentId", populate: { path: "userId" } })
    .populate({ path: "supervisorId", populate: { path: "userId" } });
};

// ====================
// Student 1: Send Request to Supervisor (GVHD)
// ====================
const sendSupervisorRequest = async (thesisId, userId) => {
  const student = await Student.findOne({ userId }).populate("userId");
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const thesis = await Thesis.findById(thesisId)
    .populate({ path: "studentId", populate: { path: "userId" } })
    .populate({ path: "secondStudentId", populate: { path: "userId" } })
    .populate({ path: "supervisorId", populate: { path: "userId" } });

  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }


  // Only SV1 (leader) can send request to supervisor
  if (thesis.studentId._id.toString() !== student._id.toString()) {
    throw new AppError("Chỉ có trưởng nhóm (SV1) mới có quyền gửi yêu cầu đến Giảng viên hướng dẫn", 403);
  }

  assertThesisEditableByStudent(thesis, student._id);

  if (thesis.status !== "WAITING_FOR_SUPERVISOR_REQUEST") {
    throw new AppError(`Không thể gửi yêu cầu khi đề tài ở trạng thái ${thesis.status}`, 400);
  }

  // Check if group registration has expired (60 minutes)
  if (isThesisExpired(thesis)) {
    await cancelExpiredThesis(thesis);
    throw new AppError("Thời hạn đăng ký nhóm (60 phút) đã hết hạn. Đề tài nhóm đã tự động bị hủy.", 400);
  }

  // Validate Registration Window
  const activeTermDoc = thesis.academicTermId
    ? await AcademicTerm.findById(thesis.academicTermId)
    : await academicTermService.getCurrentAcademicTerm(new Date());
  validateThesisRegistrationWindow(activeTermDoc);

  // If group has 2 students, SV2 MUST be ACCEPTED
  if (thesis.studentCount === 2) {
    if (!thesis.secondStudentId || thesis.student2Status !== "ACCEPTED") {
      throw new AppError("Không thể gửi yêu cầu đến GVHD khi Sinh viên thứ hai chưa xác nhận đồng ý tham gia", 400);
    }
  }

  // Check Lecturer Capacity
  const activeTerm = activeTermDoc._id;
  const supervisor = await Lecturer.findById(thesis.supervisorId._id || thesis.supervisorId).populate("userId");
  if (!supervisor) {
    throw new AppError("Không tìm thấy giảng viên hướng dẫn", 404);
  }

  const activeSupervisedTheses = await Thesis.find({
    academicTermId: activeTerm,
    supervisorId: supervisor._id,
    _id: { $ne: thesis._id },
    status: {
      $in: [
        "PENDING_SUPERVISOR_APPROVAL",
        "PENDING_TBM_APPROVAL",
        "PENDING_SUPERVISOR_ACCEPTANCE",
        "APPROVED",
        "ASSIGNED_REVIEWERS",
        "IN_PROGRESS",
      ],
    },
  }).select("secondStudentId");

  let currentSupervisedStudents = 0;
  activeSupervisedTheses.forEach((t) => {
    currentSupervisedStudents += t.secondStudentId ? 2 : 1;
  });

  const studentsCount = thesis.secondStudentId ? 2 : 1;
  const maxCapacity = supervisor.maxSupervisedStudents ?? supervisor.maxStudents ?? 5;

  if (currentSupervisedStudents + studentsCount > maxCapacity) {
    throw new AppError(
      "Giảng viên đã đạt số lượng sinh viên hướng dẫn tối đa trong học kỳ này.",
      400
    );
  }

  thesis.status = "PENDING_SUPERVISOR_APPROVAL";
  thesis.submittedAt = new Date();
  thesis.expiresAt = null; // Important: Clear 60-minute expiration countdown once submitted to GV!
  await thesis.save();

  // Send Notification to Supervisor
  const sv1Name = thesis.studentId.userId?.fullName || thesis.studentId.studentCode;
  const sv1Code = thesis.studentId.studentCode;
  let messageContent = `Sinh viên ${sv1Name} (${sv1Code}) vừa nộp đề tài: "${thesis.thesisTitle}". Vui lòng xem và duyệt đề tài.`;

  if (thesis.secondStudentId) {
    const sv2Name = thesis.secondStudentId.userId?.fullName || thesis.secondStudentId.studentCode;
    const sv2Code = thesis.secondStudentId.studentCode;
    messageContent = `Sinh viên ${sv1Name} (${sv1Code}) và ${sv2Name} (${sv2Code}) vừa nộp đề tài: "${thesis.thesisTitle}". Vui lòng xem và duyệt đề tài.`;
  }

  const supervisorRecipientId = supervisor.userId?._id || supervisor.userId;
  if (supervisorRecipientId) {
    await notificationService.createNotification({
      recipientId: supervisorRecipientId,
      type: "THESIS",
      title: "Đề tài khóa luận mới cần duyệt",
      message: messageContent,
      referenceId: thesis._id,
      referenceModel: "Thesis",
      link: "/lecturer/theses",
    });
  }

  // Also notify SV2 if 2 SV
  if (thesis.secondStudentId?.userId?._id) {
    await notificationService.createNotification({
      recipientId: thesis.secondStudentId.userId._id,
      type: "THESIS",
      title: "Đề tài đã gửi đến Giảng viên hướng dẫn",
      message: `Trưởng nhóm đã gửi đề tài "${thesis.thesisTitle}" đến Giảng viên hướng dẫn để duyệt.`,
      referenceId: thesis._id,
      referenceModel: "Thesis",
      link: "/student/thesis",
    });
  }

  return await Thesis.findById(thesis._id)
    .populate({ path: "studentId", populate: { path: "userId" } })
    .populate({ path: "secondStudentId", populate: { path: "userId" } })
    .populate({ path: "supervisorId", populate: { path: "userId" } });
};

// ====================
// Student 1: Invite or Change Student 2
// ====================
const inviteStudent2 = async (thesisId, userId, { secondStudentId, secondStudentCode }) => {
  const student = await Student.findOne({ userId }).populate("userId");
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const thesis = await Thesis.findById(thesisId).populate("studentId");
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }


  if (thesis.studentId._id.toString() !== student._id.toString()) {
    throw new AppError("Chỉ có trưởng nhóm mới có quyền mời thành viên", 403);
  }

  if (!["WAITING_FOR_SUPERVISOR_REQUEST", "WAITING_FOR_STUDENT2_CONFIRMATION"].includes(thesis.status)) {
    throw new AppError("Không thể mời thành viên khi đề tài đã gửi GVHD hoặc đang được xét duyệt", 400);
  }

  // Đảm bảo đề tài thuộc học kỳ ACTIVE hiện tại
  await assertDocTermWritable(thesis, "mời sinh viên tham gia nhóm khóa luận", {
    requireActive: true,
  });
  assertThesisEditableByStudent(thesis, student._id);

  // Validate Registration Window
  const activeTermDoc = thesis.academicTermId
    ? await AcademicTerm.findById(thesis.academicTermId)
    : await academicTermService.getCurrentAcademicTerm(new Date());
  validateThesisRegistrationWindow(activeTermDoc);

  let student2 = null;
  if (secondStudentId) {
    student2 = await Student.findById(secondStudentId).populate("userId");
  } else if (secondStudentCode) {
    student2 = await Student.findOne({
      studentCode: secondStudentCode.trim().toUpperCase(),
    }).populate("userId");
  }

  if (!student2) {
    throw new AppError("Không tìm thấy sinh viên thứ hai", 404);
  }

  if (student2._id.toString() === student._id.toString()) {
    throw new AppError("Sinh viên thứ hai không được trùng với bạn", 400);
  }

  const activeTerm = activeTermDoc._id;

  // Kiểm tra điều kiện KLTN của SV2 xuyên suốt lịch sử học kỳ (không tiết lộ điểm cá nhân)
  const sv2Eligibility = await checkThesisEligibility(student2._id, activeTerm, {
    excludeThesisId: thesis._id,
  });
  if (!sv2Eligibility.canRegister) {
    const sv2Label = student2.userId?.fullName || student2.studentCode;
    let sv2Msg = `Sinh viên ${sv2Label} không đủ điều kiện tham gia nhóm KLTN.`;
    if (sv2Eligibility.status === "PASSED") {
      sv2Msg = `Sinh viên ${sv2Label} đã hoàn thành và đạt Khóa luận tốt nghiệp ở học kỳ trước, không thể tham gia nhóm mới.`;
    } else if (sv2Eligibility.status === "PENDING_PREVIOUS_RESULT") {
      sv2Msg = `Sinh viên ${sv2Label} còn hồ sơ Khóa luận tốt nghiệp ở học kỳ trước chưa có kết quả cuối cùng, không thể tham gia nhóm mới.`;
    } else if (sv2Eligibility.status === "ACTIVE_IN_TERM") {
      sv2Msg = `Sinh viên ${sv2Label} đã tham gia đề tài khác trong học kỳ này.`;
    }
    throw new AppError(sv2Msg, 409, sv2Eligibility.code || "THESIS_NOT_ELIGIBLE");
  }

  thesis.secondStudentId = student2._id;
  thesis.studentCount = 2;
  thesis.student2Status = "PENDING";
  thesis.status = "WAITING_FOR_STUDENT2_CONFIRMATION";
  thesis.expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  await thesis.save();

  student2.thesisRegistered = true;
  await student2.save();

  // If thesis was created from Topic, update registeredGroups
  if (thesis.topicId) {
    await ThesisTopic.updateOne(
      { _id: thesis.topicId, "registeredGroups.thesisId": thesis._id },
      {
        $set: {
          "registeredGroups.$.secondStudentId": student2._id,
          "registeredGroups.$.secondStudentCode": student2.studentCode,
        },
      }
    );
  }

  // Send notification to SV2
  const sv1Name = student.userId?.fullName || student.studentCode;
  const sv1Code = student.studentCode;
  if (student2.userId?._id) {
    await notificationService.createNotification({
      recipientId: student2.userId._id,
      type: "THESIS",
      title: "Lời mời tham gia nhóm Khóa luận tốt nghiệp",
      message: `Sinh viên ${sv1Name} (${sv1Code}) đã mời bạn tham gia nhóm làm đề tài Khóa luận: "${thesis.thesisTitle}". Vui lòng xác nhận hoặc từ chối.`,
      referenceId: thesis._id,
      referenceModel: "Thesis",
      link: "/student/thesis",
    });
  }

  return await Thesis.findById(thesis._id)
    .populate({ path: "studentId", populate: { path: "userId" } })
    .populate({ path: "secondStudentId", populate: { path: "userId" } })
    .populate({ path: "supervisorId", populate: { path: "userId" } });
};

// ====================
// Student 1: Cancel Pending Student 2 Invite
// ====================
const cancelStudent2Invite = async (thesisId, userId) => {
  const student = await Student.findOne({ userId }).populate("userId");
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const thesis = await Thesis.findById(thesisId).populate("studentId secondStudentId");
  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  await assertDocTermWritable(thesis, "hủy lời mời thành viên nhóm", { requireActive: true });
  assertThesisEditableByStudent(thesis, student._id);

  if (thesis.studentId._id.toString() !== student._id.toString()) {
    throw new AppError("Chỉ có trưởng nhóm mới có quyền hủy lời mời", 403);
  }

  if (thesis.status !== "WAITING_FOR_STUDENT2_CONFIRMATION") {
    throw new AppError("Không thể hủy lời mời ở trạng thái này", 400);
  }

  const prevStudent2 = thesis.secondStudentId;
  thesis.secondStudentId = null;
  thesis.studentCount = 1;
  thesis.student2Status = null;
  thesis.status = "WAITING_FOR_SUPERVISOR_REQUEST";
  thesis.expiresAt = null;
  await thesis.save();

  if (prevStudent2) {
    const s2Doc = await Student.findById(prevStudent2._id || prevStudent2);
    if (s2Doc) {
      s2Doc.thesisRegistered = false;
      await s2Doc.save();
    }

    if (prevStudent2.userId?._id || prevStudent2.userId) {
      const uId = prevStudent2.userId._id || prevStudent2.userId;
      await notificationService.createNotification({
        recipientId: uId,
        type: "THESIS",
        title: "Lời mời tham gia nhóm đã bị hủy",
        message: `Lời mời tham gia nhóm đề tài "${thesis.thesisTitle}" đã được hủy bởi trưởng nhóm.`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/student/thesis",
      });
    }
  }

  // If thesis was created from Topic, update registeredGroups
  if (thesis.topicId) {
    await ThesisTopic.updateOne(
      { _id: thesis.topicId, "registeredGroups.thesisId": thesis._id },
      {
        $set: {
          "registeredGroups.$.secondStudentId": null,
          "registeredGroups.$.secondStudentCode": null,
        },
      }
    );
  }

  return await Thesis.findById(thesis._id)
    .populate({ path: "studentId", populate: { path: "userId" } })
    .populate({ path: "secondStudentId", populate: { path: "userId" } })
    .populate({ path: "supervisorId", populate: { path: "userId" } });
};

// ====================
// Student 2: Cancel Group Participation (before supervisor approval)
// ====================
const cancelGroupParticipationByStudent2 = async (thesisId, userId) => {
  const student2 = await Student.findOne({ userId }).populate("userId");
  if (!student2) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const thesis = await Thesis.findById(thesisId)
    .populate({ path: "studentId", populate: { path: "userId" } })
    .populate({ path: "secondStudentId", populate: { path: "userId" } })
    .populate({ path: "supervisorId", populate: { path: "userId" } });

  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  await assertDocTermWritable(thesis, "phản hồi lời mời ghép nhóm khóa luận", {
    requireActive: true,
  });

  if (
    !thesis.secondStudentId ||
    thesis.secondStudentId._id.toString() !== student2._id.toString()
  ) {
    throw new AppError("Bạn không phải là thành viên thứ hai của đề tài này", 403);
  }

  assertThesisEditableByStudent(thesis, student2._id);

  // Check if SV1 already sent request to supervisor
  if (
    [
      "PENDING_SUPERVISOR_APPROVAL",
      "PENDING_SUPERVISOR_ACCEPTANCE",
      "PENDING_TBM_APPROVAL",
    ].includes(thesis.status)
  ) {
    throw new AppError(
      "Không thể hủy tham gia nhóm khi đề tài đã được gửi yêu cầu đến Giảng viên hướng dẫn.",
      400
    );
  }

  // Check if supervisor already approved
  const NON_CANCELLABLE_STATUSES = [
    "APPROVED",
    "ASSIGNED_REVIEWERS",
    "IN_PROGRESS",
    "SUBMITTED",
    "GRADED",
    "COMPLETED",
  ];
  if (NON_CANCELLABLE_STATUSES.includes(thesis.status)) {
    throw new AppError(
      "Không thể hủy tham gia nhóm khi đề tài đã được Giảng viên hướng dẫn duyệt chính thức.",
      400
    );
  }

  const sv1 = thesis.studentId;
  const sv2Name = student2.userId?.fullName || student2.studentCode;
  const sv2Code = student2.studentCode;
  const prevStatus = thesis.status;

  // Release SV2
  student2.thesisRegistered = false;
  await student2.save();

  // Update Thesis
  thesis.secondStudentId = null;
  thesis.student2Status = null;
  thesis.studentCount = 1;
  // Revert to WAITING_FOR_SUPERVISOR_REQUEST because group composition changed
  thesis.status = "WAITING_FOR_SUPERVISOR_REQUEST";
  thesis.submittedAt = null;
  thesis.expiresAt = null;
  await thesis.save();

  // If thesis was created from Topic, update registeredGroups
  if (thesis.topicId) {
    await ThesisTopic.updateOne(
      { _id: thesis.topicId, "registeredGroups.thesisId": thesis._id },
      {
        $set: {
          "registeredGroups.$.secondStudentId": null,
          "registeredGroups.$.secondStudentCode": null,
        },
      }
    );
  }

  // Notify SV1
  if (sv1.userId?._id) {
    await notificationService.createNotification({
      recipientId: sv1.userId._id,
      type: "THESIS",
      title: "Thành viên đã hủy tham gia nhóm",
      message: `Sinh viên ${sv2Name} (${sv2Code}) đã hủy tham gia nhóm đề tài "${thesis.thesisTitle}". Đề tài đã chuyển về trạng thái cá nhân (1 thành viên). Bạn có thể mời thành viên khác hoặc gửi yêu cầu đến GVHD.`,
      referenceId: thesis._id,
      referenceModel: "Thesis",
      link: "/student/thesis",
    });
  }

  // If request was pending supervisor approval, notify supervisor
  if (["PENDING_SUPERVISOR_APPROVAL", "PENDING_SUPERVISOR_ACCEPTANCE"].includes(prevStatus)) {
    const supervisorRecipientId = thesis.supervisorId?.userId?._id || thesis.supervisorId?.userId;
    if (supervisorRecipientId) {
      await notificationService.createNotification({
        recipientId: supervisorRecipientId,
        type: "THESIS",
        title: "Thay đổi thành viên nhóm đề tài",
        message: `Sinh viên ${sv2Name} (${sv2Code}) đã hủy tham gia nhóm đề tài "${thesis.thesisTitle}". Đề tài đã được rút lại để trưởng nhóm xử lý.`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/lecturer/theses",
      });
    }
  }

  return await Thesis.findById(thesis._id)
    .populate({ path: "studentId", populate: { path: "userId" } })
    .populate({ path: "secondStudentId", populate: { path: "userId" } })
    .populate({ path: "supervisorId", populate: { path: "userId" } });
};

// ====================
// Student 1: Cancel Group Registration / Thesis (before supervisor approval)
// ====================
const cancelGroupRegistrationByStudent1 = async (thesisId, userId) => {
  const student1 = await Student.findOne({ userId }).populate("userId");
  if (!student1) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const thesis = await Thesis.findById(thesisId)
    .populate({ path: "studentId", populate: { path: "userId" } })
    .populate({ path: "secondStudentId", populate: { path: "userId" } })
    .populate({ path: "supervisorId", populate: { path: "userId" } });

  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  const thesisStudent1Id = thesis.studentId?._id?.toString() || thesis.studentId?.toString();
  if (!thesisStudent1Id || thesisStudent1Id !== student1._id.toString()) {
    throw new AppError("Chỉ có trưởng nhóm (SV1) mới có quyền hủy đăng ký nhóm", 403);
  }

  await assertDocTermWritable(thesis, "hủy đăng ký nhóm khóa luận", { requireActive: true });
  assertThesisEditableByStudent(thesis, student1._id);

  const NON_CANCELLABLE_STATUSES = [
    "APPROVED",
    "ASSIGNED_REVIEWERS",
    "IN_PROGRESS",
    "SUBMITTED",
    "GRADED",
    "COMPLETED",
  ];
  if (NON_CANCELLABLE_STATUSES.includes(thesis.status)) {
    throw new AppError(
      "Không thể hủy nhóm khi đề tài đã được Giảng viên hướng dẫn duyệt chính thức.",
      400
    );
  }

  const sv1Name = student1.userId?.fullName || student1.studentCode;
  const sv1Code = student1.studentCode;
  const prevStudent2 = thesis.secondStudentId;
  const prevStatus = thesis.status;
  const thesisTitle = thesis.thesisTitle;

  // Release SV1
  student1.thesisRegistered = false;
  await student1.save();

  // Release SV2 if exists
  if (prevStudent2) {
    const s2Doc = await Student.findById(prevStudent2._id || prevStudent2).populate("userId");
    if (s2Doc) {
      s2Doc.thesisRegistered = false;
      await s2Doc.save();
    }

    const s2UserId = prevStudent2.userId?._id || prevStudent2.userId;
    if (s2UserId) {
      await notificationService.createNotification({
        recipientId: s2UserId,
        type: "THESIS",
        title: "Đề tài nhóm đã được hủy",
        message: `Trưởng nhóm ${sv1Name} (${sv1Code}) đã hủy đăng ký đề tài nhóm "${thesisTitle}". Bạn hiện có thể đăng ký đề tài mới hoặc tham gia nhóm khác.`,
        referenceId: null,
        referenceModel: "Thesis",
        link: "/student/thesis/register",
      });
    }
  }

  // If thesis was created from Topic, release the Topic FIFO slot
  if (thesis.topicId) {
    const updatedTopic = await ThesisTopic.updateOne(
      { _id: thesis.topicId, "registeredGroups.thesisId": thesis._id },
      {
        $inc: { currentGroups: -1 },
        $pull: { registeredGroups: { thesisId: thesis._id } },
      }
    );

    if (updatedTopic.matchedCount === 0) {
      await ThesisTopic.updateOne(
        { _id: thesis.topicId, "registeredGroups.studentId": student1._id },
        {
          $inc: { currentGroups: -1 },
          $pull: { registeredGroups: { studentId: student1._id } },
        }
      );
    }

    await ThesisTopic.updateOne(
      { _id: thesis.topicId, currentGroups: { $lt: 0 } },
      { $set: { currentGroups: 0 } }
    );
  }

  // If request was pending supervisor approval, notify supervisor
  if (["PENDING_SUPERVISOR_APPROVAL", "PENDING_SUPERVISOR_ACCEPTANCE"].includes(prevStatus)) {
    const supervisorRecipientId = thesis.supervisorId?.userId?._id || thesis.supervisorId?.userId;
    if (supervisorRecipientId) {
      await notificationService.createNotification({
        recipientId: supervisorRecipientId,
        type: "THESIS",
        title: "Yêu cầu đăng ký đề tài đã bị hủy bởi sinh viên",
        message: `Trưởng nhóm ${sv1Name} (${sv1Code}) đã hủy yêu cầu đăng ký đề tài "${thesisTitle}".`,
        referenceId: null,
        referenceModel: "Thesis",
        link: "/lecturer/theses",
      });
    }
  }

  // Delete the unapproved thesis document
  await Thesis.findByIdAndDelete(thesis._id);

  return { success: true, message: "Đã hủy đăng ký nhóm đề tài thành công" };
};

// ====================
// Student 1: Remove Student 2 from Group (before supervisor approval)
// ====================
const removeStudent2ByStudent1 = async (thesisId, userId) => {
  const student1 = await Student.findOne({ userId }).populate("userId");
  if (!student1) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const thesis = await Thesis.findById(thesisId)
    .populate({ path: "studentId", populate: { path: "userId" } })
    .populate({ path: "secondStudentId", populate: { path: "userId" } })
    .populate({ path: "supervisorId", populate: { path: "userId" } });

  if (!thesis) {
    throw new AppError("Không tìm thấy đề tài khóa luận", 404);
  }

  const thesisStudent1Id = thesis.studentId?._id?.toString() || thesis.studentId?.toString();
  if (!thesisStudent1Id || thesisStudent1Id !== student1._id.toString()) {
    throw new AppError("Chỉ có trưởng nhóm mới có quyền xóa thành viên", 403);
  }

  await assertDocTermWritable(thesis, "xóa thành viên khỏi nhóm khóa luận", { requireActive: true });
  assertThesisEditableByStudent(thesis, student1._id);

  const NON_CANCELLABLE_STATUSES = [
    "APPROVED",
    "ASSIGNED_REVIEWERS",
    "IN_PROGRESS",
    "SUBMITTED",
    "GRADED",
    "COMPLETED",
  ];
  if (NON_CANCELLABLE_STATUSES.includes(thesis.status)) {
    throw new AppError(
      "Không thể thay đổi thành viên khi đề tài đã được Giảng viên hướng dẫn duyệt chính thức.",
      400
    );
  }

  if (!thesis.secondStudentId) {
    throw new AppError("Đề tài hiện không có thành viên thứ hai", 400);
  }

  const prevStudent2 = thesis.secondStudentId;
  const prevStatus = thesis.status;
  const sv1Name = student1.userId?.fullName || student1.studentCode;
  const sv1Code = student1.studentCode;

  // Release SV2
  const s2Doc = await Student.findById(prevStudent2._id || prevStudent2).populate("userId");
  if (s2Doc) {
    s2Doc.thesisRegistered = false;
    await s2Doc.save();
  }

  // Update thesis
  thesis.secondStudentId = null;
  thesis.student2Status = null;
  thesis.studentCount = 1;
  thesis.status = "WAITING_FOR_SUPERVISOR_REQUEST";
  thesis.submittedAt = null;
  thesis.expiresAt = null;
  await thesis.save();

  // If thesis was created from Topic, update registeredGroups
  if (thesis.topicId) {
    await ThesisTopic.updateOne(
      { _id: thesis.topicId, "registeredGroups.thesisId": thesis._id },
      {
        $set: {
          "registeredGroups.$.secondStudentId": null,
          "registeredGroups.$.secondStudentCode": null,
        },
      }
    );
  }

  // Notify SV2
  const s2UserId = prevStudent2.userId?._id || prevStudent2.userId;
  if (s2UserId) {
    await notificationService.createNotification({
      recipientId: s2UserId,
      type: "THESIS",
      title: "Bạn đã được rút khỏi nhóm đề tài",
      message: `Trưởng nhóm ${sv1Name} (${sv1Code}) đã rút bạn khỏi nhóm đề tài "${thesis.thesisTitle}". Bạn hiện có thể đăng ký đề tài mới hoặc tham gia nhóm khác.`,
      referenceId: null,
      referenceModel: "Thesis",
      link: "/student/thesis/register",
    });
  }

  // If request was pending supervisor approval, notify supervisor
  if (["PENDING_SUPERVISOR_APPROVAL", "PENDING_SUPERVISOR_ACCEPTANCE"].includes(prevStatus)) {
    const supervisorRecipientId = thesis.supervisorId?.userId?._id || thesis.supervisorId?.userId;
    if (supervisorRecipientId) {
      await notificationService.createNotification({
        recipientId: supervisorRecipientId,
        type: "THESIS",
        title: "Thay đổi thành viên nhóm đề tài",
        message: `Trưởng nhóm ${sv1Name} (${sv1Code}) đã rút thành viên khỏi nhóm đề tài "${thesis.thesisTitle}". Đề tài đã được chuyển về trạng thái chờ xử lý lại.`,
        referenceId: thesis._id,
        referenceModel: "Thesis",
        link: "/lecturer/theses",
      });
    }
  }

  return await Thesis.findById(thesis._id)
    .populate({ path: "studentId", populate: { path: "userId" } })
    .populate({ path: "secondStudentId", populate: { path: "userId" } })
    .populate({ path: "supervisorId", populate: { path: "userId" } });
};

/**
 * Automatically cancel an expired thesis record in waiting phase (60-minute countdown timeout).
 * Releases FIFO slot (currentGroups -= 1), removes from registeredGroups in ThesisTopic,
 * and resets thesisRegistered = false for the students.
 */
const cancelExpiredThesis = async (thesisDoc) => {
  if (!thesisDoc) return null;
  const thesisId = thesisDoc._id || thesisDoc;
  const WAITING_STATUSES = [
    "WAITING_FOR_STUDENT2_CONFIRMATION",
    "WAITING_FOR_SUPERVISOR_REQUEST",
  ];

  // Chiếm quyền hủy nguyên tử (atomic) để tránh xử lý trùng khi nhiều request/interval chạy đồng thời (BUG-025)
  const thesis = await Thesis.findOneAndDelete({
    _id: thesisId,
    status: { $in: WAITING_STATUSES },
  });
  if (!thesis) {
    return null;
  }

  const s1Id = thesis.studentId?._id || thesis.studentId;
  const s2Id = thesis.secondStudentId?._id || thesis.secondStudentId;
  const topicId = thesis.topicId?._id || thesis.topicId;

  // 1. Reset thesisRegistered = false for Student 1
  if (s1Id) {
    await Student.findByIdAndUpdate(s1Id, { thesisRegistered: false });
  }

  // 2. Reset thesisRegistered = false for Student 2
  if (s2Id) {
    await Student.findByIdAndUpdate(s2Id, { thesisRegistered: false });
  }

  // 3. Release FIFO slot and remove from registeredGroups in ThesisTopic
  if (topicId) {
    const updated = await ThesisTopic.updateOne(
      { _id: topicId, "registeredGroups.thesisId": thesis._id },
      {
        $inc: { currentGroups: -1 },
        $pull: { registeredGroups: { thesisId: thesis._id } },
      }
    );

    // If not matched by thesisId, try matching by studentId
    if (updated.matchedCount === 0 && s1Id) {
      await ThesisTopic.updateOne(
        { _id: topicId, "registeredGroups.studentId": s1Id },
        {
          $inc: { currentGroups: -1 },
          $pull: { registeredGroups: { studentId: s1Id } },
        }
      );
    }

    // Safety check: ensure currentGroups never drops below 0
    await ThesisTopic.updateOne(
      { _id: topicId, currentGroups: { $lt: 0 } },
      { $set: { currentGroups: 0 } }
    );
  }

  // 4. Send notification to students about timeout cancellation
  try {
    const s1Doc = s1Id ? await Student.findById(s1Id).populate("userId") : null;
    const s2Doc = s2Id ? await Student.findById(s2Id).populate("userId") : null;

    if (s1Doc?.userId?._id) {
      await notificationService.createNotification({
        recipientId: s1Doc.userId._id,
        type: "THESIS",
        title: "Hết hạn đăng ký nhóm đề tài (60 phút)",
        message: `Đăng ký nhóm cho đề tài "${thesis.thesisTitle}" đã tự động bị hủy do quá thời hạn 60 phút mà chưa hoàn tất xác nhận và gửi yêu cầu đến GVHD. Bạn có thể đăng ký lại đề tài mới.`,
        referenceId: null,
        referenceModel: "Thesis",
        link: "/student/thesis/register",
      });
    }

    if (s2Doc?.userId?._id) {
      await notificationService.createNotification({
        recipientId: s2Doc.userId._id,
        type: "THESIS",
        title: "Hết hạn đăng ký nhóm đề tài (60 phút)",
        message: `Lời mời / đăng ký nhóm cho đề tài "${thesis.thesisTitle}" đã tự động bị hủy do quá thời hạn 60 phút. Bạn có thể đăng ký hoặc tham gia nhóm khác.`,
        referenceId: null,
        referenceModel: "Thesis",
        link: "/student/thesis/register",
      });
    }
  } catch (notifErr) {
    console.warn("Expired thesis notification error:", notifErr.message);
  }

  return { cancelled: true, thesisId: thesis._id };
};

const cleanupExpiredTheses = async () => {
  try {
    const expiredTheses = await Thesis.find(getExpiredThesisFilter());

    for (const t of expiredTheses) {
      await cancelExpiredThesis(t);
    }
  } catch (err) {
    console.error("Error in cleanupExpiredTheses:", err.message);
  }
};

/**
 * Explicit student-initiated cancel on expiration (e.g. countdown reaches 0 on client).
 * Either SV1 or SV2 can call this when the group registration has expired or is in waiting phase.
 */
const cancelExpiredThesisByStudent = async (thesisId, userId) => {
  const student = await Student.findOne({ userId });
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const thesis = await Thesis.findById(thesisId);
  if (!thesis) {
    return { cancelled: true, message: "Đề tài đã được hủy hoặc không tồn tại" };
  }

  const s1Id = thesis.studentId?._id?.toString() || thesis.studentId?.toString();
  const s2Id = thesis.secondStudentId?._id?.toString() || thesis.secondStudentId?.toString();
  const myId = student._id.toString();

  if (s1Id !== myId && s2Id !== myId) {
    throw new AppError("Bạn không thuộc nhóm đề tài này", 403);
  }

  if (!isThesisExpired(thesis)) {
    throw new AppError("Đề tài chưa hết hạn 60 phút, không thể hủy theo luồng hết hạn", 400);
  }

  await cancelExpiredThesis(thesis);
  return { cancelled: true, message: "Đã hủy đề tài nhóm do hết hạn 60 phút thành công" };
};

// Start background recurring cleanup (every 30 seconds)
const cleanupExpiredInterval = setInterval(cleanupExpiredTheses, 30000);
if (cleanupExpiredInterval && cleanupExpiredInterval.unref) {
  cleanupExpiredInterval.unref();
}

export default {
  createThesis,
  lookupStudentByCode,
  searchStudentsForGroup,
  getAvailableSupervisors,
  getMyThesis,
  getThesisByStudent,
  getThesisById,
  getAllThesesForTbm,
  approveThesis,
  rejectThesis,
  assignSupervisor,
  assignReviewers,
  autoAssignReviewersByField,
  unassignAllReviewers,
  supervisorAcceptThesis,
  supervisorRejectThesis,
  supervisorCancelThesis,
  validateThesisRegistrationWindow,
  getThesesForLecturerRole,
  gradeThesisByLecturer,
  markStudentFail,
  unmarkStudentFail,
  evaluateCriteriaBySupervisor,
  toggleThesisScoreLock,
  toggleAllThesisScoresLock,
  getThesesForEvaluation,
  completeThesisEvaluation,
  publishScores,
  saveThesisDraftScoreByTbm,
  publishThesisScoreByTbm,
  adjustPublishedThesisScoreByTbm,
  getThesisScoreHistory,
  // Invitation & Submission Flow
  respondStudent2Invitation,
  sendSupervisorRequest,
  inviteStudent2,
  cancelStudent2Invite,
  cancelGroupParticipationByStudent2,
  cancelGroupRegistrationByStudent1,
  removeStudent2ByStudent1,
  // Criteria & Grading Period Management
  getThesisEvaluationCriteria,
  createThesisEvaluationCriteria,
  updateThesisEvaluationCriteria,
  deleteThesisEvaluationCriteria,
  getThesisGradingPeriods,
  createThesisGradingPeriod,
  updateThesisGradingPeriod,
  deleteThesisGradingPeriod,
  processExpiredGradingPeriods,
  // KLTN Topic Management
  batchCreateTopicsByLecturer,
  getMyCreatedTopics,
  getTopicsForTbm,
  approveTopicByTbm,
  rejectTopicByTbm,
  updateTopic,
  deleteTopic,
  requestEditTopicByLecturer,
  requestDeleteTopicByLecturer,
  approveEditTopicByTbm,
  rejectEditTopicByTbm,
  approveDeleteTopicByTbm,
  rejectDeleteTopicByTbm,
  getApprovedTopicsForStudent,
  registerTopicByStudent,
  checkTopicHasRegisteredStudents,
  cancelExpiredThesis,
  cancelExpiredThesisByStudent,
  cleanupExpiredTheses,
};

