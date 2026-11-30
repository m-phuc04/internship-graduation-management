import mongoose from "mongoose";
import dotenv from "dotenv";
import User from "../models/User.js";
import Student from "../models/Student.js";
import Lecturer from "../models/Lecturer.js";
import Company from "../models/Company.js";
import Internship from "../models/Internship.js";
import InternshipReport from "../models/InternshipReport.js";
import Log from "../models/Log.js";
import internshipReportService from "../services/internshipReportService.js";
import { checkInternshipDiaryCompletion } from "../utils/internshipDateUtils.js";

dotenv.config();

const connectDatabase = async () => {
  const uri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/internship_management";
  await mongoose.connect(uri);
  console.log("MongoDB connected successfully for test.");
};

const runTests = async () => {
  await connectDatabase();
  const results = [];

  // Tạo mock data cho kiểm thử
  const mssvTest = "88880001";
  const mssvOther = "88880002";
  const lecCode1 = "GV888801";
  const lecCode2 = "GV888802";

  // Dọn dẹp dữ liệu cũ nếu có
  await User.deleteMany({ code: { $in: [mssvTest, mssvOther, lecCode1, lecCode2] } });
  await Student.deleteMany({ studentCode: { $in: [mssvTest, mssvOther] } });
  await Lecturer.deleteMany({ lecturerCode: { $in: [lecCode1, lecCode2] } });

  // 1. Tạo 2 Giảng viên: GV1 (hướng dẫn) & GV2 (không hướng dẫn)
  const userLec1 = await User.create({
    code: lecCode1,
    fullName: "TS. Nguyễn Giảng Viên 1",
    email: "gv1.test@iuh.edu.vn",
    role: "LECTURER",
    password: "Password123!",
  });
  const lecturer1 = await Lecturer.create({
    userId: userLec1._id,
    lecturerCode: lecCode1,
    department: "Công nghệ Thông tin",
  });

  const userLec2 = await User.create({
    code: lecCode2,
    fullName: "ThS. Trần Giảng Viên 2",
    email: "gv2.test@iuh.edu.vn",
    role: "LECTURER",
    password: "Password123!",
  });
  const lecturer2 = await Lecturer.create({
    userId: userLec2._id,
    lecturerCode: lecCode2,
    department: "Công nghệ Thông tin",
  });

  // 2. Tạo Sinh viên
  const userSv = await User.create({
    code: mssvTest,
    fullName: "Lê Sinh Viên Test",
    email: `${mssvTest}.test@student.iuh.edu.vn`,
    role: "STUDENT",
    password: "Password123!",
  });
  const student = await Student.create({
    userId: userSv._id,
    studentCode: mssvTest,
    className: "DHKTPM18A",
    gpa: 3.5,
    accumulatedCredits: 120,
    isProfileCompleted: true,
  });

  // 3. Tạo Doanh nghiệp
  let company = await Company.findOne({ code: "COMP_TEST_88" });
  if (!company) {
    company = await Company.create({
      code: "COMP_TEST_88",
      name: "Công ty Cổ phần Công nghệ ABC",
      address: "12 Nguyễn Văn Bảo, Gò Vấp, TP.HCM",
      contactEmail: "hr@abctech.vn",
      contactPhone: "02838940390",
    });
  }

  // 4. Tạo hồ sơ thực tập với ngày bắt đầu cách đây 4 tuần (Tuần 1 & Tuần 2 đã kết thúc / bị khóa)
  const pastStart = new Date();
  pastStart.setDate(pastStart.getDate() - 28); // 4 tuần trước
  const futureEnd = new Date(pastStart);
  futureEnd.setDate(futureEnd.getDate() + 70); // 10 tuần thực tập

  const internship = await Internship.create({
    studentId: student._id,
    companyId: company._id,
    lecturerId: lecturer1._id,
    position: "Backend Node.js Developer",
    startDate: pastStart,
    endDate: futureEnd,
    durationInWeeks: 10,
    reportCycle: 1,
    status: "APPROVED",
  });

  console.log(`\n=== BẮT ĐẦU KIỂM THỬ 10 KỊCH BẢN CHỨC NĂNG MỞ KHÓA TUẦN TTDN ===`);

  // ==========================================
  // Test 1: Khóa tự động: Sinh viên không thể nộp tuần đã kết thúc khi chưa mở khóa
  // ==========================================
  try {
    let blockedAsExpected = false;
    try {
      await internshipReportService.createReport({
        userId: userSv._id,
        internshipId: internship._id,
        reportType: "WEEKLY",
        weekNumber: 1,
        title: "Nhật ký tuần 1",
        content: "Nội dung tuần 1",
      });
    } catch (err) {
      if (err.message.includes("đã kết thúc") && err.message.includes("đã bị khóa")) {
        blockedAsExpected = true;
      }
    }

    results.push({
      case: 1,
      name: "Logic khóa tự động: Chặn tạo/nộp tuần đã kết thúc khi chưa mở khóa",
      passed: blockedAsExpected,
      details: "Sinh viên nộp Tuần 1 (đã qua hạn) bị từ chối với lỗi khóa tuần.",
    });
  } catch (err) {
    results.push({ case: 1, name: "Logic khóa tự động", passed: false, error: err.message });
  }

  // ==========================================
  // Test 2: Bảo mật: Sinh viên không thể tự mở khóa
  // ==========================================
  try {
    let studentBlocked = false;
    try {
      await internshipReportService.unlockDiaryWeek({
        internshipId: internship._id,
        weekNumber: 1,
        requestingUser: { userId: userSv._id, role: "STUDENT" },
      });
    } catch (err) {
      if (err.statusCode === 403) {
        studentBlocked = true;
      }
    }

    results.push({
      case: 2,
      name: "Bảo mật: Sinh viên không thể tự mở khóa",
      passed: studentBlocked,
      details: "Request từ tài khoản vai trò STUDENT bị từ chối với mã lỗi 403 Forbidden.",
    });
  } catch (err) {
    results.push({ case: 2, name: "Bảo mật sinh viên", passed: false, error: err.message });
  }

  // ==========================================
  // Test 3: Phân quyền: GVHD không thuộc phạm vi hướng dẫn không thể mở khóa
  // ==========================================
  try {
    let unauthorizedLecturerBlocked = false;
    try {
      await internshipReportService.unlockDiaryWeek({
        internshipId: internship._id,
        weekNumber: 1,
        requestingUser: { userId: userLec2._id, role: "LECTURER" },
      });
    } catch (err) {
      if (err.statusCode === 403 && err.message.includes("không do bạn hướng dẫn")) {
        unauthorizedLecturerBlocked = true;
      }
    }

    results.push({
      case: 3,
      name: "Phân quyền GVHD: Giảng viên khác không thể mở khóa hồ sơ không phụ trách",
      passed: unauthorizedLecturerBlocked,
      details: "Giảng viên 2 cố gắng mở khóa hồ sơ do Giảng viên 1 hướng dẫn bị chặn với lỗi 403.",
    });
  } catch (err) {
    results.push({ case: 3, name: "Phân quyền GVHD", passed: false, error: err.message });
  }

  // ==========================================
  // Test 4: GVHD được phân công mở khóa thành công Tuần 1
  // ==========================================
  try {
    const unlockRes = await internshipReportService.unlockDiaryWeek({
      internshipId: internship._id,
      weekNumber: 1,
      requestingUser: { userId: userLec1._id, role: "LECTURER" },
      reason: "Sinh viên xin phép nộp trễ vì bị bệnh có giấy xác nhận",
    });

    const updatedInternship = await Internship.findById(internship._id);
    const entryWeek1 = (updatedInternship.unlockedWeeks || []).find((w) => w.weekNumber === 1);

    const pass4 =
      unlockRes.success === true &&
      entryWeek1 &&
      entryWeek1.status === "UNLOCKED" &&
      entryWeek1.unlockedBy.toString() === userLec1._id.toString();

    results.push({
      case: 4,
      name: "GVHD mở khóa thành công một tuần đã khóa",
      passed: Boolean(pass4),
      details: `Tuần 1 đã được mở khóa bởi GVHD, lưu vào unlockedWeeks với status=UNLOCKED.`,
    });
  } catch (err) {
    results.push({ case: 4, name: "GVHD mở khóa thành công", passed: false, error: err.message });
  }

  // ==========================================
  // Test 5: Lưu Audit Log khi mở khóa
  // ==========================================
  try {
    const unlockLog = await Log.findOne({
      action: "INTERNSHIP_DIARY_UNLOCKED",
      targetId: internship._id,
    });

    const pass5 = Boolean(unlockLog && unlockLog.userId.toString() === userLec1._id.toString());
    results.push({
      case: 5,
      name: "Lưu lịch sử Audit Log khi GVHD mở khóa",
      passed: pass5,
      details: `Đã ghi nhận bản ghi Log: GVHD mở khóa tuần 1 cho sinh viên, thời gian: ${unlockLog?.createdAt}.`,
    });
  } catch (err) {
    results.push({ case: 5, name: "Audit Log mở khóa", passed: false, error: err.message });
  }

  // ==========================================
  // Test 6: Chỉ mở khóa đúng tuần được chọn (Tuần 2 vẫn bị khóa)
  // ==========================================
  try {
    let week2Blocked = false;
    try {
      await internshipReportService.createReport({
        userId: userSv._id,
        internshipId: internship._id,
        reportType: "WEEKLY",
        weekNumber: 2,
        title: "Nhật ký tuần 2",
        content: "Nội dung tuần 2",
      });
    } catch (err) {
      if (err.message.includes("Tuần thực tập số 2 đã kết thúc")) {
        week2Blocked = true;
      }
    }

    results.push({
      case: 6,
      name: "Tính cô lập: Các tuần khác (Tuần 2) không bị mở khóa theo",
      passed: week2Blocked,
      details: "Tuần 1 được mở khóa nhưng Tuần 2 vẫn bị khóa nghiêm ngặt theo thời hạn thực tế.",
    });
  } catch (err) {
    results.push({ case: 6, name: "Tính cô lập các tuần", passed: false, error: err.message });
  }

  // ==========================================
  // Test 7: Sinh viên nộp bổ sung thành công vào Tuần 1 vừa được mở khóa
  // ==========================================
  let createdReport1 = null;
  try {
    createdReport1 = await internshipReportService.createReport({
      userId: userSv._id,
      internshipId: internship._id,
      reportType: "WEEKLY",
      weekNumber: 1,
      title: "Nhật ký Tuần 1 - Tìm hiểu hệ thống và quy trình",
      content: "Em đã hoàn thành tìm hiểu kiến trúc dự án và cài đặt môi trường.",
    });

    const updatedInternship = await Internship.findById(internship._id);
    const entryWeek1 = (updatedInternship.unlockedWeeks || []).find((w) => w.weekNumber === 1);

    const pass7 =
      createdReport1 &&
      createdReport1.status === "LATE_SUBMITTED" &&
      createdReport1.isLateSubmission === true &&
      entryWeek1.status === "LATE_SUBMITTED" &&
      Boolean(entryWeek1.submittedAt);

    results.push({
      case: 7,
      name: "Sinh viên nộp bổ sung thành công & ghi nhận trạng thái 'Đã nộp bổ sung'",
      passed: Boolean(pass7),
      details: "Report có status=LATE_SUBMITTED, isLateSubmission=true, unlockedWeeks[0].status=LATE_SUBMITTED.",
    });
  } catch (err) {
    results.push({ case: 7, name: "Sinh viên nộp bổ sung", passed: false, error: err.message });
  }

  // ==========================================
  // Test 8: Sinh viên được phép chỉnh sửa lại tuần đã mở khóa
  // ==========================================
  try {
    const updatedReport = await internshipReportService.updateReport({
      reportId: createdReport1._id,
      userId: userSv._id,
      title: "Nhật ký Tuần 1 (Đã bổ sung chi tiết)",
      content: "Nội dung cập nhật thêm phần sơ đồ database.",
    });

    const pass8 =
      updatedReport &&
      updatedReport.title === "Nhật ký Tuần 1 (Đã bổ sung chi tiết)" &&
      updatedReport.status === "LATE_SUBMITTED";

    results.push({
      case: 8,
      name: "Sinh viên chỉnh sửa và cập nhật lại nhật ký tuần đã mở khóa",
      passed: Boolean(pass8),
      details: "Sinh viên sửa nội dung thành công, không bị chặn bởi trạng thái cũ.",
    });
  } catch (err) {
    results.push({ case: 8, name: "Sinh viên chỉnh sửa", passed: false, error: err.message });
  }

  // ==========================================
  // Test 9: GVHD xem được nội dung mới nhất và đánh giá / chấm điểm bình thường
  // ==========================================
  try {
    const reviewRes = await internshipReportService.reviewReport(
      createdReport1._id,
      { userId: userLec1._id, role: "LECTURER" },
      { lecturerScore: 9.0, lecturerComment: "Báo cáo nộp bổ sung đầy đủ, đạt yêu cầu.", status: "APPROVED" }
    );

    const pass9 =
      reviewRes &&
      reviewRes.status === "APPROVED" &&
      reviewRes.lecturerScore === 9 &&
      reviewRes.lecturerComment.includes("đạt yêu cầu");

    results.push({
      case: 9,
      name: "GVHD xem nội dung mới nhất, nhận xét và đánh giá điểm thành công",
      passed: Boolean(pass9),
      details: "GVHD chấm điểm 9.0/10, nhận xét và duyệt APPROVED thành công.",
    });
  } catch (err) {
    results.push({ case: 9, name: "GVHD đánh giá", passed: false, error: err.message });
  }

  // ==========================================
  // Test 10: Tiến độ thực tập tính đúng tuần nộp bổ sung & GVHD có thể khóa lại tuần
  // ==========================================
  try {
    const allReports = await InternshipReport.find({ internshipId: internship._id }).lean();
    const diaryCompletion = checkInternshipDiaryCompletion(internship, allReports);
    const hasWeek1Submitted = diaryCompletion.submittedWeeks.includes(1);

    // Khóa lại tuần sau khi xử lý xong
    const relockRes = await internshipReportService.relockDiaryWeek({
      internshipId: internship._id,
      weekNumber: 1,
      requestingUser: { userId: userLec1._id, role: "LECTURER" },
      reason: "Đã đánh giá xong",
    });

    const relockLog = await Log.findOne({
      action: "INTERNSHIP_DIARY_RELOCKED",
      targetId: internship._id,
    });

    const pass10 =
      hasWeek1Submitted &&
      relockRes.success === true &&
      Boolean(relockLog);

    results.push({
      case: 10,
      name: "Bảo toàn tiến độ thực tập & GVHD khóa lại tuần sau khi xử lý",
      passed: Boolean(pass10),
      details: "Tuần nộp bổ sung được tính vào tiến độ thực tập hợp lệ; GVHD khóa lại tuần và lưu Audit Log thành công.",
    });
  } catch (err) {
    results.push({ case: 10, name: "Tiến độ & Khóa lại", passed: false, error: err.message });
  }

  // Dọn dẹp dữ liệu kiểm thử
  await InternshipReport.deleteMany({ internshipId: internship._id });
  await Internship.findByIdAndDelete(internship._id);
  await Student.deleteMany({ studentCode: { $in: [mssvTest, mssvOther] } });
  await Lecturer.deleteMany({ lecturerCode: { $in: [lecCode1, lecCode2] } });
  await User.deleteMany({ code: { $in: [mssvTest, mssvOther, lecCode1, lecCode2] } });

  console.log("\n================ KẾT QUẢ KIỂM THỬ TỪNG TRƯỜNG HỢP ================");
  results.forEach((r) => {
    const status = r.passed ? "✅ [PASS]" : "❌ [FAIL]";
    console.log(`${status} Case ${r.case}: ${r.name}`);
    if (r.details) console.log(`   -> Chi tiết: ${r.details}`);
    if (r.error) console.log(`   -> Lỗi: ${r.error}`);
  });

  const allPassed = results.every((r) => r.passed);
  console.log(`\nTổng kết: ${results.filter((r) => r.passed).length}/${results.length} trường hợp PASS.`);
  if (allPassed) {
    console.log("🎉 TẤT CẢ 10 TRƯỜNG HỢP KIỂM THỬ ĐỀU VƯỢT QUA XUẤT SẮC!");
    process.exit(0);
  } else {
    process.exit(1);
  }
};

runTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
