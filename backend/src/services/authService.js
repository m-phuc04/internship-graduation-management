import bcrypt from "bcryptjs";
import crypto from "crypto";
import User from "../models/User.js";
import Student from "../models/Student.js";
import Lecturer from "../models/Lecturer.js";
import Permission from "../models/Permission.js";
import Thesis from "../models/Thesis.js";
import captchaService from "./captchaService.js";
import emailService from "./emailService.js";
import {
  checkInternshipEligibility,
  checkThesisEligibility,
} from "./eligibilityService.js";

import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
} from "../utils/token.js";

const hashRefreshToken = (rawToken) =>
  `sha256:${crypto.createHash("sha256").update(String(rawToken)).digest("hex")}`;

const verifyStoredRefreshToken = (storedValue, incomingRawToken) => {
  if (!storedValue || !incomingRawToken) return false;
  if (storedValue.startsWith("sha256:")) {
    const incomingHash = hashRefreshToken(incomingRawToken);
    const a = Buffer.from(storedValue, "utf8");
    const b = Buffer.from(incomingHash, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  // Tương thích ngược với phiên cũ đang lưu plaintext cho đến lần refresh tiếp theo
  const a = Buffer.from(storedValue, "utf8");
  const b = Buffer.from(String(incomingRawToken), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Khóa chống đăng ký đồng thời trong bộ nhớ cho cùng MSSV
const inFlightRegistrations = new Set();

/**
 * Sinh mật khẩu ngẫu nhiên ban đầu gồm 8 ký tự
 * Bao gồm chữ hoa, chữ thường, số và ký tự đặc biệt
 */
const generateRandomPassword = (length = 8) => {
  const safeLength = Math.max(8, length);
  const uppercase = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lowercase = "abcdefghijkmnpqrstuvwxyz";
  const numbers = "23456789";
  const special = "@#$%&*!";

  const passwordArr = [
    uppercase[crypto.randomInt(0, uppercase.length)],
    lowercase[crypto.randomInt(0, lowercase.length)],
    numbers[crypto.randomInt(0, numbers.length)],
    special[crypto.randomInt(0, special.length)],
  ];

  const allChars = uppercase + lowercase + numbers + special;
  for (let i = passwordArr.length; i < safeLength; i++) {
    passwordArr.push(allChars[crypto.randomInt(0, allChars.length)]);
  }

  // Xáo trộn Fisher-Yates an toàn bằng crypto.randomInt (BUG-025)
  for (let i = passwordArr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [passwordArr[i], passwordArr[j]] = [passwordArr[j], passwordArr[i]];
  }
  return passwordArr.join("");
};

/**
 * Xác thực MSSV và Email sinh viên IUH theo quy định
 */
const validateStudentRegistrationData = (studentCode, email) => {
  const normalizedCode = (studentCode || "").trim();
  const normalizedEmail = (email || "").trim().toLowerCase();

  // 1. Kiểm tra MSSV
  if (!normalizedCode) {
    const error = new Error("Mã số sinh viên (MSSV) không được để trống");
    error.statusCode = 400;
    throw error;
  }

  if (!/^\d{8}$/.test(normalizedCode)) {
    const error = new Error("Mã số sinh viên (MSSV) phải gồm đúng 8 chữ số");
    error.statusCode = 400;
    throw error;
  }

  // 2. Kiểm tra Email sinh viên IUH
  if (!normalizedEmail) {
    const error = new Error("Email sinh viên không được để trống");
    error.statusCode = 400;
    throw error;
  }

  const domain = "@student.iuh.edu.vn";
  if (!normalizedEmail.endsWith(domain)) {
    const error = new Error("Vui lòng sử dụng email sinh viên do IUH cấp (@student.iuh.edu.vn).");
    error.statusCode = 400;
    throw error;
  }

  const localPart = normalizedEmail.slice(0, -domain.length);
  if (!localPart.includes(".")) {
    if (localPart === normalizedCode) {
      const error = new Error(
        "Email sinh viên không đúng định dạng. Vui lòng sử dụng email IUH theo mẫu MSSV.ten@student.iuh.edu.vn."
      );
      error.statusCode = 400;
      throw error;
    } else {
      const error = new Error("MSSV trong email không trùng khớp với MSSV đăng ký. Vui lòng kiểm tra lại.");
      error.statusCode = 400;
      throw error;
    }
  }

  const dotIndex = localPart.indexOf(".");
  const emailMssv = localPart.slice(0, dotIndex);
  const emailName = localPart.slice(dotIndex + 1);

  if (emailMssv !== normalizedCode) {
    const error = new Error("MSSV trong email không trùng khớp với MSSV đăng ký. Vui lòng kiểm tra lại.");
    error.statusCode = 400;
    throw error;
  }

  if (!emailName || !emailName.trim() || !/^[a-zA-Z0-9._-]+$/.test(emailName)) {
    const error = new Error(
      "Email sinh viên không đúng định dạng. Vui lòng sử dụng email IUH theo mẫu MSSV.ten@student.iuh.edu.vn."
    );
    error.statusCode = 400;
    throw error;
  }

  return { normalizedCode, normalizedEmail };
};

/**
 * Kiểm tra mức độ hoàn thiện thông tin Profile của sinh viên
 * Đối chiếu dữ liệu thực tế trong User và Student model
 * Không chỉ dựa vào cờ isProfileCompleted
 */
export const checkStudentProfileCompleteness = (user, student) => {
  const missingFields = [];
  const missingFieldKeys = [];

  if (!user || !student) {
    return {
      isComplete: false,
      missingFields: [{ field: "profile", label: "Hồ sơ sinh viên" }],
      missingFieldKeys: ["profile"],
    };
  }

  // 1. Họ và tên: chuỗi không rỗng, không phải tên mặc định lúc tạo tài khoản
  const fullNameStr = user.fullName ? String(user.fullName).trim() : "";
  const codeVal = student.studentCode || user.code || "";
  const isDefaultName =
    !fullNameStr ||
    (codeVal && fullNameStr === `Sinh viên ${codeVal}`) ||
    (user.code && fullNameStr === `Sinh viên ${user.code}`);
  if (isDefaultName) {
    missingFields.push({ field: "fullName", label: "Họ và tên" });
    missingFieldKeys.push("fullName");
  }

  // 2. Email: chuỗi không rỗng, định dạng email hợp lệ
  const emailStr = user.email ? String(user.email).trim() : "";
  const isValidEmail = Boolean(emailStr && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailStr));
  if (!isValidEmail) {
    missingFields.push({ field: "email", label: "Địa chỉ Email" });
    missingFieldKeys.push("email");
  }

  // 3. Số điện thoại: chuỗi không rỗng, định dạng số điện thoại hợp lệ (8 - 20 số)
  const phoneStr = user.phone ? String(user.phone).trim() : "";
  const isValidPhone = Boolean(phoneStr && /^[0-9+\-\s()]{8,20}$/.test(phoneStr));
  if (!isValidPhone) {
    missingFields.push({ field: "phone", label: "Số điện thoại" });
    missingFieldKeys.push("phone");
  }

  // 4. Lớp danh nghĩa: chuỗi không rỗng, khác "Chưa cập nhật"
  const classStr = student.className ? String(student.className).trim() : "";
  const isValidClass = Boolean(classStr && classStr !== "Chưa cập nhật");
  if (!isValidClass) {
    missingFields.push({ field: "className", label: "Lớp danh nghĩa" });
    missingFieldKeys.push("className");
  }

  // 5. Điểm trung bình (GPA): là số trong khoảng 0.0 đến 4.0
  const gpaVal = student.gpa;
  const isValidGpa =
    gpaVal !== undefined &&
    gpaVal !== null &&
    !isNaN(Number(gpaVal)) &&
    Number(gpaVal) >= 0 &&
    Number(gpaVal) <= 4;
  if (!isValidGpa) {
    missingFields.push({ field: "gpa", label: "Điểm trung bình (GPA)" });
    missingFieldKeys.push("gpa");
  }

  // 6. Số tín chỉ tích lũy: là số nguyên >= 110 (theo quy định điều kiện tốt nghiệp/học vụ)
  const credVal = student.accumulatedCredits;
  const isValidCredits =
    credVal !== undefined &&
    credVal !== null &&
    !isNaN(Number(credVal)) &&
    Number.isInteger(Number(credVal)) &&
    Number(credVal) >= 110;
  if (!isValidCredits) {
    missingFields.push({ field: "accumulatedCredits", label: "Số tín chỉ tích lũy (yêu cầu >= 110)" });
    missingFieldKeys.push("accumulatedCredits");
  }

  // Profile hoàn thiện khi tất cả 6 trường bắt buộc đều có dữ liệu hợp lệ
  const isComplete = missingFields.length === 0;

  return {
    isComplete,
    missingFields,
    missingFieldKeys,
  };
};

// ====================
// Đăng ký tài khoản Sinh viên
// ====================

const register = async ({ studentCode, code, mssv, email }) => {
  const rawCode = String(studentCode || code || mssv || "");
  const rawEmail = String(email || "");

  // 1. Xác thực dữ liệu MSSV & Email IUH
  const { normalizedCode, normalizedEmail } = validateStudentRegistrationData(rawCode, rawEmail);

  // 2. Chống đăng ký đồng thời (Concurrency Lock)
  if (inFlightRegistrations.has(normalizedCode)) {
    const error = new Error("Yêu cầu đăng ký tài khoản cho MSSV này đang được xử lý. Vui lòng thử lại sau giây lát.");
    error.statusCode = 429;
    throw error;
  }

  inFlightRegistrations.add(normalizedCode);

  try {
    // 3. Kiểm tra trùng lặp tài khoản
    const existingStudent = await Student.findOne({ studentCode: normalizedCode });
    const existingUserCode = await User.findOne({ code: normalizedCode });

    if (existingStudent || existingUserCode) {
      // Trường hợp khôi phục: tài khoản đã tạo nhưng gửi email thất bại trước đó và chưa hoàn thiện hồ sơ
      if (
        existingStudent &&
        existingStudent.registrationEmailSent === false &&
        existingStudent.isProfileCompleted === false
      ) {
        const linkedUser = await User.findById(existingStudent.userId);
        if (linkedUser) {
          const newRandomPassword = generateRandomPassword(8);
          const newHashedPassword = await bcrypt.hash(newRandomPassword, 12);
          linkedUser.password = newHashedPassword;
          linkedUser.mustChangePassword = true;
          await linkedUser.save();

          const emailRes = await emailService.sendStudentRegistrationEmail({
            to: normalizedEmail,
            studentCode: normalizedCode,
            password: newRandomPassword,
          });

          if (!emailRes.success && !emailRes.simulated && !emailRes.disabled) {
            const error = new Error(
              "Tài khoản đã tồn tại nhưng gửi email thất bại. Vui lòng kiểm tra lại dịch vụ gửi thư hoặc liên hệ Quản trị viên."
            );
            error.statusCode = 500;
            throw error;
          }

          existingStudent.registrationEmailSent = true;
          await existingStudent.save();

          return {
            studentCode: normalizedCode,
            email: normalizedEmail,
            message: "Thông tin đăng nhập đã được gửi lại vào email sinh viên của bạn. Vui lòng kiểm tra hộp thư.",
          };
        }
      }

      const error = new Error(
        "MSSV này đã được đăng ký tài khoản. Vui lòng kiểm tra lại hoặc liên hệ quản trị viên nếu cần hỗ trợ."
      );
      error.statusCode = 409;
      throw error;
    }

    const existingEmail = await User.findOne({ email: normalizedEmail });
    if (existingEmail) {
      const error = new Error("Địa chỉ email này đã được sử dụng bởi tài khoản khác.");
      error.statusCode = 409;
      throw error;
    }

    // 4. Sinh mật khẩu ngẫu nhiên ban đầu 8 ký tự
    const randomPassword = generateRandomPassword(8);
    const hashedPassword = await bcrypt.hash(randomPassword, 12);

    // 5. Tạo người dùng User (chỉ dành cho vai trò STUDENT)
    const user = await User.create({
      fullName: `Sinh viên ${normalizedCode}`,
      email: normalizedEmail,
      code: normalizedCode,
      password: hashedPassword,
      role: "STUDENT",
      isActive: true,
      mustChangePassword: true,
    });

    let student = null;
    try {
      // 6. Tạo hồ sơ Sinh viên liên kết với User
      student = await Student.create({
        userId: user._id,
        studentCode: normalizedCode,
        className: "Chưa cập nhật",
        gpa: null,
        accumulatedCredits: null,
        prerequisiteCompleted: true,
        internshipRegistered: false,
        thesisRegistered: false,
        isProfileCompleted: false,
        registrationEmailSent: false,
        isActive: true,
      });
    } catch (createStudentError) {
      await User.findByIdAndDelete(user._id);
      throw createStudentError;
    }

    // 7. Gửi email thông tin tài khoản đến email sinh viên
    const emailResult = await emailService.sendStudentRegistrationEmail({
      to: normalizedEmail,
      studentCode: normalizedCode,
      password: randomPassword,
    });

    if (!emailResult.success && !emailResult.simulated && !emailResult.disabled) {
      // Đánh dấu gửi email thất bại để sinh viên có thể nhận lại thông tin đăng nhập mà không tạo tài khoản trùng
      student.registrationEmailSent = false;
      await student.save();

      const error = new Error(
        "Tài khoản đã được tạo nhưng hệ thống không thể gửi email thông tin đăng nhập do sự cố kết nối máy chủ gửi thư. Vui lòng thử gửi lại thông tin hoặc liên hệ Quản trị viên."
      );
      error.statusCode = 500;
      throw error;
    }

    student.registrationEmailSent = true;
    await student.save();

    return {
      userId: user._id,
      studentId: student._id,
      studentCode: normalizedCode,
      email: normalizedEmail,
      message:
        emailResult.disabled
          ? "Đăng ký tài khoản thành công! (Lưu ý: Hệ thống email hiện đang tạm tắt bởi Quản trị viên)."
          : "Đăng ký tài khoản thành công! Tên đăng nhập và mật khẩu khởi tạo đã được gửi đến email sinh viên của bạn.",
    };
  } finally {
    inFlightRegistrations.delete(normalizedCode);
  }
};

// ====================
// Gửi lại thông tin đăng nhập cho Sinh viên
// ====================

const resendRegistrationEmail = async ({ studentCode, email }) => {
  const { normalizedCode, normalizedEmail } = validateStudentRegistrationData(studentCode, email);

  const student = await Student.findOne({ studentCode: normalizedCode });
  if (!student) {
    const error = new Error("Không tìm thấy thông tin sinh viên với MSSV này");
    error.statusCode = 404;
    throw error;
  }

  const user = await User.findById(student.userId);
  if (!user || user.role !== "STUDENT") {
    const error = new Error("Tài khoản không hợp lệ");
    error.statusCode = 400;
    throw error;
  }

  if (user.email !== normalizedEmail) {
    const error = new Error("Email không trùng khớp với email sinh viên đã đăng ký");
    error.statusCode = 400;
    throw error;
  }

  if (student.isProfileCompleted) {
    const error = new Error("Tài khoản này đã hoàn thiện hồ sơ cá nhân. Vui lòng đăng nhập hoặc liên hệ Quản trị viên.");
    error.statusCode = 400;
    throw error;
  }

  // Sinh mật khẩu mới ngẫu nhiên và gửi qua email
  const newRandomPassword = generateRandomPassword(8);
  const hashedPassword = await bcrypt.hash(newRandomPassword, 12);
  user.password = hashedPassword;
  user.mustChangePassword = true;
  await user.save();

  const emailRes = await emailService.sendStudentRegistrationEmail({
    to: normalizedEmail,
    studentCode: normalizedCode,
    password: newRandomPassword,
  });

  if (!emailRes.success && !emailRes.simulated && !emailRes.disabled) {
    const error = new Error("Gửi email thất bại do lỗi hệ thống gửi thư. Vui lòng thử lại sau.");
    error.statusCode = 500;
    throw error;
  }

  student.registrationEmailSent = true;
  await student.save();

  return {
    studentCode: normalizedCode,
    email: normalizedEmail,
    message: "Thông tin đăng nhập mới đã được gửi thành công đến email của bạn.",
  };
};

// ====================
// Đăng nhập (Chỉ cho phép đăng nhập bằng mã tài khoản: MSSV, mã giảng viên, mã ADMIN, mã TBM)
// ====================

const login = async ({ accountCode, username, code, email, password, captchaId, captchaAnswer }) => {
  // 0. Bắt buộc xác thực CAPTCHA server-side trước khi kiểm tra tài khoản & mật khẩu
  captchaService.verifyCaptcha(captchaId, captchaAnswer);

  const rawIdentifier = (accountCode || username || code || email || "").trim();

  // 1. Nếu người dùng nhập Email thay vì mã tài khoản, từ chối đăng nhập và hiển thị thông báo
  const isEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawIdentifier) || rawIdentifier.includes("@");
  if (isEmailPattern) {
    const error = new Error("Mã đăng nhập không hợp lệ");
    error.statusCode = 400;
    throw error;
  }

  const loginIdentifier = rawIdentifier;

  if (!loginIdentifier || !password) {
    const error = new Error("Mã đăng nhập hoặc mật khẩu không chính xác.");
    error.statusCode = 401;
    throw error;
  }

  let user = null;
  let extraInfo = {};

  // 2. Xác định tài khoản dựa trên mã định danh tương ứng:
  // 2.1. Sinh viên: Đăng nhập bằng MSSV (studentCode trong hồ sơ Sinh viên)
  const student = await Student.findOne({ studentCode: loginIdentifier });
  if (student && student.userId) {
    user = await User.findById(student.userId);
  }

  // 2.2. Giảng viên / TBM: Đăng nhập bằng mã giảng viên (lecturerCode trong hồ sơ Giảng viên)
  if (!user) {
    const lecturer = await Lecturer.findOne({ lecturerCode: loginIdentifier });
    if (lecturer && lecturer.userId) {
      user = await User.findById(lecturer.userId);
      if (user) {
        extraInfo = {
          lecturerId: lecturer._id,
          lecturerCode: lecturer.lecturerCode,
          academicTitle: lecturer.academicTitle,
          permissions: lecturer.permissions || ["GVHD", "GVPB_KIN", "GVPB_HOIDONG"],
        };
      }
    }
  }

  // 2.3. ADMIN / TBM: Đăng nhập bằng mã tài khoản hệ thống (code trong User)
  if (!user) {
    user = await User.findOne({ code: loginIdentifier });
    if (user) {
      if (user.role === "LECTURER" || user.role === "TBM") {
        const lecturer = await Lecturer.findOne({ userId: user._id });
        if (lecturer) {
          extraInfo = {
            lecturerId: lecturer._id,
            lecturerCode: lecturer.lecturerCode,
            academicTitle: lecturer.academicTitle,
            permissions: lecturer.permissions || ["GVHD", "GVPB_KIN", "GVPB_HOIDONG"],
          };
        }
      }
    }
  }

  if (!user) {
    const error = new Error("Mã đăng nhập hoặc mật khẩu không chính xác.");
    error.statusCode = 401;
    throw error;
  }

  // 3. Kiểm tra mật khẩu bằng cơ chế bcrypt hiện tại
  const isPasswordValid = await bcrypt.compare(password, user.password);

  if (!isPasswordValid) {
    const error = new Error("Mã đăng nhập hoặc mật khẩu không chính xác.");
    error.statusCode = 401;
    throw error;
  }

  // 4. Kiểm tra trạng thái tài khoản và các điều kiện xác thực hiện có
  if (!user.isActive) {
    const msg =
      user.role === "LECTURER"
        ? "Tài khoản giảng viên đã bị vô hiệu hóa. Vui lòng liên hệ Trưởng Bộ Môn."
        : "Tài khoản đã bị vô hiệu hóa.";
    const error = new Error(msg);
    error.statusCode = 403;
    throw error;
  }

  // Gắn quyền đang kích hoạt từ collection Permission cho LECTURER / TBM
  if (user.role === "LECTURER" || user.role === "TBM") {
    const activePermDocs = await Permission.find({
      userId: user._id,
      isActive: true,
    }).select("permission");
    if (activePermDocs.length > 0) {
      extraInfo.permissions = activePermDocs.map((p) => p.permission);
    }
  }

  // Nếu là sinh viên: Kiểm tra mức độ hoàn thiện Profile thực tế trong database
  if (user.role === "STUDENT") {
    let studentDoc = student;
    if (!studentDoc) {
      studentDoc = await Student.findOne({ userId: user._id });
    }
    if (studentDoc) {
      const completeness = checkStudentProfileCompleteness(user, studentDoc);
      if (studentDoc.isProfileCompleted !== completeness.isComplete) {
        studentDoc.isProfileCompleted = completeness.isComplete;
        await studentDoc.save();
      }
      extraInfo = {
        studentId: studentDoc._id,
        studentCode: studentDoc.studentCode,
        className: studentDoc.className,
        isProfileCompleted: completeness.isComplete,
        missingFields: completeness.missingFields,
        missingFieldKeys: completeness.missingFieldKeys,
      };
    }
  }

  // 5. Cấp Access Token và Refresh Token
  const accessToken = generateAccessToken(user);
  const refreshToken = generateRefreshToken(user);

  // Lưu Refresh Token dạng hash SHA-256 vào database (BUG-009)
  user.refreshToken = hashRefreshToken(refreshToken);
  await user.save();

  // Thông tin user trả về client
  const userResponse = {
    ...user.toObject(),
    ...extraInfo,
  };

  delete userResponse.password;
  delete userResponse.refreshToken;

  return {
    user: userResponse,
    accessToken,
    refreshToken,
  };
};

// ====================
// Làm mới Access Token (có Rotation & kiểm tra hash SHA-256)
// ====================

const refreshAccessToken = async (refreshToken) => {
  if (!refreshToken) {
    const error = new Error("Refresh token không được cung cấp");
    error.statusCode = 401;
    throw error;
  }

  let payload;

  try {
    payload = verifyRefreshToken(refreshToken);
  } catch (error) {
    const newError = new Error("Refresh token không hợp lệ hoặc đã hết hạn");
    newError.statusCode = 401;
    throw newError;
  }

  const user = await User.findById(payload.userId);

  if (!user || !user.isActive) {
    const error = new Error("Tài khoản không tồn tại hoặc đã bị khóa");
    error.statusCode = 401;
    throw error;
  }

  // Kiểm tra Refresh Token có khớp token đang lưu trong DB không (hỗ trợ cả sha256 và phiên cũ chuyển tiếp)
  if (!verifyStoredRefreshToken(user.refreshToken, refreshToken)) {
    const error = new Error("Refresh token không hợp lệ hoặc đã bị thu hồi");
    error.statusCode = 401;
    throw error;
  }

  // Cấp Access Token mới và xoay vòng Refresh Token mới (Token Rotation)
  const newAccessToken = generateAccessToken(user);
  const newRefreshToken = generateRefreshToken(user);
  user.refreshToken = hashRefreshToken(newRefreshToken);
  await user.save();

  return {
    accessToken: newAccessToken,
    refreshToken: newRefreshToken,
  };
};

// ====================
// Đăng xuất
// ====================

const logout = async (userId) => {
  const user = await User.findById(userId);

  if (!user) {
    const error = new Error("Không tìm thấy tài khoản");

    error.statusCode = 404;

    throw error;
  }

  // Xóa Refresh Token
  user.refreshToken = null;

  await user.save();

  return true;
};

// ====================
// Lấy thông tin hồ sơ chi tiết theo vai trò
// ====================

const getProfile = async (userId) => {
  const user = await User.findById(userId).lean();
  if (!user) {
    const error = new Error("Không tìm thấy tài khoản");
    error.statusCode = 404;
    throw error;
  }

  delete user.password;
  delete user.refreshToken;

  let roleDetails = {};

  if (user.role === "STUDENT") {
    const student = await Student.findOne({ userId }).lean();
    if (student) {
      roleDetails.student = student;
      const completeness = checkStudentProfileCompleteness(user, student);
      user.isProfileCompleted = completeness.isComplete;
      roleDetails.student.isProfileCompleted = completeness.isComplete;
      roleDetails.profileCompleteness = completeness;

      const [internshipEligibility, thesisEligibility] = await Promise.all([
        checkInternshipEligibility(student._id),
        checkThesisEligibility(student._id),
      ]);
      roleDetails.internshipEligibility = internshipEligibility;
      roleDetails.thesisEligibility = thesisEligibility;
    }
  } else if (user.role === "LECTURER" || user.role === "TBM") {
    const lecturer = await Lecturer.findOne({ userId }).lean();
    if (lecturer) {
      const activeTheses = await Thesis.find({
        supervisorId: lecturer._id,
        status: {
          $in: [
            "PENDING_SUPERVISOR_APPROVAL",
            "PENDING_TBM_APPROVAL",
            "PENDING_SUPERVISOR_ACCEPTANCE",
            "APPROVED",
            "ASSIGNED_REVIEWERS",
            "IN_PROGRESS",
            "SUBMITTED",
            "GRADED",
          ],
        },
      }).select("secondStudentId");

      let currentSupervisedStudents = 0;
      activeTheses.forEach((t) => {
        currentSupervisedStudents += t.secondStudentId ? 2 : 1;
      });

      const maxSupervised =
        lecturer.maxSupervisedStudents !== undefined && lecturer.maxSupervisedStudents !== null
          ? lecturer.maxSupervisedStudents
          : (lecturer.maxStudents !== undefined && lecturer.maxStudents !== null ? lecturer.maxStudents : 10);

      roleDetails.lecturer = {
        ...lecturer,
        currentSupervisedStudents,
        maxSupervisedStudents: maxSupervised,
        maxStudents: maxSupervised,
        remainingQuota: Math.max(0, maxSupervised - currentSupervisedStudents),
      };
    }
  }

  return {
    user,
    ...roleDetails,
  };
};

// ====================
// Cập nhật hồ sơ (Chỉ cho phép: Email, Số điện thoại, Thông tin học vụ Sinh viên, Thông tin Giảng viên)
// ====================

const updateProfile = async (userId, updateData = {}) => {
  const user = await User.findById(userId);
  if (!user) {
    const error = new Error("Không tìm thấy tài khoản");
    error.statusCode = 404;
    throw error;
  }

  // 0. Bảo vệ dữ liệu và phân quyền đối với Sinh viên
  let student = null;
  if (user.role === "STUDENT") {
    student = await Student.findOne({ userId });
    if (!student) {
      const error = new Error("Không tìm thấy hồ sơ sinh viên tương ứng");
      error.statusCode = 404;
      throw error;
    }

    // 0.1. Bảo vệ tuyệt đối MSSV: từ chối mọi yêu cầu thay đổi MSSV từ Frontend / API / DevTools
    if (
      (updateData.studentCode !== undefined && String(updateData.studentCode).trim() !== student.studentCode) ||
      (updateData.code !== undefined && String(updateData.code).trim() !== user.code) ||
      (updateData.mssv !== undefined && String(updateData.mssv).trim() !== student.studentCode)
    ) {
      const error = new Error("Không được phép thay đổi Mã số sinh viên (MSSV)");
      error.statusCode = 400;
      throw error;
    }

    // 0.2. Cho phép cập nhật Họ và tên
    if (updateData.fullName !== undefined) {
      const fullNameVal = String(updateData.fullName).trim();
      if (!fullNameVal) {
        const error = new Error("Họ và tên sinh viên không được để trống");
        error.statusCode = 400;
        throw error;
      }
      user.fullName = fullNameVal;
    }
  }

  // 1. Xử lý email (Kiểm tra định dạng và trùng lặp nếu có cập nhật)
  if (updateData.email !== undefined) {
    const emailVal = updateData.email ? updateData.email.trim().toLowerCase() : "";

    // Sinh viên bắt buộc phải có email để phục vụ thông báo và đăng nhập
    if (user.role === "STUDENT" && !emailVal) {
      const error = new Error("Địa chỉ email không được để trống");
      error.statusCode = 400;
      throw error;
    }

    if (emailVal === "") {
      user.email = null;
    } else {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(emailVal)) {
        const error = new Error("Định dạng email không hợp lệ");
        error.statusCode = 400;
        throw error;
      }

      const existingUser = await User.findOne({
        email: emailVal,
        _id: { $ne: userId },
      });

      if (existingUser) {
        const error = new Error("Email đã được sử dụng bởi tài khoản khác.");
        error.statusCode = 400;
        throw error;
      }

      user.email = emailVal;
    }
  }

  // 2. Xử lý số điện thoại (Kiểm tra định dạng)
  if (updateData.phone !== undefined) {
    const phoneVal = updateData.phone ? updateData.phone.trim() : "";
    if (phoneVal === "") {
      user.phone = null;
    } else {
      const phoneRegex = /^[0-9+\-\s()]{8,20}$/;
      if (!phoneRegex.test(phoneVal)) {
        const error = new Error("Số điện thoại không hợp lệ (từ 8-20 ký tự số)");
        error.statusCode = 400;
        throw error;
      }
      user.phone = phoneVal;
    }
  }

  await user.save();

  // 3. Xử lý hồ sơ sinh viên (Cho phép sinh viên chỉnh sửa: Lớp danh nghĩa, GPA, Tín chỉ tích lũy)
  if (user.role === "STUDENT" && student) {
    // 3.1. Lớp danh nghĩa (className)
    if (updateData.className !== undefined) {
      const classNameVal = updateData.className ? String(updateData.className).trim() : "";
      if (!classNameVal) {
        const error = new Error("Lớp danh nghĩa không được để trống");
        error.statusCode = 400;
        throw error;
      }
      student.className = classNameVal;
    }

    // 3.2. Điểm trung bình (GPA: 0.0 đến 4.0)
    if (updateData.gpa !== undefined) {
      if (updateData.gpa === null || updateData.gpa === "") {
        student.gpa = null;
      } else {
        const gpaNum = Number(updateData.gpa);
        if (isNaN(gpaNum) || gpaNum < 0 || gpaNum > 4) {
          const error = new Error("Điểm trung bình (GPA) phải từ 0 đến 4.0");
          error.statusCode = 400;
          throw error;
        }
        student.gpa = Math.round(gpaNum * 100) / 100;
      }
    }

    // 3.3. Tín chỉ tích lũy (accumulatedCredits: số nguyên >= 110)
    if (updateData.accumulatedCredits !== undefined) {
      if (updateData.accumulatedCredits === null || updateData.accumulatedCredits === "") {
        student.accumulatedCredits = null;
      } else {
        const credNum = Number(updateData.accumulatedCredits);
        if (isNaN(credNum) || !Number.isInteger(credNum) || credNum < 110) {
          const error = new Error("Số tín chỉ tích lũy phải là số nguyên từ 110 trở lên");
          error.statusCode = 400;
          throw error;
        }
        student.accumulatedCredits = credNum;
      }
    }

    // 3.4. Kiểm tra và cập nhật trạng thái hoàn thiện hồ sơ sinh viên
    const completeness = checkStudentProfileCompleteness(user, student);
    student.isProfileCompleted = completeness.isComplete;

    // Bảo toàn các trường quản trị và chỉ đọc:
    // studentCode, prerequisiteCompleted, internshipRegistered, thesisRegistered, isActive
    await student.save();
  }

  // 4. Cập nhật giới hạn số lượng sinh viên hướng dẫn của giảng viên
  if (user.role === "LECTURER" || user.role === "TBM") {
    const lecturer = await Lecturer.findOne({ userId });
    if (lecturer) {
      const newMax = updateData.maxSupervisedStudents !== undefined ? updateData.maxSupervisedStudents : updateData.maxStudents;
      if (newMax !== undefined) {
        const numLimit = Number(newMax);
        if (isNaN(numLimit) || numLimit < 1) {
          const error = new Error("Số lượng sinh viên hướng dẫn tối đa phải là số nguyên dương lớn hơn 0");
          error.statusCode = 400;
          throw error;
        }

        const activeTheses = await Thesis.find({
          supervisorId: lecturer._id,
          status: {
            $in: [
              "PENDING_SUPERVISOR_APPROVAL",
              "PENDING_TBM_APPROVAL",
              "PENDING_SUPERVISOR_ACCEPTANCE",
              "APPROVED",
              "ASSIGNED_REVIEWERS",
              "IN_PROGRESS",
              "SUBMITTED",
              "GRADED",
            ],
          },
        }).select("secondStudentId");

        let currentSupervisedStudents = 0;
        activeTheses.forEach((t) => {
          currentSupervisedStudents += t.secondStudentId ? 2 : 1;
        });

        if (numLimit < currentSupervisedStudents) {
          const error = new Error("Không thể đặt số lượng thấp hơn số sinh viên đang được hướng dẫn.");
          error.statusCode = 400;
          throw error;
        }

        lecturer.maxSupervisedStudents = numLimit;
        lecturer.maxStudents = numLimit;
        await lecturer.save();
      }
    }
  }

  return await getProfile(userId);
};

// ====================
// Đổi mật khẩu (Chức năng bảo mật)
// ====================

const changePassword = async (userId, { currentPassword, newPassword, confirmPassword }) => {
  if (!currentPassword) {
    const error = new Error("Vui lòng nhập mật khẩu hiện tại");
    error.statusCode = 400;
    throw error;
  }

  if (!newPassword || newPassword.length < 6) {
    const error = new Error("Mật khẩu mới phải có ít nhất 6 ký tự");
    error.statusCode = 400;
    throw error;
  }

  if (newPassword !== confirmPassword) {
    const error = new Error("Xác nhận mật khẩu mới không khớp");
    error.statusCode = 400;
    throw error;
  }

  const user = await User.findById(userId);
  if (!user) {
    const error = new Error("Không tìm thấy tài khoản");
    error.statusCode = 404;
    throw error;
  }

  const isCurrentValid = await bcrypt.compare(currentPassword, user.password);
  if (!isCurrentValid) {
    const error = new Error("Mật khẩu hiện tại không chính xác");
    error.statusCode = 400;
    throw error;
  }

  user.password = await bcrypt.hash(newPassword, 12);
  user.mustChangePassword = false;
  user.refreshToken = null; // Invalidate other sessions
  await user.save();

  return true;
};

/**
 * Ghi nhận sinh viên chọn "Để sau" khi được khuyến nghị đổi mật khẩu
 * Chỉ áp dụng cho tài khoản STUDENT và không bắt buộc đổi mật khẩu
 */
const dismissPasswordReminder = async (userId) => {
  const user = await User.findById(userId);
  if (!user) {
    const error = new Error("Không tìm thấy tài khoản");
    error.statusCode = 404;
    throw error;
  }

  // Tắt cờ mustChangePassword khi sinh viên chọn "Để sau" để không tiếp tục lặp lại thông báo
  user.mustChangePassword = false;
  await user.save();

  return { success: true, message: "Đã ghi nhận lựa chọn để sau." };
};

// ====================
// Xem thông tin hồ sơ công khai của người dùng
// ====================

const getPublicUserProfile = async (targetId) => {
  if (!targetId) {
    const error = new Error("ID người dùng không hợp lệ");
    error.statusCode = 400;
    throw error;
  }

  // 1. Tìm theo User._id
  let user = null;
  let student = null;
  let lecturer = null;

  try {
    user = await User.findById(targetId)
      .select("fullName email avatar phone role isActive createdAt")
      .lean();
  } catch {
    // Có thể không phải là User ObjectId trực tiếp
  }

  // 2. Nếu không tìm thấy theo User ID, kiểm tra targetId là Student._id, Lecturer._id hoặc Company._id
  if (!user) {
    try {
      student = await Student.findById(targetId)
        .populate("userId", "fullName email avatar phone role isActive createdAt")
        .lean();
      if (student && student.userId) {
        user = student.userId;
      }
    } catch {}
  }

  if (!user) {
    try {
      lecturer = await Lecturer.findById(targetId)
        .populate("userId", "fullName email avatar phone role isActive createdAt")
        .lean();
      if (lecturer && lecturer.userId) {
        user = lecturer.userId;
      }
    } catch {}
  }

  if (!user) {
    const error = new Error("Không tìm thấy người dùng");
    error.statusCode = 404;
    throw error;
  }

  const userId = user._id;

  // Nạp thông tin chi tiết sinh viên / giảng viên nếu chưa có
  if (user.role === "STUDENT" && !student) {
    student = await Student.findOne({ userId })
      .select("studentCode class faculty gpa accumulatedCredits")
      .lean();
  } else if ((user.role === "LECTURER" || user.role === "TBM") && !lecturer) {
    lecturer = await Lecturer.findOne({ userId })
      .select("lecturerCode academicTitle department specialization permissions")
      .lean();
  }

  return {
    user: {
      _id: user._id,
      fullName: user.fullName,
      email: user.email,
      avatar: user.avatar || null,
      role: user.role,
      isActive: user.isActive,
      emailNotificationEnabled: Boolean(user.emailNotificationEnabled),
      emailThesisEnabled: Boolean(user.emailThesisEnabled),
      emailNewsEnabled: Boolean(user.emailNewsEnabled),
    },
    lecturer: lecturer
      ? {
          academicTitle: lecturer.academicTitle || null,
        }
      : null,
  };
};

// ====================
// Xuất dữ liệu
// ====================

export default {
  register,
  resendRegistrationEmail,
  login,
  refreshAccessToken,
  logout,
  getProfile,
  getPublicUserProfile,
  updateProfile,
  changePassword,
  dismissPasswordReminder,
  checkStudentProfileCompleteness,
};
