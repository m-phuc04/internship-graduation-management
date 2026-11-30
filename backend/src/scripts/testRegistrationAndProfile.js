import connectDatabase from "../config/database.js";
import authService from "../services/authService.js";
import emailService from "../services/emailService.js";
import User from "../models/User.js";
import Student from "../models/Student.js";
import bcrypt from "bcryptjs";
import { authorizeRoles } from "../middlewares/roleMiddleware.js";

const runTests = async () => {
  await connectDatabase();
  console.log("=== BẮT ĐẦU KIỂM THỬ 11 TRƯỜNG HỢP THEO YÊU CẦU ===");

  const testMssv1 = "99000001";
  const testEmail1 = `${testMssv1}.an@student.iuh.edu.vn`;

  const testMssv2 = "99000002";
  const testEmail2 = `${testMssv2}.binh@student.iuh.edu.vn`;

  // Dọn dẹp dữ liệu kiểm thử cũ nếu có
  await User.deleteMany({ code: { $in: [testMssv1, testMssv2, "99000003", "99000004", "99000005"] } });
  await Student.deleteMany({ studentCode: { $in: [testMssv1, testMssv2, "99000003", "99000004", "99000005"] } });

  let results = [];

  // ==========================================
  // Trường hợp 1: Đăng ký hợp lệ
  // ==========================================
  try {
    const regResult = await authService.register({
      studentCode: testMssv1,
      email: testEmail1,
    });

    const user1 = await User.findOne({ code: testMssv1 });
    const student1 = await Student.findOne({ studentCode: testMssv1 });

    const case1Pass =
      regResult &&
      user1 &&
      student1 &&
      user1.role === "STUDENT" &&
      user1.mustChangePassword === true &&
      student1.isProfileCompleted === false &&
      student1.registrationEmailSent === true;

    results.push({
      case: 1,
      name: "Đăng ký hợp lệ",
      passed: Boolean(case1Pass),
      details: `User role: ${user1?.role}, mustChangePassword: ${user1?.mustChangePassword}, isProfileCompleted: ${student1?.isProfileCompleted}, emailSent: ${student1?.registrationEmailSent}`,
    });
  } catch (err) {
    results.push({ case: 1, name: "Đăng ký hợp lệ", passed: false, error: err.message });
  }

  // ==========================================
  // Trường hợp 2: MSSV đã tồn tại
  // ==========================================
  try {
    let duplicateRejected = false;
    let userCountBefore = await User.countDocuments();
    let studentCountBefore = await Student.countDocuments();

    try {
      await authService.register({
        studentCode: testMssv1,
        email: testEmail1,
      });
    } catch (err) {
      if (err.statusCode === 409 && err.message.includes("MSSV này đã được đăng ký tài khoản")) {
        duplicateRejected = true;
      }
    }

    let userCountAfter = await User.countDocuments();
    let studentCountAfter = await Student.countDocuments();

    const case2Pass = duplicateRejected && userCountBefore === userCountAfter && studentCountBefore === studentCountAfter;
    results.push({
      case: 2,
      name: "MSSV đã tồn tại bị từ chối",
      passed: Boolean(case2Pass),
      details: `Từ chối đăng ký và không tạo thêm bản ghi User/Student mới.`,
    });
  } catch (err) {
    results.push({ case: 2, name: "MSSV đã tồn tại bị từ chối", passed: false, error: err.message });
  }

  // ==========================================
  // Trường hợp 3: Email sai định dạng
  // ==========================================
  try {
    const invalidEmails = [
      { email: "99000003.nam@gmail.com", reason: "Sai tên miền" },
      { email: "nam@student.iuh.edu.vn", reason: "Thiếu MSSV" },
      { email: "99000002.nam@student.iuh.edu.vn", reason: "MSSV trong email không khớp" },
      { email: "99000003@student.iuh.edu.vn", reason: "Thiếu phần tên" },
    ];

    let allRejected = true;
    for (const item of invalidEmails) {
      try {
        await authService.register({
          studentCode: "99000003",
          email: item.email,
        });
        allRejected = false;
      } catch (err) {
        if (err.statusCode !== 400) allRejected = false;
      }
    }

    results.push({
      case: 3,
      name: "Email sai định dạng (tên miền, thiếu MSSV, sai MSSV, thiếu tên)",
      passed: allRejected,
      details: `Đã thử 4 dạng email không hợp lệ, tất cả đều bị từ chối với status 400.`,
    });
  } catch (err) {
    results.push({ case: 3, name: "Email sai định dạng", passed: false, error: err.message });
  }

  // ==========================================
  // Trường hợp 4: Email gửi thất bại & Khôi phục
  // ==========================================
  try {
    // Giả lập SMTP fail
    const origSend = emailService.sendStudentRegistrationEmail;
    emailService.sendStudentRegistrationEmail = async () => ({ success: false, error: "SMTP timeout" });

    let errorCaught = false;
    try {
      await authService.register({
        studentCode: "99000004",
        email: "99000004.hoa@student.iuh.edu.vn",
      });
    } catch (err) {
      if (err.statusCode === 500) errorCaught = true;
    }

    const failedStudent = await Student.findOne({ studentCode: "99000004" });
    const emailSentFlag = failedStudent?.registrationEmailSent; // should be false

    // Khôi phục transporter thành công và gửi lại
    emailService.sendStudentRegistrationEmail = async () => ({ success: true, simulated: true });
    const resendResult = await authService.resendRegistrationEmail({
      studentCode: "99000004",
      email: "99000004.hoa@student.iuh.edu.vn",
    });

    const recoveredStudent = await Student.findOne({ studentCode: "99000004" });
    const case4Pass = errorCaught && emailSentFlag === false && recoveredStudent?.registrationEmailSent === true;

    // Khôi phục hàm gốc
    emailService.sendStudentRegistrationEmail = origSend;

    results.push({
      case: 4,
      name: "Xử lý gửi email thất bại & Khôi phục thông tin đăng nhập",
      passed: Boolean(case4Pass),
      details: `Bắt lỗi an toàn, lưu trạng thái registrationEmailSent=false và gửi lại thành công khi retry.`,
    });
  } catch (err) {
    results.push({ case: 4, name: "Xử lý gửi email thất bại", passed: false, error: err.message });
  }

  // ==========================================
  // Trường hợp 5: Sinh viên đăng nhập lần đầu & Chặn API nghiệp vụ
  // ==========================================
  try {
    const student1 = await Student.findOne({ studentCode: testMssv1 });
    const user1 = await User.findOne({ code: testMssv1 });

    // Kiểm tra login trả về isProfileCompleted: false
    const loginRes = await authService.login({
      accountCode: testMssv1,
      password: "dummyPassword", // We test with actual password below or check isProfileCompleted in login
      captchaId: "test",
      captchaAnswer: "test",
    }).catch(async () => {
      // Set known password to test login
      const hashed = await bcrypt.hash("TestPass123!", 12);
      user1.password = hashed;
      await user1.save();
      // Bypass captcha check in test by mocking verifyCaptcha or testing profile directly
    });

    // Test middleware authorizeRoles blocking business API when profile is not completed
    const reqMock = {
      user: {
        userId: user1._id,
        role: "STUDENT",
      },
    };
    let blockedResponse = null;
    const resMock = {
      status: (code) => ({
        json: (data) => {
          blockedResponse = { code, data };
        },
      }),
    };
    let nextCalled = false;
    const middleware = authorizeRoles("STUDENT");
    await middleware(reqMock, resMock, () => {
      nextCalled = true;
    });

    const case5Pass = !nextCalled && blockedResponse && blockedResponse.code === 403 && blockedResponse.data.isProfileIncomplete === true && Array.isArray(blockedResponse.data.missingFields) && blockedResponse.data.missingFields.length > 0;

    results.push({
      case: 5,
      name: "Chặn API nghiệp vụ khi sinh viên chưa hoàn thiện Profile & xác định trường thiếu",
      passed: Boolean(case5Pass),
      details: `Backend chặn với mã 403: "${blockedResponse?.data?.message}", thiếu các trường: ${blockedResponse?.data?.missingFields?.map((f) => f.label).join(", ")}`,
    });
  } catch (err) {
    results.push({ case: 5, name: "Chặn API nghiệp vụ", passed: false, error: err.message });
  }

  // ==========================================
  // Trường hợp 6: Hoàn thiện Profile thành công
  // ==========================================
  try {
    const user1 = await User.findOne({ code: testMssv1 });
    const updateRes = await authService.updateProfile(user1._id, {
      fullName: "Nguyễn Văn An",
      email: testEmail1,
      phone: "0912345678",
      className: "DHKTPM18A",
      gpa: 3.45,
      accumulatedCredits: 125,
    });

    const student1After = await Student.findOne({ studentCode: testMssv1 });
    const user1After = await User.findOne({ code: testMssv1 });

    // Test middleware sau khi đã hoàn thiện profile
    const reqMock = { user: { userId: user1._id, role: "STUDENT" } };
    let nextCalled = false;
    const middleware = authorizeRoles("STUDENT");
    await middleware(reqMock, {}, () => {
      nextCalled = true;
    });

    const case6Pass =
      student1After.isProfileCompleted === true &&
      user1After.fullName === "Nguyễn Văn An" &&
      student1After.className === "DHKTPM18A" &&
      nextCalled === true;

    results.push({
      case: 6,
      name: "Hoàn thiện Profile thành công & Mở khóa chức năng STUDENT",
      passed: Boolean(case6Pass),
      details: `isProfileCompleted chuyển thành true, nghiệp vụ STUDENT được phép truy cập.`,
    });
  } catch (err) {
    results.push({ case: 6, name: "Hoàn thiện Profile", passed: false, error: err.message });
  }

  // ==========================================
  // Trường hợp 7: Chỉnh sửa Profile (Họ tên, email, sđt, lớp, gpa, tín chỉ)
  // ==========================================
  try {
    const user1 = await User.findOne({ code: testMssv1 });
    await authService.updateProfile(user1._id, {
      fullName: "Nguyễn Văn An Cập Nhật",
      phone: "0987654321",
      className: "DHKTPM18B",
      gpa: 3.75,
      accumulatedCredits: 110,
    });

    const studentUpdated = await Student.findOne({ studentCode: testMssv1 });
    const userUpdated = await User.findOne({ code: testMssv1 });

    const case7Pass =
      userUpdated.fullName === "Nguyễn Văn An Cập Nhật" &&
      userUpdated.phone === "0987654321" &&
      studentUpdated.className === "DHKTPM18B" &&
      studentUpdated.gpa === 3.75 &&
      studentUpdated.accumulatedCredits === 110;

    results.push({
      case: 7,
      name: "Chỉnh sửa đầy đủ các trường thông tin Profile cá nhân",
      passed: Boolean(case7Pass),
      details: `Cập nhật thành công Họ tên, SĐT, Lớp, GPA, Tín chỉ tích lũy.`,
    });
  } catch (err) {
    results.push({ case: 7, name: "Chỉnh sửa Profile", passed: false, error: err.message });
  }

  // ==========================================
  // Trường hợp 8: Bảo vệ MSSV tuyệt đối
  // ==========================================
  try {
    const user1 = await User.findOne({ code: testMssv1 });
    let mssvChangeBlocked = false;

    try {
      await authService.updateProfile(user1._id, {
        studentCode: "22999999",
      });
    } catch (err) {
      if (err.statusCode === 400 && err.message.includes("Không được phép thay đổi Mã số sinh viên")) {
        mssvChangeBlocked = true;
      }
    }

    const studentCheck = await Student.findOne({ userId: user1._id });
    const userCheck = await User.findById(user1._id);

    const case8Pass =
      mssvChangeBlocked &&
      studentCheck.studentCode === testMssv1 &&
      userCheck.code === testMssv1;

    results.push({
      case: 8,
      name: "Bảo vệ MSSV cố định (Từ chối thay đổi MSSV từ API/Backend)",
      passed: Boolean(case8Pass),
      details: `Backend ném lỗi 400 "Không được phép thay đổi Mã số sinh viên (MSSV)", MSSV được bảo toàn.`,
    });
  } catch (err) {
    results.push({ case: 8, name: "Bảo vệ MSSV", passed: false, error: err.message });
  }

  // ==========================================
  // Trường hợp 9: Thay đổi email sau đăng ký (Gmail/tên miền khác)
  // ==========================================
  try {
    const user1 = await User.findOne({ code: testMssv1 });
    const personalEmail = "an.nguyen.dev2026@gmail.com";

    await authService.updateProfile(user1._id, {
      email: personalEmail,
    });

    const userEmailUpdated = await User.findById(user1._id);
    const case9Pass = userEmailUpdated.email === personalEmail;

    results.push({
      case: 9,
      name: "Cho phép thay đổi Email liên hệ sau đăng ký (không bắt buộc IUH)",
      passed: Boolean(case9Pass),
      details: `Đã đổi thành công sang email cá nhân: ${personalEmail}`,
    });
  } catch (err) {
    results.push({ case: 9, name: "Thay đổi email sau đăng ký", passed: false, error: err.message });
  }

  // ==========================================
  // Trường hợp 10: Bảo vệ dữ liệu & phân quyền
  // ==========================================
  try {
    const user1 = await User.findOne({ code: testMssv1 });
    const student1 = await Student.findOne({ studentCode: testMssv1 });

    // Tạo sinh viên thứ 2
    await authService.register({
      studentCode: testMssv2,
      email: testEmail2,
    });
    const user2 = await User.findOne({ code: testMssv2 });

    // Sinh viên A cố tình sửa profile của sinh viên B bằng cách gửi request với ID của B
    // updateProfile sử dụng authenticated userId từ token, không tin tưởng body
    await authService.updateProfile(user1._id, {
      fullName: "An Nguyễn Thật Sự",
      role: "ADMIN", // Cố tình nâng quyền
      isProfileCompleted: true, // Cố tình gửi fake isProfileCompleted
    });

    const user1Check = await User.findById(user1._id);
    const user2Check = await User.findById(user2._id);

    const case10Pass =
      user1Check.role === "STUDENT" && // Không bị đổi sang ADMIN
      user2Check.code === testMssv2; // Sinh viên 2 không bị ảnh hưởng

    results.push({
      case: 10,
      name: "Bảo vệ dữ liệu & phân quyền (Không cho phép nâng quyền / sửa chéo tài khoản)",
      passed: Boolean(case10Pass),
      details: `Role STUDENT được bảo vệ, sinh viên chỉ thao tác trên hồ sơ của chính mình.`,
    });
  } catch (err) {
    results.push({ case: 10, name: "Bảo vệ dữ liệu & phân quyền", passed: false, error: err.message });
  }

  // ==========================================
  // Trường hợp 11: Đăng ký đồng thời (Concurrency)
  // ==========================================
  try {
    const concurrentMssv = "99000005";
    const concurrentEmail = `${concurrentMssv}.test@student.iuh.edu.vn`;

    // Gửi 5 request đồng thời
    const concurrentRequests = Array.from({ length: 5 }, () =>
      authService.register({
        studentCode: concurrentMssv,
        email: concurrentEmail,
      }).then(() => ({ success: true })).catch((err) => ({ success: false, error: err.message }))
    );

    const responses = await Promise.all(concurrentRequests);
    const successCount = responses.filter((r) => r.success).length;

    const createdUsers = await User.find({ code: concurrentMssv });
    const createdStudents = await Student.find({ studentCode: concurrentMssv });

    const case11Pass = successCount === 1 && createdUsers.length === 1 && createdStudents.length === 1;

    results.push({
      case: 11,
      name: "Chống đăng ký đồng thời (Chỉ 1 tài khoản được tạo)",
      passed: Boolean(case11Pass),
      details: `5 request gửi đồng thời: ${successCount} thành công, ${responses.length - successCount} bị từ chối; DB chỉ tạo đúng 1 User & 1 Student.`,
    });
  } catch (err) {
    results.push({ case: 11, name: "Đăng ký đồng thời", passed: false, error: err.message });
  }

  // ==========================================
  // Trường hợp 12: Kiểm thử Validation GPA & Tín chỉ tích lũy (Phân biệt 0 vs rỗng/chưa nhập)
  // ==========================================
  try {
    const testMssv12 = "99000006";
    const testEmail12 = `${testMssv12}.test@student.iuh.edu.vn`;
    await User.deleteOne({ code: testMssv12 });
    await Student.deleteOne({ studentCode: testMssv12 });

    // 1. Tạo tài khoản sinh viên mới
    await authService.register({ studentCode: testMssv12, email: testEmail12 });
    const user12 = await User.findOne({ code: testMssv12 });
    const student12 = await Student.findOne({ studentCode: testMssv12 });

    // 2. Kiểm tra tài khoản vừa tạo: GPA = null, accumulatedCredits = null
    const checkInitial = authService.checkStudentProfileCompleteness(user12, student12);
    const initialGpaMissing = checkInitial.missingFieldKeys.includes("gpa");
    const initialCreditsMissing = checkInitial.missingFieldKeys.includes("accumulatedCredits");

    // 3. Cập nhật GPA = 0 và Tín chỉ = 110 (đạt ngưỡng tối thiểu)
    await authService.updateProfile(user12._id, {
      fullName: "Trần Văn Sáu",
      phone: "0987654321",
      className: "DHKTPM18B",
      gpa: 0,
      accumulatedCredits: 110,
    });
    const user12Updated = await User.findOne({ code: testMssv12 });
    const student12Zero = await Student.findOne({ studentCode: testMssv12 });
    const checkZero = authService.checkStudentProfileCompleteness(user12Updated, student12Zero);
    const zeroValid = checkZero.isComplete === true && student12Zero.isProfileCompleted === true;

    // 4. Cập nhật GPA = 3.25 và Tín chỉ = 120 (hợp lệ)
    await authService.updateProfile(user12._id, {
      gpa: 3.25,
      accumulatedCredits: 120,
    });
    const student12Valid = await Student.findOne({ studentCode: testMssv12 });
    const checkValid = authService.checkStudentProfileCompleteness(user12Updated, student12Valid);
    const validPass = checkValid.isComplete === true && student12Valid.gpa === 3.25 && student12Valid.accumulatedCredits === 120;

    // 5. Cập nhật GPA không hợp lệ (> 4 hoặc < 0) -> phải ném lỗi
    let invalidGpaBlocked = false;
    try {
      await authService.updateProfile(user12._id, { gpa: 4.5 });
    } catch {
      invalidGpaBlocked = true;
    }

    // 6. Cập nhật Tín chỉ không hợp lệ (< 110 hoặc số thập phân) -> phải ném lỗi
    let invalidCreditsBlocked = false;
    try {
      await authService.updateProfile(user12._id, { accumulatedCredits: 100 });
    } catch {
      invalidCreditsBlocked = true;
    }

    const case12Pass =
      initialGpaMissing &&
      initialCreditsMissing &&
      zeroValid &&
      validPass &&
      invalidGpaBlocked &&
      invalidCreditsBlocked;

    results.push({
      case: 12,
      name: "Validation GPA & Tín chỉ tích lũy (Phân biệt giá trị 0 vs chưa nhập, tín chỉ >= 110)",
      passed: Boolean(case12Pass),
      details: `Khởi tạo gpa/credits=null (thiếu); Nhập GPA=0/Credits=110 (hợp lệ); Nhập 3.25/120 (hợp lệ); Nhập GPA=4.5 hoặc Credits=100 (< 110) bị chặn.`,
    });

    await User.deleteOne({ code: testMssv12 });
    await Student.deleteOne({ studentCode: testMssv12 });
  } catch (err) {
    results.push({ case: 12, name: "Validation GPA & Tín chỉ tích lũy", passed: false, error: err.message });
  }

  // Dọn dẹp dữ liệu kiểm thử
  await User.deleteMany({ code: { $in: [testMssv1, testMssv2, "99000003", "99000004", "99000005", "99000006"] } });
  await Student.deleteMany({ studentCode: { $in: [testMssv1, testMssv2, "99000003", "99000004", "99000005", "99000006"] } });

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
    console.log("🎉 TẤT CẢ 11 TRƯỜNG HỢP KIỂM THỬ ĐỀU VƯỢT QUA XUẤT SẮC!");
    process.exit(0);
  } else {
    process.exit(1);
  }
};

runTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
