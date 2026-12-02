import bcrypt from "bcryptjs";
import Student from "../models/Student.js";
import User from "../models/User.js";
import Internship from "../models/Internship.js";
import Thesis from "../models/Thesis.js";
import AppError from "../utils/AppError.js";
import { escapeRegex } from "../utils/regexUtils.js";
import { resolveTargetTerm, termFilter } from "../utils/termGuard.js";
import { generateSecurePassword } from "../utils/passwordGenerator.js";
import emailService from "./emailService.js";
import emailSettingService from "./emailSettingService.js";

// ====================
// Lấy danh sách sinh viên kèm tìm kiếm, lọc và phân trang
// ====================
const getAllStudents = async ({
  page = 1,
  limit = 10,
  search = "",
  className = "",
  prerequisiteCompleted,
  internshipRegistered,
  thesisRegistered,
  academicTermId = null,
}) => {
  const scope = await resolveTargetTerm(academicTermId, { allowAll: true });
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.max(1, parseInt(limit, 10) || 10);
  const skip = (pageNum - 1) * limitNum;

  // Tính tập sinh viên thực sự đã đăng ký TTDN / KLTN trong học kỳ đang chọn
  const [termInternships, termTheses] = await Promise.all([
    Internship.find({
      ...termFilter(scope),
      status: { $nin: ["REJECTED", "CANCELLED"] },
    })
      .select("studentId secondStudentId")
      .lean(),
    Thesis.find({
      ...termFilter(scope),
      status: { $nin: ["REJECTED", "CANCELLED"] },
    })
      .select("studentId secondStudentId")
      .lean(),
  ]);

  const internStudentIdSet = new Set();
  termInternships.forEach((i) => {
    if (i.studentId) internStudentIdSet.add(String(i.studentId));
    if (i.secondStudentId) internStudentIdSet.add(String(i.secondStudentId));
  });

  const thesisStudentIdSet = new Set();
  termTheses.forEach((t) => {
    if (t.studentId) thesisStudentIdSet.add(String(t.studentId));
    if (t.secondStudentId) thesisStudentIdSet.add(String(t.secondStudentId));
  });

  // Xây dựng câu truy vấn lọc sinh viên
  const studentQuery = {};
  const andConditions = [];

  if (className) {
    studentQuery.className = className.trim();
  }

  if (prerequisiteCompleted !== undefined && prerequisiteCompleted !== "") {
    studentQuery.prerequisiteCompleted = prerequisiteCompleted === "true" || prerequisiteCompleted === true;
  }

  if (internshipRegistered !== undefined && internshipRegistered !== "") {
    const isReg = internshipRegistered === "true" || internshipRegistered === true;
    const ids = Array.from(internStudentIdSet);
    andConditions.push(isReg ? { _id: { $in: ids } } : { _id: { $nin: ids } });
  }

  if (thesisRegistered !== undefined && thesisRegistered !== "") {
    const isReg = thesisRegistered === "true" || thesisRegistered === true;
    const ids = Array.from(thesisStudentIdSet);
    andConditions.push(isReg ? { _id: { $in: ids } } : { _id: { $nin: ids } });
  }

  if (andConditions.length > 0) {
    studentQuery.$and = andConditions;
  }

  // Tìm kiếm theo MSSV, Lớp hoặc Người dùng (họ tên, email)
  if (typeof search === "string" && search.trim() !== "") {
    const searchRegex = new RegExp(escapeRegex(search.trim()), "i");

    // Tìm các tài khoản người dùng khớp trước
    const matchedUsers = await User.find({
      role: "STUDENT",
      $or: [{ fullName: searchRegex }, { email: searchRegex }],
    }).select("_id");

    const matchedUserIds = matchedUsers.map((u) => u._id);

    studentQuery.$or = [
      { studentCode: searchRegex },
      { className: searchRegex },
      { userId: { $in: matchedUserIds } },
    ];
  }

  const [rawStudents, total] = await Promise.all([
    Student.find(studentQuery)
      .populate({
        path: "userId",
        select: "fullName email phone isActive createdAt",
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean(),
    Student.countDocuments(studentQuery),
  ]);

  const students = rawStudents.map((s) => ({
    ...s,
    internshipRegistered: internStudentIdSet.has(String(s._id)),
    thesisRegistered: thesisStudentIdSet.has(String(s._id)),
  }));

  const totalPages = Math.ceil(total / limitNum) || 1;

  // Lấy danh sách các lớp để hiển thị trong bộ lọc
  const availableClasses = await Student.distinct("className");

  return {
    students,
    availableClasses,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages,
      hasNextPage: pageNum < totalPages,
      hasPrevPage: pageNum > 1,
    },
  };
};

// ====================
// Lấy thông tin sinh viên theo ID (theo học kỳ đang chọn)
// ====================
const getStudentById = async (id, academicTermId = null) => {
  const scope = await resolveTargetTerm(academicTermId, { allowAll: true });
  const student = await Student.findById(id).populate({
    path: "userId",
    select: "fullName email phone isActive createdAt updatedAt",
  });

  if (!student) {
    throw new AppError("Không tìm thấy sinh viên", 404);
  }

  // Lấy tóm tắt hồ sơ thực tập và khóa luận trong học kỳ đang chọn
  const [internship, thesis] = await Promise.all([
    Internship.findOne({
      $or: [{ studentId: student._id }, { secondStudentId: student._id }],
      status: { $nin: ["REJECTED", "CANCELLED"] },
      ...termFilter(scope),
    })
      .populate("companyId", "name code")
      .populate("lecturerId", "lecturerCode")
      .lean(),
    Thesis.findOne({
      $or: [{ studentId: student._id }, { secondStudentId: student._id }],
      status: { $nin: ["REJECTED", "CANCELLED"] },
      ...termFilter(scope),
    })
      .populate("supervisorId", "lecturerCode")
      .lean(),
  ]);

  return {
    ...student.toObject(),
    internshipRegistered: Boolean(internship),
    thesisRegistered: Boolean(thesis),
    internshipDetails: internship || null,
    thesisDetails: thesis || null,
  };
};

// ====================
// Tạo sinh viên và tài khoản User
// ====================
const createStudent = async ({
  fullName,
  email,
  password,
  phone,
  studentCode,
  className,
  gpa = 0,
  accumulatedCredits = 0,
  prerequisiteCompleted = false,
}) => {
  if (!fullName || !email || !studentCode) {
    throw new AppError("Vui lòng điền đầy đủ thông tin bắt buộc (Họ tên, Email, MSSV)", 400);
  }

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedCode = studentCode.trim();
  const finalClassName = className && typeof className === "string" && className.trim() ? className.trim() : "Chưa cập nhật";

  // Kiểm tra tính duy nhất của email
  const existingUser = await User.findOne({ email: normalizedEmail });
  if (existingUser) {
    throw new AppError("Email này đã được sử dụng trong hệ thống", 409);
  }

  // Kiểm tra tính duy nhất của mã sinh viên
  const existingStudent = await Student.findOne({ studentCode: normalizedCode });
  if (existingStudent) {
    throw new AppError("Mã sinh viên (MSSV) này đã tồn tại", 409);
  }

  // Mật khẩu khởi tạo (nếu không nhập hoặc rỗng, sinh mật khẩu ngẫu nhiên an toàn 8 ký tự)
  let plainPassword;
  if (password && typeof password === "string" && password.trim().length > 0) {
    if (password.trim().length < 6) {
      throw new AppError("Mật khẩu phải có ít nhất 6 ký tự", 400);
    }
    plainPassword = password.trim();
  } else {
    plainPassword = generateSecurePassword(8);
  }

  // Băm mật khẩu (Hash password bằng bcrypt cost 12)
  const hashedPassword = await bcrypt.hash(plainPassword, 12);

  // Tạo tài khoản người dùng User (bắt buộc đổi mật khẩu ở lần đầu đăng nhập)
  const user = await User.create({
    fullName: fullName.trim(),
    code: normalizedCode,
    email: normalizedEmail,
    password: hashedPassword,
    phone: phone ? phone.trim() : null,
    role: "STUDENT",
    mustChangePassword: true,
    isActive: true,
  });

  // Tạo hồ sơ sinh viên
  try {
    const student = await Student.create({
      userId: user._id,
      studentCode: normalizedCode,
      className: finalClassName,
      gpa: Number(gpa) || 0,
      accumulatedCredits: Number(accumulatedCredits) || 0,
      prerequisiteCompleted: Boolean(prerequisiteCompleted),
      internshipRegistered: false,
      thesisRegistered: false,
      isActive: true,
    });

    const populatedStudent = await Student.findById(student._id).populate({
      path: "userId",
      select: "fullName email phone isActive",
    });

    // Gửi email thông tin tài khoản qua SMTP (lỗi SMTP hoặc tắt cấu hình không làm hủy tài khoản)
    let emailSent = false;
    let emailDisabled = false;
    let emailError = null;

    const canSendEmail = await emailSettingService.isEmailTypeEnabled("createStudent");
    if (!canSendEmail) {
      emailDisabled = true;
      emailError = "Tính năng gửi email khi tạo sinh viên đã bị tạm tắt trong Cấu hình Email hệ thống.";
    } else {
      try {
        const emailResult = await emailService.sendAccountCreationEmail({
          to: normalizedEmail,
          recipientName: user.fullName,
          studentCode: normalizedCode,
          className: finalClassName,
          password: plainPassword,
          role: "STUDENT",
        });

        if (emailResult && emailResult.success) {
          emailSent = true;
        } else {
          emailSent = false;
          emailError = emailResult?.error || "Máy chủ SMTP không tiếp nhận email";
        }
      } catch (mailErr) {
        emailSent = false;
        emailError = mailErr.message || "Lỗi máy chủ email khi gửi qua SMTP";
      }
    }

    return {
      ...populatedStudent.toObject(),
      initialPassword: plainPassword,
      emailSent,
      emailDisabled,
      emailError,
    };
  } catch (error) {
    // Hoàn tác tạo User nếu tạo hồ sơ sinh viên thất bại
    await User.findByIdAndDelete(user._id);
    throw error;
  }
};

// ====================
// Cập nhật thông tin Sinh viên & Tài khoản User
// ====================
const updateStudent = async (id, updateData) => {
  const student = await Student.findById(id);
  if (!student) {
    throw new AppError("Không tìm thấy sinh viên", 404);
  }

  const user = await User.findById(student.userId);
  if (!user) {
    throw new AppError("Không tìm thấy tài khoản liên kết của sinh viên", 404);
  }

  const {
    fullName,
    email,
    phone,
    studentCode,
    className,
    gpa,
    accumulatedCredits,
    prerequisiteCompleted,
    internshipRegistered,
    thesisRegistered,
    isActive,
  } = updateData;

  // Kiểm tra email nếu có thay đổi
  if (email && email.trim().toLowerCase() !== user.email) {
    const existingUser = await User.findOne({
      email: email.trim().toLowerCase(),
      _id: { $ne: user._id },
    });
    if (existingUser) {
      throw new AppError("Email này đã được sử dụng bởi tài khoản khác", 409);
    }
    user.email = email.trim().toLowerCase();
  }

  // Kiểm tra mã sinh viên nếu có thay đổi
  if (studentCode && studentCode.trim() !== student.studentCode) {
    const existingStudent = await Student.findOne({
      studentCode: studentCode.trim(),
      _id: { $ne: student._id },
    });
    if (existingStudent) {
      throw new AppError("Mã sinh viên (MSSV) này đã được sử dụng", 409);
    }
    student.studentCode = studentCode.trim();
  }

  // Cập nhật các trường thông tin User
  // Cập nhật các trường thông tin User
  if (fullName !== undefined) user.fullName = fullName.trim();
  if (phone !== undefined) user.phone = phone ? phone.trim() : null;
  if (isActive !== undefined) {
    const activeBool = Boolean(isActive);
    user.isActive = activeBool;
    student.isActive = activeBool;
    if (!activeBool) {
      user.refreshToken = null;
    }
  }
  await user.save();

  // Cập nhật các trường thông tin Sinh viên
  if (className !== undefined) student.className = className.trim();
  if (gpa !== undefined) student.gpa = Math.min(4, Math.max(0, Number(gpa)));
  if (accumulatedCredits !== undefined) student.accumulatedCredits = Math.max(0, Number(accumulatedCredits));
  if (prerequisiteCompleted !== undefined) student.prerequisiteCompleted = Boolean(prerequisiteCompleted);
  if (internshipRegistered !== undefined) student.internshipRegistered = Boolean(internshipRegistered);
  if (thesisRegistered !== undefined) student.thesisRegistered = Boolean(thesisRegistered);

  await student.save();

  return await Student.findById(student._id).populate({
    path: "userId",
    select: "fullName email phone isActive",
  });
};

// ====================
// Khóa tài khoản sinh viên (Xóa mềm, không xóa vật lý)
// ====================
const deleteStudent = async (id) => {
  const student = await Student.findById(id);
  if (!student) {
    throw new AppError("Không tìm thấy sinh viên", 404);
  }

  const user = await User.findById(student.userId);
  if (user) {
    user.isActive = false;
    user.refreshToken = null;
    await user.save();
  }

  student.isActive = false;
  await student.save();

  return { message: "Vô hiệu hóa sinh viên thành công" };
};

// ====================
// Bật/tắt trạng thái hoạt động của sinh viên
// ====================
const toggleStudentActive = async (id, isActive) => {
  const student = await Student.findById(id);
  if (!student) {
    throw new AppError("Không tìm thấy sinh viên", 404);
  }

  const user = await User.findById(student.userId);
  if (!user) {
    throw new AppError("Không tìm thấy tài khoản liên kết của sinh viên", 404);
  }

  const activeState = Boolean(isActive);
  student.isActive = activeState;
  user.isActive = activeState;
  if (!activeState) {
    user.refreshToken = null;
  }

  await Promise.all([student.save(), user.save()]);

  return await Student.findById(student._id).populate({
    path: "userId",
    select: "fullName email phone isActive",
  });
};

// ====================
// Đặt lại mật khẩu sinh viên về mặc định 1111 (Đã băm)
// ====================
const resetStudentPassword = async (id) => {
  const student = await Student.findById(id);
  if (!student) {
    throw new AppError("Không tìm thấy sinh viên", 404);
  }

  const user = await User.findById(student.userId);
  if (!user) {
    throw new AppError("Không tìm thấy tài khoản liên kết của sinh viên", 404);
  }

  // Băm mật khẩu mặc định 1111
  const hashedPassword = await bcrypt.hash("1111", 12);
  user.password = hashedPassword;
  user.mustChangePassword = true;
  await user.save();

  return {
    message: `Đặt lại mật khẩu cho sinh viên ${user.fullName} (${student.studentCode}) thành công`,
    studentCode: student.studentCode,
  };
};

export default {
  getAllStudents,
  getStudentById,
  createStudent,
  updateStudent,
  deleteStudent,
  toggleStudentActive,
  resetStudentPassword,
};
