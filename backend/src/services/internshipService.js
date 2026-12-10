import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import Internship from "../models/Internship.js";
import Student from "../models/Student.js";
import Lecturer from "../models/Lecturer.js";
import Company from "../models/Company.js";
import User from "../models/User.js";
import Evaluation from "../models/Evaluation.js";
import AcademicTerm from "../models/AcademicTerm.js";
import InternshipReport from "../models/InternshipReport.js";
import InternshipDocument from "../models/InternshipDocument.js";
import { logActivity } from "./logService.js";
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
} from "../utils/termGuard.js";
import { checkInternshipEligibility } from "./eligibilityService.js";
import { normalizeEndBoundaryVN } from "../utils/vnDateUtils.js";
import {
  isInternshipScorePublished,
  sanitizeInternshipEvaluationForStudent,
  sanitizeEligibilityForStudent,
} from "../utils/scoreSanitizer.js";
import {
  calculateInternshipWeeks,
  checkInternshipDiaryCompletion,
  resolveLecturerReportCycle,
} from "../utils/internshipDateUtils.js";
import { decodeOriginalFilename } from "../utils/internshipFilenameUtils.js";
import {
  assertInternshipEditableByStudent,
  isInternshipReadOnlyForStudent,
} from "../utils/activityLockGuard.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Hàm bổ trợ xóa tệp vật lý an toàn
const unlinkFileSafe = (fileUrl) => {
  if (!fileUrl) return;
  try {
    const diskPath = path.join(
      __dirname,
      "../../public",
      fileUrl.startsWith("/") ? fileUrl : `/${fileUrl}`,
    );
    if (fs.existsSync(diskPath)) {
      fs.unlinkSync(diskPath);
    }
  } catch (err) {
    console.warn("Could not remove file from disk:", err.message);
  }
};

// ====================
// Hồ sơ thực tập đang hoạt động Statuses
// ====================
const ACTIVE_STATUSES = ["PENDING", "PENDING_SUPERVISOR_ACCEPTANCE", "APPROVED", "INTERNING"];
const REPORT_UPLOAD_ALLOWED_STATUSES = ["APPROVED", "INTERNING", "PENDING_SUPERVISOR_ACCEPTANCE"];

export const assertInternshipApprovedForReportFile = (internship) => {
  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập của bạn", 404);
  }
  if (internship.status === "PENDING") {
    throw new AppError(
      "Hồ sơ thực tập của bạn chưa được duyệt. Bạn chỉ có thể nộp báo cáo sau khi hồ sơ được chấp thuận.",
      403,
      "INTERNSHIP_NOT_APPROVED",
    );
  }
  if (internship.status === "REJECTED" || internship.rejectedAt) {
    throw new AppError(
      "Hồ sơ thực tập đã bị từ chối. Không thể thực hiện thao tác với báo cáo thực tập.",
      403,
      "INTERNSHIP_REJECTED",
    );
  }
  if (internship.status === "CANCELLED") {
    throw new AppError(
      "Hồ sơ thực tập đã bị hủy. Không thể thực hiện thao tác với báo cáo thực tập.",
      403,
      "INTERNSHIP_CANCELLED",
    );
  }
  if (internship.status === "COMPLETED") {
    throw new AppError(
      "Hồ sơ thực tập đã hoàn thành và chốt kết quả. Không thể nộp hoặc thay đổi báo cáo thực tập.",
      403,
      "ACTIVITY_LOCKED",
    );
  }
  if (!REPORT_UPLOAD_ALLOWED_STATUSES.includes(internship.status)) {
    throw new AppError(
      "Hồ sơ thực tập của bạn chưa được duyệt. Bạn chỉ có thể nộp báo cáo sau khi hồ sơ được chấp thuận.",
      403,
      "INTERNSHIP_NOT_APPROVED",
    );
  }
};

// ====================
// Hàm bổ trợ: Đảm bảo học kỳ chưa kết thúc (CLOSED) cho các thao tác ghi dữ liệu thực tập
// ====================
const ensureInternshipTermNotClosed = async (internship, actionName = "thao tác này") => {
  if (!internship) return;
  await assertDocTermWritable(internship, actionName);
};

// ====================
// Sinh viên đăng ký thực tập doanh nghiệp
// ====================
const createInternship = async ({
  userId,
  studentId,
  companyId,
  newCompany,
  position,
  startDate,
  endDate,
  registrationNote,
  mentorName,
  mentorPosition,
  mentorEmail,
  mentorPhone,
  lecturerId,
  academicTermId,
}) => {
  // 1. Xác định thông tin sinh viên
  let student;
  if (userId) {
    student = await Student.findOne({ userId }).populate({
      path: "userId",
      select: "fullName email phone",
    });
  } else if (studentId) {
    student = await Student.findById(studentId).populate({
      path: "userId",
      select: "fullName email phone",
    });
  }

  if (!student) {
    throw new AppError("Không tìm thấy thông tin hồ sơ sinh viên", 404);
  }

  // 2. Validate Position, Dates & Duration (Ràng buộc thời gian thực tập chỉ được phép 10 tuần hoặc 12 tuần)
  if (!position || !position.trim()) {
    throw new AppError("Vị trí thực tập là bắt buộc", 400);
  }

  if (!startDate || !endDate) {
    throw new AppError("Ngày bắt đầu và ngày kết thúc thực tập là bắt buộc", 400);
  }

  const start = new Date(startDate);
  const end = new Date(endDate);

  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    throw new AppError("Thời gian thực tập không hợp lệ", 400);
  }

  if (start >= end) {
    throw new AppError("Ngày bắt đầu phải trước ngày kết thúc thực tập", 400);
  }

  const calculatedWeeks = calculateInternshipWeeks(start, end);
  if (calculatedWeeks !== 10 && calculatedWeeks !== 12) {
    throw new AppError(
      `Thời gian thực tập chỉ được phép là 10 tuần hoặc 12 tuần (Thời lượng hiện tại: ${calculatedWeeks ? `${calculatedWeeks} tuần` : "không hợp lệ"}). Vui lòng điều chỉnh lại ngày bắt đầu và kết thúc.`,
      400,
    );
  }

  // 3. Bắt buộc xác định học kỳ ACTIVE cho sinh viên (từ chối nếu gửi học kỳ không ACTIVE)
  const termScope = await resolveStudentActiveTerm(academicTermId, { required: true });
  const activeTerm = termScope.term;

  await assertTermIsWritable(activeTerm._id, {
    requireActive: true,
    actionName: "đăng ký thực tập",
  });

  // Kiểm tra thời gian mở cổng đăng ký (nếu có cấu hình)
  const now = new Date();
  if (activeTerm.internship?.registrationStart) {
    const regStart = new Date(activeTerm.internship.registrationStart);
    if (now < regStart) {
      throw new AppError(
        "Chưa đến thời gian mở cổng đăng ký Thực tập Doanh nghiệp cho học kỳ này.",
        400,
        "TERM_NOT_OPEN",
      );
    }
  }
  if (activeTerm.internship?.registrationEnd) {
    const regEnd = normalizeEndBoundaryVN(activeTerm.internship.registrationEnd);
    if (regEnd && now > regEnd) {
      throw new AppError(
        "Đã hết thời gian đăng ký Thực tập Doanh nghiệp cho học kỳ này.",
        400,
        "TERM_NOT_OPEN",
      );
    }
  }

  // 4. Kiểm tra điều kiện đăng ký TTDN xuyên suốt lịch sử học kỳ (nguồn chân lý Backend)
  const eligibility = await checkInternshipEligibility(student._id, activeTerm._id);
  if (!eligibility.canRegister) {
    throw new AppError(
      eligibility.reason || "Sinh viên không đủ điều kiện đăng ký Thực tập Doanh nghiệp.",
      409,
      eligibility.code || "INTERNSHIP_NOT_ELIGIBLE",
    );
  }

  // 5. Handle Company (Sinh viên nhập thông tin doanh nghiệp mới)
  let targetCompanyId = null;

  if (newCompany && newCompany.name && newCompany.address) {
    let companyDoc = null;
    if (newCompany.code && newCompany.code.trim()) {
      companyDoc = await Company.findOne({
        code: newCompany.code.trim().toUpperCase(),
      });
    }
    if (!companyDoc && newCompany.name && newCompany.name.trim()) {
      companyDoc = await Company.findOne({
        name: { $regex: new RegExp("^" + escapeRegex(newCompany.name.trim()) + "$", "i") },
      });
    }

    if (companyDoc) {
      companyDoc.name = newCompany.name.trim();
      companyDoc.address = newCompany.address.trim();
      if (newCompany.code) companyDoc.code = newCompany.code.trim().toUpperCase();
      if (newCompany.email) companyDoc.email = newCompany.email.trim().toLowerCase();
      if (newCompany.phone) companyDoc.phone = newCompany.phone.trim();
      if (newCompany.website) companyDoc.website = newCompany.website.trim();
      if (newCompany.contactPerson || mentorName) {
        companyDoc.contactPerson = newCompany.contactPerson?.trim() || mentorName || null;
      }
      if (newCompany.contactEmail || mentorEmail) {
        companyDoc.contactEmail = newCompany.contactEmail?.trim().toLowerCase() || mentorEmail || null;
      }
      companyDoc.status = "ACTIVE";
      await companyDoc.save();
      targetCompanyId = companyDoc._id;
    } else {
      const createdCompany = await Company.create({
        name: newCompany.name.trim(),
        code: newCompany.code ? newCompany.code.trim().toUpperCase() : undefined,
        address: newCompany.address.trim(),
        email: newCompany.email ? newCompany.email.trim().toLowerCase() : null,
        phone: newCompany.phone ? newCompany.phone.trim() : null,
        website: newCompany.website ? newCompany.website.trim() : null,
        contactPerson: newCompany.contactPerson ? newCompany.contactPerson.trim() : (mentorName || null),
        contactEmail: newCompany.contactEmail ? newCompany.contactEmail.trim().toLowerCase() : (mentorEmail || null),
        description: newCompany.description ? newCompany.description.trim() : null,
        status: "ACTIVE",
      });
      targetCompanyId = createdCompany._id;
    }
  } else if (companyId) {
    // Tương thích ngược cho các bài kiểm thử hoặc dữ liệu hiện có truyền trực tiếp companyId
    const existingCompany = await Company.findById(companyId);
    if (!existingCompany) {
      throw new AppError("Không tìm thấy thông tin doanh nghiệp được chỉ định", 404);
    }
    targetCompanyId = existingCompany._id;
  } else {
    throw new AppError("Vui lòng nhập đầy đủ thông tin doanh nghiệp (Tên và địa chỉ doanh nghiệp là bắt buộc)", 400);
  }

  // 6. Kiểm tra thông tin giảng viên hướng dẫn (nếu có cung cấp)
  if (lecturerId) {
    const lecturer = await Lecturer.findById(lecturerId);
    if (!lecturer) {
      throw new AppError("Không tìm thấy giảng viên được chỉ định", 404);
    }
  }

  // 7. Tạo hồ sơ thực tập (Trạng thái = PENDING, gắn với học kỳ hiện tại)
  const internship = await Internship.create({
    academicTermId: activeTerm._id,
    studentId: student._id,
    companyId: targetCompanyId,
    lecturerId: lecturerId || null,
    position: position.trim(),
    startDate: start,
    endDate: end,
    durationInWeeks: calculatedWeeks,
    reportCycle: activeTerm.internship?.reportCycle || 1,
    mentorName: mentorName ? mentorName.trim() : null,
    mentorPosition: mentorPosition ? mentorPosition.trim() : null,
    mentorEmail: mentorEmail ? mentorEmail.trim().toLowerCase() : null,
    mentorPhone: mentorPhone ? mentorPhone.trim() : null,
    registrationNote: registrationNote ? registrationNote.trim() : null,
    status: "PENDING",
  });

  // 8. Cập nhật cờ trạng thái sinh viên
  student.internshipRegistered = true;
  await student.save();

  // Gửi thông báo cho Trưởng bộ môn (TBM)
  const comp = await Company.findById(targetCompanyId);
  await notificationService.createNotificationForRole("TBM", {
    type: "INTERNSHIP",
    title: "Hồ sơ thực tập mới cần duyệt",
    message: `Sinh viên ${student.userId?.fullName || student.studentCode} (${student.studentCode}) đã đăng ký thực tập tại: "${comp?.name || "Doanh nghiệp"}".`,
    referenceId: internship._id,
    referenceModel: "Internship",
    link: "/tbm/internships",
  });

  // 9. Trả về hồ sơ thực tập kèm dữ liệu liên kết
  return await Internship.findById(internship._id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId")
    .populate({
      path: "lecturerId",
      populate: { path: "userId", select: "fullName email" },
    })
    .populate("academicTermId");
};

// ====================
// TBM: Lấy danh sách toàn bộ hồ sơ thực tập (Tìm kiếm, Lọc, Phân trang, Học kỳ)
// ====================
const getAllInternships = async ({
  page = 1,
  limit = 10,
  search = "",
  status = "",
  academicTermId = "",
}) => {
  const scope = await resolveTargetTerm(academicTermId, { allowAll: true });
  const query = { ...termFilter(scope) };

  // Bộ lọc theo trạng thái
  if (status && status !== "ALL") {
    query.status = status;
  }

  // Bộ lọc tìm kiếm theo sinh viên, doanh nghiệp, vị trí
  if (search && search.trim()) {
    const searchRegex = { $regex: escapeRegex(search.trim()), $options: "i" };

    const matchingUsers = await User.find({ fullName: searchRegex }).select("_id");
    const matchingStudents = await Student.find({
      $or: [
        { studentCode: searchRegex },
        { userId: { $in: matchingUsers.map((u) => u._id) } },
      ],
    }).select("_id");

    const matchingCompanies = await Company.find({ name: searchRegex }).select("_id");

    const searchCondition = [
      { studentId: { $in: matchingStudents.map((s) => s._id) } },
      { companyId: { $in: matchingCompanies.map((c) => c._id) } },
      { position: searchRegex },
    ];

    if (query.$or) {
      query.$and = [{ $or: query.$or }, { $or: searchCondition }];
      delete query.$or;
    } else {
      query.$or = searchCondition;
    }
  }

  const skip = (Number(page) - 1) * Number(limit);
  const total = await Internship.countDocuments(query);

  const internships = await Internship.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(Number(limit))
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId")
    .populate({
      path: "lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "approvedBy",
      select: "fullName email",
    })
    .populate("academicTermId")
    .lean();

  const internshipIds = internships.map((i) => i._id);
  const evaluations = await Evaluation.find({
    evaluationType: "INTERNSHIP",
    targetId: { $in: internshipIds },
  }).lean();

  const evalMap = new Map();
  evaluations.forEach((ev) => {
    evalMap.set(ev.targetId.toString(), ev);
  });

  const enrichedInternships = internships.map((intern) => {
    const ev = evalMap.get(intern._id.toString()) || null;
    return {
      ...intern,
      evaluation: ev,
    };
  });

  return {
    data: enrichedInternships,
    pagination: {
      total,
      page: Number(page),
      limit: Number(limit),
      totalPages: Math.ceil(total / Number(limit)) || 1,
    },
  };
};

// ====================
// TBM: Lấy danh sách giảng viên khả dụng để phân công giám sát
// ====================
const getAvailableLecturers = async (academicTermId = null) => {
  const lecturers = await Lecturer.find({ isAvailable: true })
    .populate({
      path: "userId",
      select: "fullName email phone",
    })
    .sort({ academicTitle: 1 })
    .lean();

  return lecturers.map((lec) => ({
    _id: lec._id,
    lecturerCode: lec.lecturerCode,
    fullName: lec.userId?.fullName || "Chưa cập nhật",
    email: lec.userId?.email || "—",
    phone: lec.userId?.phone || "—",
    academicTitle: lec.academicTitle || "",
    isAvailable: lec.isAvailable,
    canAssign: true,
  }));
};

// ====================
// TBM: Phân công giảng viên giám sát cho hồ sơ thực tập
// ====================
const assignLecturer = async (internshipId, lecturerId, tbmUserId = null) => {
  const internship = await Internship.findById(internshipId);
  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  await ensureInternshipTermNotClosed(internship, "phân công giảng viên");

  if (["COMPLETED", "REJECTED", "CANCELLED"].includes(internship.status)) {
    throw new AppError(
      `Hồ sơ thực tập đang ở trạng thái ${internship.status} và bị khóa, không thể phân công lại giảng viên`,
      400,
    );
  }

  const lecturer = await Lecturer.findById(lecturerId).populate({
    path: "userId",
    select: "fullName email",
  });

  if (!lecturer) {
    throw new AppError("Không tìm thấy giảng viên được chỉ định", 404);
  }

  if (!lecturer.isAvailable) {
    throw new AppError("Giảng viên hiện đang ở trạng thái tạm ngưng nhận sinh viên", 400);
  }

  internship.lecturerId = lecturerId;
  internship.status = "PENDING_SUPERVISOR_ACCEPTANCE";
  internship.assignedAt = new Date();
  internship.assignedBy = tbmUserId || null;
  if (!internship.approvedAt) {
    internship.approvedAt = new Date();
    internship.approvedBy = tbmUserId || null;
  }
  if (internship.academicTermId) {
    const termDoc = await AcademicTerm.findById(internship.academicTermId).lean();
    internship.reportCycle = resolveLecturerReportCycle(termDoc, lecturerId, internship.reportCycle);
  }
  await internship.save();

  // Gửi thông báo đến giảng viên được phân công
  const comp = await Company.findById(internship.companyId);
  if (lecturer.userId?._id) {
    await notificationService.createNotification({
      recipientId: lecturer.userId._id,
      type: "INTERNSHIP",
      title: "Sinh viên thực tập mới được phân công",
      message: `Bạn được phân công giám sát sinh viên thực tập tại: "${comp?.name || "Doanh nghiệp"}"`,
      referenceId: internship._id,
      referenceModel: "Internship",
      link: "/lecturer/internships",
    });
  }

  // Gửi thông báo đến sinh viên
  const studentIds = [internship.studentId, internship.secondStudentId].filter(Boolean);
  const students = await Student.find({ _id: { $in: studentIds } }).populate("userId");
  const lecturerName = lecturer.userId?.fullName || "Giảng viên";
  const companyName = comp?.name || "Doanh nghiệp";

  for (const stu of students) {
    if (stu?.userId?._id) {
      await notificationService.createNotification({
        recipientId: stu.userId._id,
        type: "INTERNSHIP",
        title: "Phân công Giảng viên Giám sát thực tập",
        message: `Hồ sơ thực tập của bạn tại "${companyName}" đã được Trưởng Bộ Môn phân công Giảng viên Giám sát: ${lecturerName}.`,
        referenceId: internship._id,
        referenceModel: "Internship",
        link: "/student/internship",
      });
    }
  }

  return await Internship.findById(internship._id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId")
    .populate({
      path: "lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "approvedBy",
      select: "fullName email",
    });
};

// ====================
// TBM: Phê duyệt hồ sơ thực tập
// ====================
const approveInternship = async (internshipId, approvedBy, lecturerId) => {
  const internship = await Internship.findById(internshipId);

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  await ensureInternshipTermNotClosed(internship, "phê duyệt hồ sơ");

  if (internship.status !== "PENDING") {
    throw new AppError(`Không thể duyệt hồ sơ đang ở trạng thái ${internship.status}`, 409);
  }

  // Nếu có chọn giảng viên khi phê duyệt, xác thực và phân công
  let lecturer = null;
  if (lecturerId) {
    lecturer = await Lecturer.findById(lecturerId).populate({
      path: "userId",
      select: "fullName email",
    });
    if (!lecturer) {
      throw new AppError("Không tìm thấy giảng viên được chọn", 404);
    }
    if (!lecturer.isAvailable) {
      throw new AppError("Giảng viên hiện đang tạm ngưng nhận sinh viên", 400);
    }

    internship.lecturerId = lecturerId;
    internship.status = "INTERNING";
    internship.assignedAt = new Date();
    internship.acceptedAt = new Date();
    internship.assignedBy = approvedBy || null;
    if (internship.academicTermId) {
      const termDoc = await AcademicTerm.findById(internship.academicTermId).lean();
      internship.reportCycle = resolveLecturerReportCycle(termDoc, lecturerId, internship.reportCycle);
    }

    if (lecturer.userId?._id) {
      const comp = await Company.findById(internship.companyId);
      await notificationService.createNotification({
        recipientId: lecturer.userId._id,
        type: "INTERNSHIP",
        title: "Phân công giám sát thực tập",
        message: `Bạn được phân công giám sát sinh viên thực tập tại: "${comp?.name || "Doanh nghiệp"}"`,
        referenceId: internship._id,
        referenceModel: "Internship",
        link: "/lecturer/internships",
      });
    }
  } else {
    internship.status = "APPROVED";
  }

  internship.approvedAt = new Date();
  internship.approvedBy = approvedBy;
  await internship.save();

  // Gửi thông báo cho sinh viên(s)
  const studentIds = [internship.studentId, internship.secondStudentId].filter(Boolean);
  const students = await Student.find({ _id: { $in: studentIds } }).populate("userId");
  const comp = await Company.findById(internship.companyId);
  const companyName = comp?.name || "Doanh nghiệp";
  const lecturerName = lecturer?.userId?.fullName;
  const supervisorText = lecturerName
    ? ` và phân công Giảng viên Giám sát: ${lecturerName}`
    : "";

  for (const stu of students) {
    if (stu?.userId?._id) {
      await notificationService.createNotification({
        recipientId: stu.userId._id,
        type: "INTERNSHIP",
        title: lecturerName
          ? "Hồ sơ thực tập đã được duyệt & phân công GVGS"
          : "Hồ sơ thực tập đã được phê duyệt",
        message: `Hồ sơ thực tập của bạn tại "${companyName}" đã được Trưởng Bộ Môn phê duyệt${supervisorText}.`,
        referenceId: internship._id,
        referenceModel: "Internship",
        link: "/student/internship",
      });
    }
  }

  return await Internship.findById(internship._id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId")
    .populate({
      path: "lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "approvedBy",
      select: "fullName email",
    });
};

// ====================
// TBM: Từ chối hồ sơ thực tập
// ====================
const rejectInternship = async (internshipId, rejectedBy, rejectionReason) => {
  const internship = await Internship.findById(internshipId);

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  await ensureInternshipTermNotClosed(internship, "từ chối hồ sơ");

  if (internship.status !== "PENDING") {
    throw new AppError(`Không thể từ chối hồ sơ đang ở trạng thái ${internship.status}`, 409);
  }

  // Lấy thông tin sinh viên và doanh nghiệp trước khi cập nhật
  const student = await Student.findById(internship.studentId).populate("userId");
  const comp = await Company.findById(internship.companyId);

  const cleanReason = rejectionReason && rejectionReason.trim() ? rejectionReason.trim() : null;
  const now = new Date();

  // Soft update: Chuyển trạng thái sang REJECTED và lưu lý do, người từ chối, thời điểm từ chối
  internship.status = "REJECTED";
  internship.rejectionReason = cleanReason;
  internship.rejectedBy = rejectedBy || null;
  internship.rejectedAt = now;
  await internship.save();

  // Đặt lại cờ sinh viên để cho phép đăng ký lại từ đầu
  if (student) {
    student.internshipRegistered = false;
    await student.save();
  }

  // Thông báo cho sinh viên lý do từ chối và hướng dẫn đăng ký lại
  const reasonText = cleanReason ? `: ${cleanReason}` : "";
  if (student?.userId?._id) {
    await notificationService.createNotification({
      recipientId: student.userId._id,
      type: "INTERNSHIP",
      title: "Hồ sơ thực tập đã bị từ chối",
      message: `Hồ sơ đăng ký thực tập của bạn tại "${comp?.name || "Doanh nghiệp"}" đã bị từ chối${reasonText}. Vui lòng tiến hành đăng ký lại từ đầu.`,
      referenceId: internship._id,
      referenceModel: "Internship",
      link: "/student/internship/register",
    });
  }

  return await Internship.findById(internship._id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId")
    .populate("academicTermId");
};

// ====================
// Giảng viên tiếp nhận giám sát thực tập
// ====================
const supervisorAcceptInternship = async (internshipId, requestingUser) => {
  if (requestingUser.role !== "LECTURER") {
    throw new AppError("Chỉ có Giảng viên mới có quyền chấp nhận hướng dẫn", 403);
  }

  const lecturer = await Lecturer.findOne({ userId: requestingUser.userId }).populate("userId");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const internship = await Internship.findById(internshipId).populate("studentId companyId");
  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  await ensureInternshipTermNotClosed(internship, "tiếp nhận hướng dẫn thực tập");

  if (!internship.lecturerId || internship.lecturerId.toString() !== lecturer._id.toString()) {
    throw new AppError("Bạn không phải là giảng viên được phân công cho hồ sơ này", 403);
  }

  if (internship.status !== "PENDING_SUPERVISOR_ACCEPTANCE") {
    throw new AppError(`Không thể chấp nhận hồ sơ đang ở trạng thái ${internship.status}`, 409);
  }

  internship.status = "INTERNING";
  internship.acceptedAt = new Date();
  await internship.save();

  // Gửi thông báo cho sinh viên
  const student = await Student.findById(internship.studentId._id || internship.studentId).populate("userId");
  if (student?.userId?._id) {
    await notificationService.createNotification({
      recipientId: student.userId._id,
      type: "INTERNSHIP",
      title: "Giảng viên đã chấp nhận hướng dẫn thực tập",
      message: `Giảng viên ${lecturer.userId?.fullName || "GVHD"} đã tiếp nhận giám sát hồ sơ thực tập của bạn.`,
      referenceId: internship._id,
      referenceModel: "Internship",
      link: "/student/internship",
    });
  }

  return await Internship.findById(internship._id)
    .populate({ path: "studentId", populate: { path: "userId", select: "fullName email phone" } })
    .populate("companyId")
    .populate({ path: "lecturerId", populate: { path: "userId", select: "fullName email phone" } });
};

// ====================
// Giảng viên từ chối tiếp nhận giám sát thực tập
// ====================
const supervisorRejectInternship = async (internshipId, requestingUser, { reason } = {}) => {
  if (!reason || !reason.trim()) {
    throw new AppError("Vui lòng cung cấp lý do từ chối hướng dẫn", 400);
  }

  if (requestingUser.role !== "LECTURER") {
    throw new AppError("Chỉ có Giảng viên mới có quyền từ chối hướng dẫn", 403);
  }

  const lecturer = await Lecturer.findOne({ userId: requestingUser.userId }).populate("userId");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const internship = await Internship.findById(internshipId).populate("studentId companyId");
  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  await ensureInternshipTermNotClosed(internship, "từ chối hướng dẫn thực tập");

  if (!internship.lecturerId || internship.lecturerId.toString() !== lecturer._id.toString()) {
    throw new AppError("Bạn không phải là giảng viên được phân công cho hồ sơ này", 403);
  }

  if (internship.status !== "PENDING_SUPERVISOR_ACCEPTANCE") {
    throw new AppError(`Không thể từ chối hồ sơ đang ở trạng thái ${internship.status}`, 409);
  }

  const cleanReason = reason.trim();
  const now = new Date();

  // Soft update: Chuyển trạng thái sang REJECTED và lưu lý do, người từ chối, thời điểm từ chối
  internship.status = "REJECTED";
  internship.rejectionReason = cleanReason;
  internship.rejectedBy = lecturer.userId?._id || null;
  internship.rejectedAt = now;
  await internship.save();

  // Đặt lại cờ đăng ký của sinh viên
  await Student.findByIdAndUpdate(internship.studentId._id || internship.studentId, {
    internshipRegistered: false,
  });

  const student = await Student.findById(internship.studentId._id || internship.studentId).populate("userId");
  const comp = await Company.findById(internship.companyId);

  // Gửi thông báo cho sinh viên
  if (student?.userId?._id) {
    await notificationService.createNotification({
      recipientId: student.userId._id,
      type: "INTERNSHIP",
      title: "Giảng viên đã từ chối hướng dẫn thực tập",
      message: `Giảng viên ${lecturer.userId?.fullName || "GVHD"} đã từ chối tiếp nhận giám sát hồ sơ thực tập. Lý do: ${cleanReason}. Vui lòng đăng ký lại hồ sơ.`,
      referenceId: internship._id,
      referenceModel: "Internship",
      link: "/student/internship/register",
    });
  }

  // Gửi thông báo cho Trưởng bộ môn (TBM)
  await notificationService.createNotificationForRole("TBM", {
    type: "INTERNSHIP",
    title: "Giảng viên đã từ chối hướng dẫn thực tập",
    message: `Giảng viên ${lecturer.userId?.fullName || "GVHD"} đã từ chối tiếp nhận giám sát hồ sơ thực tập của sinh viên ${student?.userId?.fullName || "SV"}. Lý do: ${cleanReason}`,
    referenceId: internship._id,
    referenceModel: "Internship",
    link: "/tbm/internships",
  });

  return await Internship.findById(internship._id)
    .populate({ path: "studentId", populate: { path: "userId", select: "fullName email phone" } })
    .populate("companyId");
};

// ====================
// TBM xác nhận hoàn thành thực tập (hỗ trợ cả hồ sơ học kỳ cũ)
// ====================
const completeInternship = async (internshipId, requestingUser) => {
  if (!requestingUser || requestingUser.role !== "TBM") {
    throw new AppError("Chỉ Trưởng bộ môn (TBM) mới có quyền xác nhận hoàn thành và chốt điểm thực tập.", 403, "FORBIDDEN_TBM_ONLY");
  }

  const internship = await Internship.findById(internshipId);
  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  if (!["APPROVED", "INTERNING", "PENDING_SUPERVISOR_ACCEPTANCE"].includes(internship.status)) {
    throw new AppError(
      `Không thể hoàn thành hồ sơ thực tập đang ở trạng thái "${internship.status}".`,
      400,
    );
  }

  const evaluation = await Evaluation.findOne({
    evaluationType: "INTERNSHIP",
    targetId: internship._id,
  });

  if (
    !evaluation ||
    evaluation.score === null ||
    evaluation.score === undefined ||
    isNaN(Number(evaluation.score))
  ) {
    throw new AppError("Sinh viên chưa có điểm đánh giá hợp lệ. Không thể hoàn thành thực tập.", 400);
  }

  internship.status = "COMPLETED";
  internship.completedAt = new Date();
  await internship.save();

  evaluation.status = "CONFIRMED";
  evaluation.confirmedAt = new Date();
  await evaluation.save();

  // Gửi thông báo cho sinh viên (cả SV1 và SV2 nếu có, không lộ điểm nếu chưa công bố)
  const scorePublished = isInternshipScorePublished(evaluation, internship);
  const completionMessage = scorePublished
    ? `Giảng viên Giám sát đã xác nhận hoàn thành kỳ thực tập của bạn. Điểm đánh giá: ${evaluation.score}/10.`
    : "Giảng viên Giám sát đã xác nhận hoàn thành kỳ thực tập của bạn. Kết quả đánh giá sẽ được hiển thị sau khi Bộ môn công bố điểm.";

  const studentIdsToNotify = [internship.studentId, internship.secondStudentId].filter(Boolean);
  for (const sId of studentIdsToNotify) {
    const student = await Student.findById(sId).populate("userId");
    if (student?.userId?._id) {
      await notificationService.createNotification({
        recipientId: student.userId._id,
        type: "INTERNSHIP",
        title: "Kỳ thực tập đã hoàn thành",
        message: completionMessage,
        referenceId: internship._id,
        referenceModel: "Internship",
        link: "/student/internship",
      });
    }
  }

  return await Internship.findById(internship._id)
    .populate({ path: "studentId", populate: { path: "userId", select: "fullName email phone" } })
    .populate("companyId")
    .populate({ path: "lecturerId", populate: { path: "userId", select: "fullName email phone" } });
};

// ====================
// Lấy thông tin hồ sơ thực tập của sinh viên đăng nhập (theo học kỳ)
// ====================
const getMyInternship = async (userId, academicTermId = null) => {
  const scope = await resolveStudentActiveTerm(academicTermId, { required: false });
  const student = await Student.findOne({ userId }).populate({
    path: "userId",
    select: "fullName email phone",
  });

  if (!student) {
    throw new AppError("Không tìm thấy thông tin hồ sơ sinh viên", 404);
  }

  const eligibility = await checkInternshipEligibility(student._id, scope.termId);

  if (scope.empty) {
    return {
      student,
      internship: null,
      evaluation: null,
      hasActiveInternship: false,
      isCompleted: eligibility.status === "PASSED",
      hasPassedInternship: eligibility.status === "PASSED",
      isScorePublished: false,
      canRegisterNew: false,
      eligibility: sanitizeEligibilityForStudent(eligibility),
      diaryStatus: null,
    };
  }

  const query = {
    $or: [{ studentId: student._id }, { secondStudentId: student._id }],
    ...termFilter(scope),
  };

  const internship = await Internship.findOne(query)
    .sort({ createdAt: -1 })
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId")
    .populate({
      path: "lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "approvedBy",
      select: "fullName email",
    })
    .populate("academicTermId")
    .lean();

  const isRejected = internship?.status === "REJECTED";
  const isCancelled = internship?.status === "CANCELLED";
  const isCompleted = Boolean(
    eligibility.status === "PASSED" || internship?.status === "COMPLETED",
  );

  // hasActiveInternship: true nếu sinh viên đang có hồ sơ thực tập hợp lệ trong học kỳ ACTIVE
  const hasActiveInternship = Boolean(
    internship && !isRejected && !isCancelled,
  );

  const canRegisterNew = Boolean(eligibility.canRegister);

  if (internship) {
    let termDoc = null;
    if (internship.academicTermId) {
      termDoc = await AcademicTerm.findById(
        internship.academicTermId._id || internship.academicTermId
      ).lean();
    }
    internship.reportCycle = resolveLecturerReportCycle(
      termDoc,
      internship.lecturerId,
      internship.reportCycle,
    );
  }

  let diaryStatus = null;
  let evaluation = null;
  let isPublished = false;
  let isReadOnlyLocked = false;
  if (internship) {
    const reports = await InternshipReport.find({ internshipId: internship._id }).lean();
    diaryStatus = checkInternshipDiaryCompletion(internship, reports);

    const evalDoc = await Evaluation.findOne({
      evaluationType: "INTERNSHIP",
      targetId: internship._id,
    }).lean();

    if (evalDoc) {
      isPublished = isInternshipScorePublished(evalDoc, internship);
      isReadOnlyLocked = isInternshipReadOnlyForStudent(internship, evalDoc);

      if (isPublished) {
        evaluation = evalDoc;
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
    internship.isReadOnlyLocked = isReadOnlyLocked;
  }

  return {
    student,
    internship: internship || null,
    evaluation,
    hasActiveInternship: Boolean(hasActiveInternship),
    isCompleted: Boolean(isCompleted),
    hasPassedInternship: eligibility.status === "PASSED",
    isScorePublished: Boolean(isPublished),
    isReadOnlyLocked: Boolean(isReadOnlyLocked),
    canRegisterNew: Boolean(canRegisterNew),
    eligibility: sanitizeEligibilityForStudent(eligibility),
    diaryStatus,
  };
};

// ====================
// Giảng viên: Lấy danh sách sinh viên được phân công giám sát (theo học kỳ)
// ====================
const getSupervisedInternships = async (
  userIdOrOptions,
  options = {},
) => {
  let userId, page, limit, search, academicTermId;
  if (typeof userIdOrOptions === "object" && userIdOrOptions !== null && !userIdOrOptions._bsontype) {
    ({
      userId,
      page = 1,
      limit = 10,
      search = "",
      academicTermId = "",
    } = userIdOrOptions);
  } else {
    userId = userIdOrOptions;
    ({
      page = 1,
      limit = 10,
      search = "",
      academicTermId = "",
    } = options);
  }

  const lecturer = await Lecturer.findOne({ userId }).populate({
    path: "userId",
    select: "fullName email phone",
  });

  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin hồ sơ giảng viên của tài khoản này", 404);
  }

  const scope = await resolveTargetTerm(academicTermId);
  const query = { lecturerId: lecturer._id, ...termFilter(scope) };

  // Tìm kiếm theo MSSV, tên sinh viên, tên doanh nghiệp
  if (search && search.trim()) {
    const searchRegex = { $regex: escapeRegex(search.trim()), $options: "i" };

    const matchingUsers = await User.find({ fullName: searchRegex }).select("_id");
    const matchingStudents = await Student.find({
      $or: [
        { studentCode: searchRegex },
        { userId: { $in: matchingUsers.map((u) => u._id) } },
      ],
    }).select("_id");

    const matchingCompanies = await Company.find({ name: searchRegex }).select("_id");

    const searchCondition = [
      { studentId: { $in: matchingStudents.map((s) => s._id) } },
      { companyId: { $in: matchingCompanies.map((c) => c._id) } },
      { position: searchRegex },
    ];

    query.$and = [{ lecturerId: lecturer._id }, { $or: searchCondition }];
  }

  const skip = (Number(page) - 1) * Number(limit);
  const total = await Internship.countDocuments(query);

  const internships = await Internship.find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(Number(limit))
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId")
    .populate({
      path: "approvedBy",
      select: "fullName email",
    })
    .populate("academicTermId")
    .lean();

  const internshipIds = internships.map((i) => i._id);
  const evaluations = await Evaluation.find({
    evaluationType: "INTERNSHIP",
    targetId: { $in: internshipIds },
  }).lean();

  const evalMap = new Map();
  evaluations.forEach((ev) => {
    evalMap.set(ev.targetId.toString(), ev);
  });

  // Lấy toàn bộ báo cáo để tự động kiểm tra tiến độ hoàn thành nhật ký
  const allReports = await InternshipReport.find({
    internshipId: { $in: internshipIds },
  }).lean();

  const reportMap = new Map();
  allReports.forEach((rep) => {
    const key = rep.internshipId.toString();
    if (!reportMap.has(key)) reportMap.set(key, []);
    reportMap.get(key).push(rep);
  });

  const currentAcademicTerm = scope.term || null;
  const lecturerReportCycle = resolveLecturerReportCycle(
    currentAcademicTerm,
    lecturer._id,
    internships[0]?.reportCycle ?? null,
  );

  // Lấy danh sách tài liệu Báo cáo thực tập từ InternshipDocument CHỈ theo internshipId (không fallback theo studentId để tránh rò rỉ file giữa các kỳ)
  const reportDocs = await InternshipDocument.find({
    documentType: "SUBMISSION",
    internshipId: { $in: internshipIds },
    category: { $regex: /báo cáo/i },
  })
    .sort({ createdAt: -1 })
    .lean();

  const docMap = new Map();
  reportDocs.forEach((d) => {
    if (d.internshipId) {
      const key = d.internshipId.toString();
      if (!docMap.has(key)) docMap.set(key, d);
    }
  });

  const enrichedInternships = internships.map((item) => {
    const reports = reportMap.get(item._id.toString()) || [];
    const effectiveCycle = resolveLecturerReportCycle(
      currentAcademicTerm,
      lecturer._id,
      item.reportCycle,
    );
    const itemWithCycle = { ...item, reportCycle: effectiveCycle };
    const diaryStatus = checkInternshipDiaryCompletion(itemWithCycle, reports);
    const pretestPassed = Boolean(item.pretest?.isPassed);

    // Chuẩn hóa file báo cáo theo đúng internshipId
    let reportFile = item.reportFile;
    const fallbackDoc = docMap.get(item._id.toString()) || null;

    if ((!reportFile || !reportFile.fileUrl) && fallbackDoc?.fileUrl) {
      reportFile = {
        originalName: decodeOriginalFilename(fallbackDoc.title || fallbackDoc.fileName),
        fileName: decodeOriginalFilename(fallbackDoc.fileName),
        fileUrl: fallbackDoc.fileUrl,
        fileSize: fallbackDoc.fileSize || 0,
        fileType: fallbackDoc.fileType || null,
        uploadedAt: fallbackDoc.createdAt || new Date(),
      };
    } else if (reportFile?.fileUrl) {
      reportFile = {
        ...reportFile,
        originalName: decodeOriginalFilename(reportFile.originalName || reportFile.fileName || ""),
      };
    }

    const reportFileSubmitted = Boolean(reportFile?.fileUrl);

    // Điều kiện chấm điểm TTDN: Bắt buộc đáp ứng đầy đủ cả 3 điều kiện:
    // 1. Đạt bài kiểm tra PRETEST
    // 2. Đã nộp file báo cáo thực tập hợp lệ
    // 3. Đã hoàn thành đầy đủ nhật ký thực tập theo chu kỳ nộp
    const gradingBlockReasons = [];
    if (!pretestPassed) {
      gradingBlockReasons.push("Chưa PASS PRETEST");
    }
    if (!reportFileSubmitted) {
      gradingBlockReasons.push("Chưa nộp file báo cáo thực tập");
    }
    if (!diaryStatus.isCompleted) {
      gradingBlockReasons.push(
        diaryStatus.missingWeeks?.length > 0
          ? `Chưa hoàn thành đủ nhật ký thực tập (Còn thiếu tuần: ${diaryStatus.missingWeeks.join(", ")})`
          : "Chưa hoàn thành đủ nhật ký thực tập theo chu kỳ"
      );
    }

    const canGrade = gradingBlockReasons.length === 0;

    return {
      ...item,
      reportCycle: effectiveCycle,
      reportFile,
      evaluation: evalMap.get(item._id.toString()) || null,
      diaryStatus,
      pretestPassed,
      reportFileSubmitted,
      canGrade,
      gradingBlockReasons,
    };
  });

  const activeQuery = {
    lecturerId: lecturer._id,
    status: { $in: ["PENDING_SUPERVISOR_ACCEPTANCE", "APPROVED", "INTERNING", "COMPLETED"] },
    ...termFilter(scope),
  };

  const activeCount = await Internship.countDocuments(activeQuery);

  return {
    lecturer,
    reportCycle: lecturerReportCycle,
    academicTerm: currentAcademicTerm,
    data: enrichedInternships,
    stats: {
      totalAssigned: total,
      activeCount,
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
// Lấy chi tiết hồ sơ thực tập theo ID kèm kiểm tra quyền
// ====================
const getInternshipById = async (internshipId, requestingUser) => {
  const internship = await Internship.findById(internshipId)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId")
    .populate({
      path: "lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate({
      path: "approvedBy",
      select: "fullName email",
    });

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  // Kiểm soát quyền truy cập: If requester is STUDENT, they can ONLY view their own internship in ACTIVE term
  if (requestingUser && requestingUser.role === "STUDENT") {
    const student = await Student.findOne({ userId: requestingUser.userId });
    const isSV1 = internship.studentId?._id?.toString() === student?._id?.toString();
    const isSV2 =
      internship.secondStudentId &&
      (internship.secondStudentId?._id?.toString() || internship.secondStudentId?.toString()) ===
        student?._id?.toString();
    if (!student || (!isSV1 && !isSV2)) {
      throw new AppError("Bạn không có quyền xem hồ sơ thực tập của sinh viên khác", 403);
    }
    await resolveStudentActiveTerm(internship.academicTermId, { required: true });
  }

  // Kiểm soát quyền truy cập: If requester is LECTURER, they can ONLY view internships assigned to them
  if (requestingUser && requestingUser.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId: requestingUser.userId });
    if (
      !lecturer ||
      !internship.lecturerId ||
      internship.lecturerId._id.toString() !== lecturer._id.toString()
    ) {
      throw new AppError(
        "Bạn không có quyền xem hồ sơ sinh viên do giảng viên khác hướng dẫn",
        403,
      );
    }
  }

  const evalDoc = await Evaluation.findOne({
    evaluationType: "INTERNSHIP",
    targetId: internship._id,
  }).lean();

  const internshipObj = internship.toObject ? internship.toObject() : internship;
  if (requestingUser && requestingUser.role === "STUDENT") {
    internshipObj.evaluation = sanitizeInternshipEvaluationForStudent(evalDoc, internshipObj);
  } else {
    internshipObj.evaluation = evalDoc || null;
  }

  return internshipObj;
};

// ====================
// Biểu mẫu A: Lấy dữ liệu giấy xác nhận hướng dẫn thực tập (Chỉ đọc)
// ====================
const getSupervisionConfirmationDocument = async ({
  userId,
  userRole,
  lecturerId = null,
  companyId = null,
  academicTermId = null,
}) => {
  let targetLecturerId = lecturerId;

  if (userRole === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId });
    if (!lecturer) {
      throw new AppError("Không tìm thấy thông tin giảng viên", 404);
    }
    targetLecturerId = lecturer._id;
  } else if (!targetLecturerId && (userRole === "TBM" || userRole === "ADMIN")) {
    const firstLec = await Lecturer.findOne();
    targetLecturerId = firstLec?._id;
  }

  if (!targetLecturerId) {
    throw new AppError("Giảng viên Giám sát là bắt buộc", 400);
  }

  const lecturer = await Lecturer.findById(targetLecturerId).populate({
    path: "userId",
    select: "fullName email phone",
  });

  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên yêu cầu", 404);
  }

  const scope = await resolveTargetTerm(academicTermId, { allowAll: false, userRole });
  const query = {
    lecturerId: lecturer._id,
    status: { $in: ["APPROVED", "INTERNING", "COMPLETED"] },
    ...termFilter(scope),
  };

  if (companyId) {
    query.companyId = companyId;
  }

  const internships = await Internship.find(query)
    .sort({ startDate: 1, createdAt: 1 })
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId")
    .lean();

  const company =
    internships[0]?.companyId || (await Company.findOne({ status: "ACTIVE" }));

  let earliestStart = internships[0]?.startDate || new Date();
  let latestEnd =
    internships[0]?.endDate || new Date(Date.now() + 90 * 24 * 3600 * 1000);

  internships.forEach((i) => {
    if (i.startDate && new Date(i.startDate) < new Date(earliestStart)) {
      earliestStart = i.startDate;
    }
    if (i.endDate && new Date(i.endDate) > new Date(latestEnd)) {
      latestEnd = i.endDate;
    }
  });

  const diffMs = new Date(latestEnd) - new Date(earliestStart);
  const totalWeeks = Math.max(1, Math.round(diffMs / (7 * 24 * 3600 * 1000)));

  const students = internships.map((i, index) => ({
    stt: index + 1,
    studentCode: i.studentId?.studentCode || "—",
    fullName: i.studentId?.userId?.fullName || "—",
    className: i.studentId?.className || "—",
    faculty: "Khoa Công nghệ Thông tin",
    major: "Công nghệ Thông tin",
    position: i.position,
    startDate: i.startDate,
    endDate: i.endDate,
  }));

  return {
    lecturer: {
      fullName: lecturer.userId?.fullName,
      academicTitle: lecturer.academicTitle || "ThS.",
      lecturerCode: lecturer.lecturerCode,
      faculty: "Khoa Công nghệ Thông tin",
      university: "Trường Đại học Công nghiệp TP. Hồ Chí Minh (IUH)",
      email: lecturer.userId?.email,
      phone: lecturer.userId?.phone,
    },
    company: company
      ? {
          name: company.name,
          address: company.address,
          email: company.email,
          phone: company.phone,
          contactPerson: company.contactPerson,
        }
      : null,
    startDate: earliestStart,
    endDate: latestEnd,
    totalWeeks,
    totalStudents: students.length,
    students,
  };
};

// ====================
// Giảng viên / TBM cập nhật chu kỳ nộp nhật ký độc lập theo phạm vi giảng viên trong học kỳ TTDN
// ====================
const updateAcademicTermReportCycle = async (
  termId,
  requestingUser,
  reportCycle,
  { lecturerId = null } = {},
) => {
  const cycle = Number(reportCycle);
  if (![1, 2, 3].includes(cycle)) {
    throw new AppError("Chu kỳ nộp nhật ký chỉ được phép là 1, 2 hoặc 3 tuần/lần", 400);
  }

  const actorRole = requestingUser?.role;
  const actorUserId = requestingUser?.userId || requestingUser?._id || requestingUser?.id;

  if (!["LECTURER", "TBM", "ADMIN"].includes(actorRole)) {
    throw new AppError("Bạn không có quyền thiết lập chu kỳ nộp nhật ký thực tập", 403);
  }

  let targetLecturer = null;
  if (actorRole === "LECTURER") {
    // Xác thực danh tính giảng viên từ tài khoản đăng nhập (không tin tưởng lecturerId từ client)
    targetLecturer = await Lecturer.findOne({ userId: actorUserId }).select("_id").lean();
    if (!targetLecturer) {
      throw new AppError("Không tìm thấy thông tin giảng viên của tài khoản đang đăng nhập", 404);
    }
    if (lecturerId && String(lecturerId) !== String(targetLecturer._id)) {
      throw new AppError(
        "Bạn không có quyền thay đổi chu kỳ nộp nhật ký của giảng viên khác",
        403,
        "FORBIDDEN_OTHER_LECTURER_CYCLE",
      );
    }
  } else {
    // TBM / ADMIN: nếu chỉ định lecturerId thì chỉ cập nhật đúng giảng viên đó;
    // nếu không chỉ định và người dùng có hồ sơ Lecturer (vd thao tác trên /lecturer/internship),
    // chỉ cập nhật chu kỳ của chính giảng viên đó để tuyệt đối không ghi đè các giảng viên khác.
    if (lecturerId) {
      targetLecturer = await Lecturer.findById(lecturerId).select("_id").lean();
      if (!targetLecturer) {
        throw new AppError("Không tìm thấy thông tin giảng viên được chọn", 404);
      }
    } else if (actorUserId) {
      targetLecturer = await Lecturer.findOne({ userId: actorUserId }).select("_id").lean();
    }
  }

  const scope = await resolveTargetTerm(termId, { allowDefaultActive: true, required: true });
  const term = await AcademicTerm.findById(scope.termId);
  if (!term) {
    throw new AppError("Không tìm thấy học kỳ hợp lệ để thiết lập chu kỳ nộp nhật ký", 404);
  }

  await assertTermIsWritable(term._id, { actionName: "thiết lập chu kỳ nộp nhật ký" });

  if (!term.internship) {
    term.internship = {};
  }

  if (targetLecturer) {
    if (!Array.isArray(term.internship.lecturerReportCycles)) {
      term.internship.lecturerReportCycles = [];
    }

    const targetLecIdStr = String(targetLecturer._id);
    const existingIdx = term.internship.lecturerReportCycles.findIndex(
      (entry) => String(entry.lecturerId) === targetLecIdStr,
    );

    if (existingIdx >= 0) {
      term.internship.lecturerReportCycles[existingIdx].reportCycle = cycle;
      term.internship.lecturerReportCycles[existingIdx].updatedAt = new Date();
      term.internship.lecturerReportCycles[existingIdx].updatedBy = actorUserId || null;
    } else {
      term.internship.lecturerReportCycles.push({
        lecturerId: targetLecturer._id,
        reportCycle: cycle,
        updatedAt: new Date(),
        updatedBy: actorUserId || null,
      });
    }

    term.markModified("internship.lecturerReportCycles");
    await term.save();

    // Chỉ cập nhật cho các hồ sơ thực tập thuộc đúng giảng viên này trong học kỳ này
    await Internship.updateMany(
      { academicTermId: term._id, lecturerId: targetLecturer._id },
      { $set: { reportCycle: cycle } },
    );

    return {
      academicTermId: term._id,
      termName: term.name,
      lecturerId: targetLecturer._id,
      reportCycle: cycle,
    };
  }

  // Trường hợp TBM/ADMIN không có hồ sơ Lecturer và không chọn lecturerId cụ thể:
  // chỉ cập nhật mặc định của học kỳ và các hồ sơ chưa phân công GVGS (không ghi đè chu kỳ riêng của các giảng viên khác)
  term.internship.reportCycle = cycle;
  await term.save();

  await Internship.updateMany(
    { academicTermId: term._id, lecturerId: null },
    { $set: { reportCycle: cycle } },
  );

  return {
    academicTermId: term._id,
    termName: term.name,
    lecturerId: null,
    reportCycle: cycle,
  };
};

// ====================
// Giảng viên / TBM cập nhật chu kỳ báo cáo cho một hồ sơ thực tập cụ thể (độc lập, không ghi đè giảng viên khác)
// ====================
const updateReportCycle = async (internshipId, requestingUser, reportCycle) => {
  const cycle = Number(reportCycle);
  if (![1, 2, 3].includes(cycle)) {
    throw new AppError("Chu kỳ nộp nhật ký chỉ được phép là 1, 2 hoặc 3 tuần/lần", 400);
  }

  const internship = await Internship.findById(internshipId);
  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  await ensureInternshipTermNotClosed(internship, "thiết lập chu kỳ nộp nhật ký");

  // Kiểm tra quyền truy cập
  if (requestingUser.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({
      userId: requestingUser.userId || requestingUser._id || requestingUser.id,
    });
    if (!lecturer || !internship.lecturerId || internship.lecturerId.toString() !== lecturer._id.toString()) {
      throw new AppError("Bạn không phải Giảng viên Giám sát của hồ sơ thực tập này", 403);
    }
    // GVGS chỉ cập nhật chu kỳ cho hồ sơ thực tập được phân công, không ghi đè giảng viên khác
    internship.reportCycle = cycle;
    await internship.save();
  } else if (["TBM", "ADMIN"].includes(requestingUser.role)) {
    // TBM / ADMIN chỉ cập nhật đúng hồ sơ thực tập mục tiêu, tuyệt đối không ghi đè chu kỳ của các giảng viên khác
    internship.reportCycle = cycle;
    await internship.save();
  } else {
    throw new AppError("Bạn không có quyền thiết lập chu kỳ nộp nhật ký", 403);
  }

  return await Internship.findById(internship._id)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId")
    .populate({
      path: "lecturerId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("academicTermId");
};

// ====================
// Sinh viên nộp file báo cáo thực tập chính thức
// ====================
const uploadReportFile = async ({ internshipId = null, userId, file }) => {
  if (!file) {
    throw new AppError("Vui lòng chọn file báo cáo thực tập để tải lên", 400);
  }

  const student = await Student.findOne({ userId });
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  let internship;
  if (internshipId) {
    internship = await Internship.findById(internshipId);
  } else {
    const scope = await resolveTargetTerm(null, { allowDefaultActive: true, required: true });
    internship = await Internship.findOne({
      $or: [{ studentId: student._id }, { secondStudentId: student._id }],
      status: { $ne: "CANCELLED" },
      ...termFilter(scope),
    }).sort({ createdAt: -1 });
  }

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập của bạn", 404);
  }

  await ensureInternshipTermNotClosed(internship, "nộp file báo cáo thực tập");

  // Kiểm tra bảo mật: Không được nộp thay cho sinh viên khác
  const isOwner =
    internship.studentId.toString() === student._id.toString() ||
    (internship.secondStudentId &&
      internship.secondStudentId.toString() === student._id.toString());
  if (!isOwner) {
    if (file.filename) {
      unlinkFileSafe(`/uploads/internship-reports/${file.filename}`);
    }
    throw new AppError("Bạn không có quyền nộp file báo cáo cho hồ sơ thực tập này", 403);
  }

  // Chặn thao tác nếu hồ sơ TTDN đã hoàn thành & công bố kết quả hoặc chưa được duyệt
  try {
    await assertInternshipEditableByStudent(internship);
    assertInternshipApprovedForReportFile(internship);
  } catch (err) {
    if (file.filename) {
      unlinkFileSafe(`/uploads/internship-reports/${file.filename}`);
    }
    throw err;
  }

  // Quy tắc nộp báo cáo: Không cho phép tải thêm khi file cũ vẫn còn tồn tại.
  // Nếu muốn thay thế báo cáo, sinh viên phải thực hiện gỡ file cũ trước rồi mới được tải file mới.
  if (internship.reportFile && internship.reportFile.fileUrl) {
    if (file.filename) {
      unlinkFileSafe(`/uploads/internship-reports/${file.filename}`);
    }
    throw new AppError(
      "Hồ sơ thực tập đã có file báo cáo đang có hiệu lực. Vui lòng gỡ file cũ trước khi nộp file mới.",
      400,
    );
  }

  const fileUrl = `/uploads/internship-reports/${file.filename}`;
  const decodedOriginalName = decodeOriginalFilename(file.originalname);

  internship.reportFile = {
    originalName: decodedOriginalName,
    fileName: file.filename,
    fileUrl,
    fileSize: file.size,
    fileType: file.mimetype,
    uploadedAt: new Date(),
  };

  await internship.save();

  // Đồng bộ báo cáo chính thức trong bảng InternshipReport
  let finalReport = await InternshipReport.findOne({
    internshipId: internship._id,
    reportType: "FINAL",
  });
  if (finalReport) {
    finalReport.file = {
      originalName: decodedOriginalName,
      fileName: file.filename,
      fileUrl,
      mimeType: file.mimetype,
      size: file.size,
      category: "Báo cáo thực tập",
      uploadedAt: new Date(),
    };
    finalReport.fileCategory = "Báo cáo thực tập";
    finalReport.status = "SUBMITTED";
    finalReport.submittedAt = new Date();
    await finalReport.save();
  } else {
    await InternshipReport.create({
      internshipId: internship._id,
      studentId: student._id,
      reportType: "FINAL",
      title: "Báo cáo thực tập doanh nghiệp (Bản chính thức)",
      content: "File báo cáo tổng kết thực tập doanh nghiệp đã nộp bởi sinh viên",
      file: {
        originalName: decodedOriginalName,
        fileName: file.filename,
        fileUrl,
        mimeType: file.mimetype,
        size: file.size,
        category: "Báo cáo thực tập",
        uploadedAt: new Date(),
      },
      fileCategory: "Báo cáo thực tập",
      status: "SUBMITTED",
      submittedAt: new Date(),
    });
  }

  // Đồng bộ sang InternshipDocument để tab Tài liệu sinh viên hiển thị đầy đủ
  try {
    let doc = await InternshipDocument.findOne({
      internshipId: internship._id,
      documentType: "SUBMISSION",
      category: { $regex: /báo cáo/i },
    });
    if (!doc) {
      await InternshipDocument.create({
        academicTermId: internship.academicTermId || null,
        supervisorId: internship.lecturerId || null,
        internshipId: internship._id,
        studentId: student._id,
        documentType: "SUBMISSION",
        scope: "SPECIFIC",
        title: decodedOriginalName,
        fileName: decodedOriginalName,
        fileUrl,
        fileSize: file.size,
        fileType: file.mimetype,
        category: "Báo cáo thực tập",
        description: "File báo cáo thực tập tải lên từ trang Thông tin thực tập",
        status: "SUBMITTED",
        uploadedBy: userId,
      });
    } else {
      doc.fileName = decodedOriginalName;
      doc.title = decodedOriginalName;
      doc.fileUrl = fileUrl;
      doc.fileSize = file.size;
      doc.fileType = file.mimetype;
      doc.uploadedBy = userId;
      doc.supervisorId = internship.lecturerId || doc.supervisorId;
      doc.academicTermId = internship.academicTermId || doc.academicTermId;
      doc.status = "SUBMITTED";
      await doc.save();
    }

    // Gửi thông báo đến Giảng viên giám sát
    if (internship.lecturerId) {
      const supervisor = await Lecturer.findById(internship.lecturerId).populate("userId", "fullName");
      if (supervisor?.userId?._id) {
        const studentUser = await User.findById(userId).select("fullName");
        const studentName = studentUser?.fullName || "Sinh viên";
        const studentCode = student.studentCode ? ` (${student.studentCode})` : "";
        const notifTitle = `Sinh viên ${studentName} đã nộp 1 tài liệu`;
        const notifMessage = `Sinh viên ${studentName}${studentCode} đã nộp file tài liệu thực tập: "${decodedOriginalName}".`;
        const targetDocId = doc?._id || internship._id;
        const targetLink = `/lecturer/internship-documents?tab=submissions&studentId=${student._id}&internshipId=${internship._id}&docId=${targetDocId}`;

        await notificationService.createNotification({
          recipientId: supervisor.userId._id,
          senderId: userId,
          type: "INTERNSHIP",
          title: notifTitle,
          message: notifMessage,
          referenceId: targetDocId,
          referenceModel: "InternshipDocument",
          link: targetLink,
          metadata: {
            studentId: student._id,
            studentCode: student.studentCode,
            studentName,
            internshipId: internship._id,
            fileId: targetDocId,
            docId: targetDocId,
            fileName: file.originalname,
            submittedAt: new Date(),
          },
        });
      }
    }
  } catch (syncDocErr) {
    console.warn("[uploadReportFile] Failed to sync InternshipDocument / notify:", syncDocErr.message);
  }

  return internship;
};

// ====================
// Sinh viên & Giảng viên giám sát gỡ file báo cáo thực tập
// ====================
const deleteReportFile = async ({ internshipId = null, userId, reason = "" }) => {
  // 1. Xác thực người dùng thực hiện
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError("Không tìm thấy thông tin người dùng", 404);
  }

  // 2. Tìm hồ sơ thực tập tương ứng
  let internship;
  let student = null;
  if (internshipId) {
    internship = await Internship.findById(internshipId)
      .populate({
        path: "studentId",
        populate: { path: "userId", select: "fullName email studentCode" },
      })
      .populate("academicTermId");
  } else if (user.role === "STUDENT") {
    student = await Student.findOne({ userId });
    if (!student) {
      throw new AppError("Không tìm thấy thông tin sinh viên", 404);
    }
    const scope = await resolveTargetTerm(null, { allowDefaultActive: true, required: true });
    internship = await Internship.findOne({
      $or: [{ studentId: student._id }, { secondStudentId: student._id }],
      status: { $ne: "CANCELLED" },
      ...termFilter(scope),
    })
      .populate({
        path: "studentId",
        populate: { path: "userId", select: "fullName email studentCode" },
      })
      .populate("academicTermId")
      .sort({ createdAt: -1 });
  }

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  await ensureInternshipTermNotClosed(internship, "gỡ file báo cáo thực tập");

  // 3. Phân quyền chặt chẽ giữa Sinh viên và GVGS:
  let actorRole = user.role;
  let actorName = user.fullName || "Người dùng";
  let finalReason = typeof reason === "string" ? reason.trim() : "";

  if (actorRole === "STUDENT") {
    if (!student) {
      student = await Student.findOne({ userId });
    }
    const isOwner =
      internship.studentId?._id?.toString() === student?._id?.toString() ||
      internship.studentId?.toString() === student?._id?.toString() ||
      (internship.secondStudentId &&
        internship.secondStudentId.toString() === student?._id?.toString());
    if (!isOwner) {
      throw new AppError("Bạn không có quyền gỡ file báo cáo của hồ sơ thực tập này", 403);
    }
    // Chặn thao tác đối với sinh viên nếu hồ sơ TTDN đã hoàn thành & công bố kết quả hoặc chưa được duyệt
    await assertInternshipEditableByStudent(internship);
    assertInternshipApprovedForReportFile(internship);
    if (!finalReason) {
      finalReason = "Sinh viên tự gỡ file báo cáo để nộp lại";
    }
  } else if (actorRole === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId });
    if (!lecturer) {
      throw new AppError("Không tìm thấy thông tin giảng viên", 404);
    }
    const isSupervising =
      internship.lecturerId &&
      internship.lecturerId.toString() === lecturer._id.toString();
    if (!isSupervising) {
      throw new AppError("Bạn không phải là Giảng viên Giám sát được phân công cho sinh viên này", 403);
    }
    if (!finalReason) {
      throw new AppError("Vui lòng nhập lý do gỡ file báo cáo của sinh viên", 400);
    }
    actorName = lecturer.academicTitle
      ? `${lecturer.academicTitle} ${user.fullName}`
      : user.fullName;
  } else if (actorRole === "TBM" || actorRole === "ADMIN") {
    if (!finalReason) {
      throw new AppError("Vui lòng nhập lý do gỡ file báo cáo", 400);
    }
  } else {
    throw new AppError("Bạn không có quyền thực hiện thao tác này", 403);
  }

  if (!internship.reportFile || !internship.reportFile.fileUrl) {
    throw new AppError("Hồ sơ thực tập hiện tại chưa có file báo cáo nào để gỡ", 400);
  }

  // 3.1. Kiểm soát quyền gỡ file theo trạng thái điểm sinh viên
  if (internship.isScorePublished || internship.scorePublishStatus === "PUBLISHED") {
    throw new AppError("Không thể gỡ file vì điểm đã được công bố", 400);
  }

  const evalDoc = await Evaluation.findOne({
    evaluationType: "INTERNSHIP",
    targetId: internship._id,
  });

  if (evalDoc?.isScorePublished || evalDoc?.scorePublishStatus === "PUBLISHED") {
    throw new AppError("Không thể gỡ file vì điểm đã được công bố", 400);
  }

  const hasScore =
    (evalDoc && evalDoc.score !== null && evalDoc.score !== undefined && !isNaN(evalDoc.score)) ||
    (internship.evaluation && internship.evaluation.score !== null && internship.evaluation.score !== undefined) ||
    internship.hasGraded;

  if (hasScore) {
    throw new AppError("Không thể gỡ file vì sinh viên đã được chấm điểm", 400);
  }

  // 4. Lưu vết lịch sử thao tác gỡ file vào Database (Internship.reportRemovalHistory)
  const removedFile = {
    originalName: internship.reportFile.originalName || "",
    fileName: internship.reportFile.fileName || "",
    fileUrl: internship.reportFile.fileUrl || "",
    fileSize: internship.reportFile.fileSize || 0,
  };

  const studentTarget = internship.studentId;
  const studentCode = studentTarget?.studentCode || "";
  const studentName = studentTarget?.userId?.fullName || "";

  const removalRecord = {
    removedBy: user._id,
    removerRole: actorRole,
    removerName: actorName,
    studentId: studentTarget?._id || studentTarget,
    studentName,
    studentCode,
    fileName: removedFile.originalName || removedFile.fileName,
    fileUrl: removedFile.fileUrl,
    reason: finalReason,
    removedAt: new Date(),
  };

  if (!Array.isArray(internship.reportRemovalHistory)) {
    internship.reportRemovalHistory = [];
  }
  internship.reportRemovalHistory.push(removalRecord);

  // 5. Ghi vào collection Log hệ thống để phục vụ đối chiếu, thanh tra
  await logActivity(null, {
    userId: user._id,
    role: actorRole,
    action: "Gỡ file báo cáo thực tập",
    module: "INTERNSHIP_REPORT",
    description: `${actorName} (${actorRole}) đã gỡ file báo cáo "${removalRecord.fileName}" của sinh viên ${studentName} (${studentCode}). Lý do: ${finalReason}`,
    targetId: internship._id,
    targetModel: "Internship",
    method: "DELETE",
    status: "SUCCESS",
  });

  // 6. Xóa file vật lý của internship.reportFile
  const oldReportUrl = internship.reportFile.fileUrl;
  unlinkFileSafe(oldReportUrl);

  // 7. Reset trường reportFile trên Internship
  internship.reportFile = {
    originalName: null,
    fileName: null,
    fileUrl: null,
    fileSize: 0,
    fileType: null,
    uploadedAt: null,
  };
  await internship.save();

  // 8. Xóa các bản ghi đồng bộ liên quan trong InternshipDocument (loại Báo cáo thực tập)
  try {
    const reportDocs = await InternshipDocument.find({
      internshipId: internship._id,
      documentType: "SUBMISSION",
      category: { $regex: /báo cáo/i },
    });
    for (const d of reportDocs) {
      if (d.fileUrl && d.fileUrl !== oldReportUrl) {
        unlinkFileSafe(d.fileUrl);
      }
      await InternshipDocument.findByIdAndDelete(d._id);
    }
  } catch (docErr) {
    console.warn("[deleteReportFile] Sync InternshipDocument error:", docErr.message);
  }

  // 9. Xóa / cập nhật InternshipReport FINAL
  try {
    const finalReport = await InternshipReport.findOne({
      internshipId: internship._id,
      reportType: "FINAL",
    });
    if (finalReport) {
      if (finalReport.file?.fileUrl && finalReport.file.fileUrl !== oldReportUrl) {
        unlinkFileSafe(finalReport.file.fileUrl);
      }
      await InternshipReport.findByIdAndDelete(finalReport._id);
    }
  } catch (reportErr) {
    console.warn("[deleteReportFile] Sync InternshipReport error:", reportErr.message);
  }

  // 10. Gửi thông báo đến sinh viên (cả SV1 và SV2 nếu có) nếu người gỡ là GVGS
  if (actorRole === "LECTURER") {
    try {
      const targetIds = [
        internship.studentId?._id || internship.studentId,
        internship.secondStudentId?._id || internship.secondStudentId,
      ].filter(Boolean);
      for (const sId of targetIds) {
        const st = await Student.findById(sId).populate("userId");
        if (st?.userId?._id) {
          await notificationService.createNotification({
            recipientId: st.userId._id,
            title: "Giảng viên giám sát đã gỡ file báo cáo thực tập",
            message: `Giảng viên giám sát (${actorName}) đã gỡ file báo cáo thực tập "${removalRecord.fileName}" của bạn. Lý do: "${finalReason}". Vui lòng kiểm tra và tải lên file báo cáo mới.`,
            type: "INTERNSHIP",
            referenceId: internship._id,
            referenceModel: "Internship",
            link: "/student/internship",
          });
        }
      }
    } catch (notifErr) {
      console.warn("[deleteReportFile] Failed to send notification to student:", notifErr.message);
    }
  }

  return {
    success: true,
    message: "Đã gỡ file báo cáo thực tập thành công",
    removalRecord,
  };
};

// ====================
// Giảng viên cập nhật trạng thái ĐẠT PRETEST
// ====================
const updatePretestStatus = async (internshipId, requestingUser, { isPassed = true, note = "" } = {}) => {
  const internship = await Internship.findById(internshipId);
  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  await ensureInternshipTermNotClosed(internship, "xác nhận Pretest");

  // Kiểm tra quyền thực hiện
  if (requestingUser.role === "LECTURER") {
    const lecturerUserId = requestingUser.userId || requestingUser._id || requestingUser.id;
    let lecturer = await Lecturer.findOne({ userId: lecturerUserId });
    if (!lecturer && requestingUser.email) {
      lecturer = await Lecturer.findOne({ email: requestingUser.email.toLowerCase() });
    }
    if (!lecturer || !internship.lecturerId || internship.lecturerId.toString() !== lecturer._id.toString()) {
      throw new AppError("Bạn không phải là Giảng viên Giám sát được phân công cho hồ sơ này", 403);
    }
  }

  const actorUserId = requestingUser.userId || requestingUser._id || requestingUser.id;
  internship.pretest = {
    isPassed: Boolean(isPassed),
    passedAt: isPassed ? new Date() : null,
    passedBy: isPassed ? actorUserId : null,
    note: note ? note.trim() : null,
  };

  await internship.save();
  return internship;
};

// ====================
// Tải file báo cáo kèm kiểm tra quyền người dùng
// ====================
const getReportFile = async (internshipId, requestingUser) => {
  const internship = await Internship.findById(internshipId)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email phone" },
    })
    .populate("companyId");

  if (!internship) {
    throw new AppError("Không tìm thấy hồ sơ thực tập", 404);
  }

  if (requestingUser.role === "STUDENT") {
    const student = await Student.findOne({ userId: requestingUser.userId });
    if (
      !student ||
      (internship.studentId?._id?.toString() !== student._id.toString() &&
        internship.secondStudentId?.toString() !== student._id.toString())
    ) {
      throw new AppError("Bạn không có quyền truy cập file báo cáo này", 403);
    }
    await resolveStudentActiveTerm(internship.academicTermId, { required: true });
  } else if (requestingUser.role === "LECTURER") {
    const lecturer = await Lecturer.findOne({ userId: requestingUser.userId });
    if (!lecturer || !internship.lecturerId || internship.lecturerId.toString() !== lecturer._id.toString()) {
      throw new AppError("Bạn không phải là Giảng viên Giám sát của sinh viên này", 403);
    }
  }

  if (!internship.reportFile || !internship.reportFile.fileUrl) {
    const doc = await InternshipDocument.findOne({
      internshipId: internship._id,
      documentType: "SUBMISSION",
      category: { $regex: /báo cáo/i },
    }).sort({ createdAt: -1 });

    if (doc?.fileUrl) {
      const decodedName = decodeOriginalFilename(doc.title || doc.fileName || "");
      internship.reportFile = {
        originalName: decodedName,
        fileName: decodeOriginalFilename(doc.fileName || decodedName),
        fileUrl: doc.fileUrl,
        fileSize: doc.fileSize || 0,
        fileType: doc.fileType || null,
        uploadedAt: doc.createdAt || new Date(),
      };
      await internship.save();
      return internship.reportFile;
    }

    throw new AppError("Sinh viên chưa nộp file báo cáo thực tập", 404);
  }

  const rawReport =
    typeof internship.reportFile.toObject === "function"
      ? internship.reportFile.toObject()
      : { ...internship.reportFile };
  return {
    ...rawReport,
    originalName: decodeOriginalFilename(rawReport.originalName || rawReport.fileName || ""),
  };
};

export default {
  createInternship,
  getAllInternships,
  getAvailableLecturers,
  assignLecturer,
  approveInternship,
  rejectInternship,
  supervisorAcceptInternship,
  supervisorRejectInternship,
  getMyInternship,
  getSupervisedInternships,
  getSupervisionConfirmationDocument,
  getInternshipById,
  completeInternship,
  updateReportCycle,
  updateAcademicTermReportCycle,
  uploadReportFile,
  deleteReportFile,
  updatePretestStatus,
  getReportFile,
};
