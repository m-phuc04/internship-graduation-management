import Student from "../models/Student.js";
import Lecturer from "../models/Lecturer.js";
import Company from "../models/Company.js";
import Internship from "../models/Internship.js";
import InternshipReport from "../models/InternshipReport.js";
import Evaluation from "../models/Evaluation.js";
import Thesis from "../models/Thesis.js";
import ThesisProgress from "../models/ThesisProgress.js";
import Notification from "../models/Notification.js";
import AppError from "../utils/AppError.js";
import { resolveStudentActiveTerm, termFilter } from "../utils/termGuard.js";
import {
  checkInternshipEligibility,
  checkThesisEligibility,
} from "./eligibilityService.js";
import {
  sanitizeThesisForStudent,
  sanitizeEligibilityForStudent,
} from "../utils/scoreSanitizer.js";

// ====================
// 1. Dashboard Sinh viên (bắt buộc theo học kỳ ACTIVE)
// ====================
const getStudentDashboard = async (userId, academicTermId = null) => {
  const scope = await resolveStudentActiveTerm(academicTermId, { required: false });
  const student = await Student.findOne({ userId }).populate("userId");
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const [internshipEligibility, thesisEligibility] = await Promise.all([
    checkInternshipEligibility(student._id, scope.termId),
    checkThesisEligibility(student._id, scope.termId),
  ]);

  const activeTermFilter = termFilter(scope);

  // Hồ sơ thực tập trong học kỳ ACTIVE (không fallback sang học kỳ cũ)
  let internship = scope.empty
    ? null
    : await Internship.findOne({
        $or: [{ studentId: student._id }, { secondStudentId: student._id }],
        ...activeTermFilter,
      })
        .sort({ createdAt: -1 })
        .populate("companyId")
        .populate({
          path: "lecturerId",
          populate: { path: "userId", select: "fullName email phone" },
        })
        .populate("academicTermId")
        .lean();

  if (internship) {
    const evalDoc = await Evaluation.findOne({
      evaluationType: "INTERNSHIP",
      targetId: internship._id,
    }).lean();

    if (evalDoc) {
      const isPublished = Boolean(
        internship.isScorePublished ||
        internship.scorePublishStatus === "PUBLISHED" ||
        evalDoc.isScorePublished ||
        evalDoc.scorePublishStatus === "PUBLISHED"
      );

      if (isPublished) {
        internship.evaluation = evalDoc;
        internship.score = evalDoc.score;
        internship.finalScore = evalDoc.score;
        internship.isScorePublished = true;
        internship.scorePublishStatus = "PUBLISHED";
      } else {
        internship.hasGraded = evalDoc.score !== null && evalDoc.score !== undefined && !isNaN(evalDoc.score);
        internship.isScorePublished = false;
        internship.evaluation = null;
        internship.score = null;
        internship.finalScore = null;
      }
    }
  }

  // Báo cáo thực tập gần nhất
  let latestReport = null;
  if (internship) {
    latestReport = await InternshipReport.findOne({
      internshipId: internship._id,
    }).sort({ createdAt: -1 });
  }

  // Khóa luận tốt nghiệp trong học kỳ ACTIVE (không fallback sang học kỳ cũ)
  const thesis = scope.empty
    ? null
    : await Thesis.findOne({
        $or: [{ studentId: student._id }, { secondStudentId: student._id }],
        ...activeTermFilter,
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
        .populate({
          path: "reviewer1Id",
          populate: { path: "userId", select: "fullName email phone" },
        })
        .populate({
          path: "reviewer2Id",
          populate: { path: "userId", select: "fullName email phone" },
        })
        .populate("academicTermId");

  // Báo cáo tiến độ khóa luận gần nhất
  let latestProgress = null;
  if (thesis) {
    latestProgress = await ThesisProgress.findOne({
      thesisId: thesis._id,
    }).sort({ createdAt: -1 });
  }

  // Thông báo gần đây
  const notifications = await Notification.find({ recipientId: userId })
    .sort({ createdAt: -1 })
    .limit(5)
    .lean();

  const unreadNotificationsCount = await Notification.countDocuments({
    recipientId: userId,
    isRead: false,
  });

  // Xác định các công việc đang chờ xử lý dựa trên eligibility thực tế (không gợi ý ĐK nếu đã đạt hoặc đang chờ kết quả)
  const pendingActions = [];
  if (!scope.empty && !internship && internshipEligibility.canRegister) {
    pendingActions.push({
      type: "INTERNSHIP_REGISTER",
      title:
        internshipEligibility.status === "FAILED"
          ? "Đăng ký lại Thực tập Doanh nghiệp"
          : "Chưa đăng ký Thực tập Doanh nghiệp",
      description:
        internshipEligibility.status === "FAILED"
          ? "Bạn chưa đạt Thực tập doanh nghiệp ở học kỳ trước. Bạn có thể đăng ký lại ở học kỳ hiện tại nếu cổng đăng ký đang mở."
          : "Hãy đăng ký thông tin doanh nghiệp thực tập để bắt đầu quá trình thực tập.",
      actionLabel:
        internshipEligibility.status === "FAILED" ? "Đăng ký lại" : "Đăng ký ngay",
      actionUrl: "/student/internship/register",
      link: "/student/internship/register",
      priority: "NORMAL",
    });
  }

  if (!scope.empty && !thesis && thesisEligibility.canRegister) {
    pendingActions.push({
      type: "THESIS_REGISTER",
      title:
        thesisEligibility.status === "FAILED"
          ? "Đăng ký lại Đề tài Khóa luận"
          : "Chưa đăng ký Đề tài Khóa luận",
      description:
        thesisEligibility.status === "FAILED"
          ? "Bạn chưa đạt Khóa luận tốt nghiệp ở học kỳ trước. Bạn có thể đăng ký lại ở học kỳ hiện tại nếu cổng đăng ký đang mở."
          : "Hãy đăng ký đề tài KLTN (cá nhân hoặc nhóm 2 SV) và chọn GVHD.",
      actionLabel:
        thesisEligibility.status === "FAILED" ? "Đăng ký lại" : "Đăng ký ngay",
      actionUrl: "/student/thesis/register",
      link: "/student/thesis/register",
      priority: "NORMAL",
    });
  } else if (!scope.empty && thesis && thesis.status === "REJECTED" && thesisEligibility.canRegister) {
    pendingActions.push({
      type: "RE_REGISTER_THESIS",
      title: "Đề tài Khóa luận bị từ chối",
      description: "Đề tài khóa luận của bạn đã bị từ chối. Vui lòng xem lý do và đăng ký lại đề tài mới.",
      thesisId: thesis._id,
      thesisTitle: thesis.thesisTitle,
      status: "REJECTED",
      rejectionReason: thesis.rejectionReason?.trim() || null,
      actionLabel: "Đăng ký lại",
      actionUrl: "/student/thesis/register",
      link: "/student/thesis/register",
      priority: "HIGH",
    });
  }

  if (latestReport && latestReport.status === "REJECTED") {
    pendingActions.push({
      type: "REPORT_REVISE",
      title: "Báo cáo thực tập cần chỉnh sửa",
      description: `Báo cáo ${latestReport.reportType === "WEEKLY" ? `Tuần ${latestReport.weekNumber}` : `Tháng ${latestReport.monthNumber}`} bị GVHD từ chối. Hãy cập nhật lại.`,
      feedback: latestReport.feedback || null,
      actionLabel: "Nộp lại báo cáo",
      actionUrl: "/student/reports",
      link: "/student/reports",
      priority: "HIGH",
    });
  }

  if (latestProgress && latestProgress.status === "REJECTED") {
    pendingActions.push({
      type: "PROGRESS_REVISE",
      title: "Tiến độ KLTN cần chỉnh sửa",
      description: `Báo cáo tiến độ ${latestProgress.progressType === "WEEKLY" ? `Tuần ${latestProgress.weekNumber}` : `Tháng ${latestProgress.monthNumber}`} bị GVHD yêu cầu sửa lại.`,
      feedback: latestProgress.feedback || null,
      actionLabel: "Cập nhật tiến độ",
      actionUrl: "/student/thesis/progress",
      link: "/student/thesis/progress",
      priority: "HIGH",
    });
  }

  return {
    student,
    activeTerm: scope.term || null,
    internship,
    thesis: sanitizeThesisForStudent(thesis),
    internshipEligibility: sanitizeEligibilityForStudent(internshipEligibility),
    thesisEligibility: sanitizeEligibilityForStudent(thesisEligibility),
    latestReport,
    latestProgress,
    notifications,
    unreadNotificationsCount,
    pendingActions,
  };
};

// ====================
// 2. Dashboard Trưởng bộ môn (theo học kỳ)
// ====================
const getTbmDashboard = async (academicTermId = null) => {
  const termFilter = academicTermId && academicTermId !== "ALL" ? { academicTermId } : {};

  const [
    totalStudents,
    totalLecturers,
    totalCompanies,
    pendingInternships,
    approvedInternships,
    interningCount,
    completedInternships,
    pendingTheses,
    approvedTheses,
    inProgressTheses,
    gradedTheses,
    completedTheses,
    recentInternships,
    recentTheses,
  ] = await Promise.all([
    Student.countDocuments(),
    Lecturer.countDocuments(),
    Company.countDocuments(),
    Internship.countDocuments({ status: "PENDING", ...termFilter }),
    Internship.countDocuments({ status: "APPROVED", ...termFilter }),
    Internship.countDocuments({ status: "INTERNING", ...termFilter }),
    Internship.countDocuments({ status: "COMPLETED", ...termFilter }),
    Thesis.countDocuments({ status: "PENDING_TBM_APPROVAL", ...termFilter }),
    Thesis.countDocuments({ status: "APPROVED", ...termFilter }),
    Thesis.countDocuments({
      status: { $in: ["ASSIGNED_REVIEWERS", "IN_PROGRESS", "SUBMITTED"] },
      ...termFilter,
    }),
    Thesis.countDocuments({ status: "GRADED", ...termFilter }),
    Thesis.countDocuments({ status: "COMPLETED", ...termFilter }),
    Internship.find(termFilter)
      .sort({ createdAt: -1 })
      .limit(5)
      .populate({
        path: "studentId",
        populate: { path: "userId", select: "fullName email" },
      })
      .populate("companyId", "companyName")
      .populate("academicTermId")
      .lean(),
    Thesis.find(termFilter)
      .sort({ createdAt: -1 })
      .limit(5)
      .populate({
        path: "studentId",
        populate: { path: "userId", select: "fullName email" },
      })
      .populate({
        path: "supervisorId",
        populate: { path: "userId", select: "fullName email" },
      })
      .populate("academicTermId")
      .lean(),
  ]);

  return {
    stats: {
      totalStudents,
      totalLecturers,
      totalCompanies,
      pendingInternships,
      approvedInternships,
      interningCount,
      completedInternships,
      pendingTheses,
      approvedTheses,
      inProgressTheses,
      gradedTheses,
      completedTheses,
    },
    recentInternships,
    recentTheses,
  };
};

// ====================
// 3. Dashboard Giảng viên (theo học kỳ)
// ====================
const getLecturerDashboard = async (userId, academicTermId = null) => {
  const lecturer = await Lecturer.findOne({ userId }).populate("userId");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const termFilter = academicTermId && academicTermId !== "ALL" ? { academicTermId } : {};

  const [
    supervisedInternships,
    supervisedTheses,
    reviewer1Theses,
    reviewer2Theses,
  ] = await Promise.all([
    Internship.find({ lecturerId: lecturer._id, ...termFilter })
      .populate({
        path: "studentId",
        populate: { path: "userId", select: "fullName email phone" },
      })
      .populate("companyId", "companyName")
      .populate("academicTermId")
      .lean(),
    Thesis.find({ supervisorId: lecturer._id, ...termFilter })
      .populate({
        path: "studentId",
        populate: { path: "userId", select: "fullName email phone" },
      })
      .populate({
        path: "secondStudentId",
        populate: { path: "userId", select: "fullName email phone" },
      })
      .populate("academicTermId")
      .lean(),
    Thesis.find({
      $or: [
        { reviewer1Id: lecturer._id },
        { "reviewers.lecturerId": lecturer._id, "reviewers.isPrivateReviewer": true },
      ],
      ...termFilter,
    })
      .populate({
        path: "studentId",
        populate: { path: "userId", select: "fullName email" },
      })
      .populate("academicTermId")
      .lean(),
    Thesis.find({
      $or: [
        { reviewer2Id: lecturer._id },
        { "reviewers.lecturerId": lecturer._id, "reviewers.isCouncilReviewer": true },
      ],
      ...termFilter,
    })
      .populate({
        path: "studentId",
        populate: { path: "userId", select: "fullName email" },
      })
      .populate("academicTermId")
      .lean(),
  ]);

  // Tìm các báo cáo thực tập đang chờ đánh giá
  const internshipIds = supervisedInternships.map((i) => i._id);
  const pendingInternshipReports = await InternshipReport.find({
    internshipId: { $in: internshipIds },
    status: { $in: ["SUBMITTED", "REVIEWING"] },
  })
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email" },
    })
    .sort({ createdAt: -1 })
    .lean();

  // Tìm các báo cáo tiến độ khóa luận đang chờ duyệt
  const thesisIds = supervisedTheses.map((t) => t._id);
  const pendingThesisProgress = await ThesisProgress.find({
    thesisId: { $in: thesisIds },
    status: { $in: ["SUBMITTED", "REVIEWING"] },
  })
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email" },
    })
    .populate("thesisId", "thesisTitle")
    .sort({ createdAt: -1 })
    .lean();

  return {
    lecturer,
    stats: {
      internshipStudentsCount: supervisedInternships.length,
      thesisStudentsCount: supervisedTheses.length,
      reviewer1Count: reviewer1Theses.length,
      reviewer2Count: reviewer2Theses.length,
      pendingInternshipReportsCount: pendingInternshipReports.length,
      pendingThesisProgressCount: pendingThesisProgress.length,
    },
    supervisedInternships: supervisedInternships.slice(0, 5),
    supervisedTheses: supervisedTheses.slice(0, 5),
    pendingInternshipReports: pendingInternshipReports.slice(0, 5),
    pendingThesisProgress: pendingThesisProgress.slice(0, 5),
  };
};

export default {
  getStudentDashboard,
  getTbmDashboard,
  getLecturerDashboard,
};
