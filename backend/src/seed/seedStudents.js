import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import bcrypt from "bcryptjs";
import connectDatabase from "../config/database.js";
import User from "../models/User.js";
import Student from "../models/Student.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config();

const removeVietnameseTones = (str = "") =>
  String(str)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");

const buildStudentEmail = (fullName, studentCode) => {
  const normalizedName = removeVietnameseTones(fullName)
    .trim()
    .replace(/\s+/g, "")
    .toLowerCase();
  return `${normalizedName}.${studentCode}.student@iuhmail.com`;
};

const sampleStudents = [
  { studentCode: "20011491", fullName: "Võ Đăng Phát", className: "DHCNTT17A" },
  { studentCode: "20124481", fullName: "Nguyễn Tấn Lợi", className: "DHCNTT17A" },
  { studentCode: "23001921", fullName: "Phạm Duy Nhân", className: "DHCNTT17A" },
  { studentCode: "21000701", fullName: "Nguyễn Xuân Lộc", className: "DHCNTT17A" },
  { studentCode: "20117431", fullName: "Vũ Hoàng Hải", className: "DHCNTT17A" },
  { studentCode: "23001471", fullName: "Thạch Quốc Lâm", className: "DHCNTT17A" },
  { studentCode: "23000651", fullName: "Đặng Long Thiên", className: "DHCNTT17A" },
  { studentCode: "23000761", fullName: "Trịnh Tất Thành", className: "DHCNTT17A" },
  { studentCode: "21143011", fullName: "Vũ Hoàng Phát", className: "DHCNTT17A" },
  { studentCode: "19454721", fullName: "Trương Huỳnh Hào", className: "DHCNTT17A" },
  { studentCode: "23000431", fullName: "Vũ Trọng Phúc", className: "DHCNTT17A" },
  { studentCode: "21142481", fullName: "Huỳnh Nhật Tuấn", className: "DHCNTT17A" },
  { studentCode: "20056601", fullName: "Nguyễn Văn Nguyên", className: "DHCNTT17A" },
  { studentCode: "20113851", fullName: "Tào Văn Mạnh", className: "DHCNTT17A" },
  { studentCode: "20160742", fullName: "Nhan Minh Kha", className: "DHCNTT17A" },
  { studentCode: "20103631", fullName: "Lê Ngọc Vương", className: "DHCNTT17A" },
  { studentCode: "20043281", fullName: "Lê Phúc Thịnh", className: "DHCNTT17A" },
  { studentCode: "23000641", fullName: "Hồ Thanh Dương", className: "DHCNTT17A" },
  { studentCode: "23001151", fullName: "Phan Nguyễn Quốc Huy", className: "DHCNTT17A" },
  { studentCode: "20049221", fullName: "Lê Trung Kiên", className: "DHCNTT17A" },
  { studentCode: "19502051", fullName: "Hoàng Duy Hậu", className: "DHCNTT17A" },
  { studentCode: "21138691", fullName: "Trần Thị Ánh Minh", className: "DHCNTT17A" },
  { studentCode: "21003871", fullName: "Mã Đức Thanh Trường", className: "DHCNTT17A" },
  { studentCode: "20064531", fullName: "Nguyễn Tuấn Nghĩa", className: "DHCNTT17A" },
  { studentCode: "20042791", fullName: "Trần Vĩnh Phát", className: "DHCNTT17A" },
  { studentCode: "23739571", fullName: "Trần Đức Thắng", className: "DHCNTT17A" },
  { studentCode: "20041001", fullName: "Trần Gia Hảo", className: "DHCNTT17A" },
  { studentCode: "20057391", fullName: "Lê Quang Huy", className: "DHCNTT17A" },
  { studentCode: "20065131", fullName: "Nguyễn Đình Phong", className: "DHCNTT17A" },
  { studentCode: "20104301", fullName: "Nguyễn Hà Thanh Tú", className: "DHCNTT17A" },
  { studentCode: "17049461", fullName: "Lê Đức Huy", className: "DHCNTT17A" },
  { studentCode: "23001271", fullName: "Trương Công Tấn Nam", className: "DHCNTT17A" },
  { studentCode: "21111971", fullName: "Nguyễn Thị Thanh An", className: "DHCNTT17A" },
  { studentCode: "20069701", fullName: "Trương Hải Đăng", className: "DHCNTT17A" },
  { studentCode: "21047321", fullName: "Nguyễn Trường Duy", className: "DHCNTT17A" },
  { studentCode: "21000614", fullName: "Lê Hải Ngọc", className: "DHCNTT17A" },
  { studentCode: "23001711", fullName: "Đặng Thanh Sang", className: "DHCNTT17A" },
  { studentCode: "20069461", fullName: "Vũ Trọng Trường", className: "DHCNTT17A" },
  { studentCode: "21118311", fullName: "Trần Thế Đông", className: "DHCNTT17A" },
  { studentCode: "20124621", fullName: "Nguyễn Quân", className: "DHCNTT17A" },
  { studentCode: "21000975", fullName: "Ôn Thành Đạt", className: "DHCNTT17A" },
  { studentCode: "21033521", fullName: "Đỗ Khánh Thành", className: "DHCNTT17A" },
  { studentCode: "21119221", fullName: "Huỳnh Ngọc Duy", className: "DHCNTT17A" },
  { studentCode: "23000791", fullName: "Nguyễn Văn Quân", className: "DHCNTT17A" },
  { studentCode: "23000441", fullName: "Trần Huỳnh Trung Tính", className: "DHCNTT17A" },
  { studentCode: "20048521", fullName: "Nguyễn Cao Anh Quân", className: "DHCNTT17A" },
  { studentCode: "20123891", fullName: "Trần Gia Bảo", className: "DHCNTT17A" },
  { studentCode: "23000671", fullName: "Trần Quốc Bảo", className: "DHCNTT17A" },
  { studentCode: "23001121", fullName: "Trần Thị Trúc Trinh", className: "DHCNTT17A" },
  { studentCode: "21099791", fullName: "Nguyễn Hữu Cường", className: "DHCNTT17A" },
  { studentCode: "23002911", fullName: "Nguyễn Mậu Hưng", className: "DHCNTT17A" },
  { studentCode: "23001771", fullName: "Huỳnh Văn Hiếu", className: "DHCNTT17A" },
  { studentCode: "21143021", fullName: "Võ Minh Đức", className: "DHCNTT17A" },
  { studentCode: "20052971", fullName: "Lê Trung Hậu", className: "DHCNTT17A" },
  { studentCode: "20116671", fullName: "Nguyễn Ngọc Thanh", className: "DHCNTT17A" },
  { studentCode: "20102461", fullName: "Huỳnh Quốc Việt", className: "DHCNTT17A" },
  { studentCode: "20122961", fullName: "Nguyễn Thị Thanh Tú", className: "DHCNTT17A" },
  { studentCode: "20040041", fullName: "Đào Thanh Tường", className: "DHCNTT17A" },
  { studentCode: "23001321", fullName: "Nguyễn Chí Hiếu", className: "DHCNTT17B" },
  { studentCode: "23000481", fullName: "Nguyễn Thanh Tâm", className: "DHCNTT17B" },
  { studentCode: "20081151", fullName: "Nguyễn Thành Trung", className: "DHCNTT17B" },
  { studentCode: "19483111", fullName: "Đào Quang Long", className: "DHCNTT17B" },
  { studentCode: "21132771", fullName: "Nguyễn Đình Đức", className: "DHCNTT17B" },
  { studentCode: "21004505", fullName: "Phan Hồ Như Trọng", className: "DHCNTT17B" },
  { studentCode: "20032461", fullName: "Vưu Trí Tấn", className: "DHCNTT17B" },
  { studentCode: "20040801", fullName: "Nguyễn Tấn Cường", className: "DHCNTT17B" },
  { studentCode: "21029561", fullName: "Đỗ Võ Thành An", className: "DHCNTT17B" },
  { studentCode: "20043521", fullName: "Nguyễn Hậu Duệ", className: "DHCNTT17B" },
  { studentCode: "20054401", fullName: "Bùi Huy Vũ", className: "DHCNTT17B" },
  { studentCode: "20059061", fullName: "Trần Thanh Phong", className: "DHCNTT17B" },
  { studentCode: "20065601", fullName: "Ngô Văn Nguyên", className: "DHCNTT17B" },
  { studentCode: "23003091", fullName: "Phạm Lê Huy", className: "DHCNTT17B" },
  { studentCode: "21002875", fullName: "Lê Vân Huyền", className: "DHCNTT17B" },
  { studentCode: "20116461", fullName: "Lê Thành Đạt", className: "DHCNTT17B" },
  { studentCode: "21119881", fullName: "Hoàng Kim Thịnh", className: "DHCNTT17B" },
  { studentCode: "21097781", fullName: "Nguyễn Vũ Gia Huân", className: "DHCNTT17B" },
  { studentCode: "20050801", fullName: "Nguyễn Thị Bích Ngân", className: "DHCNTT17B" },
  { studentCode: "21091371", fullName: "Tai Sềnh Vẩy", className: "DHCNTT17B" },
  { studentCode: "25000321", fullName: "Phùng Hồ Văn Hoài", className: "DHCNTT17B" },
];

const seedStudents = async () => {
  let createdStudentsCount = 0;
  let skippedStudentsCount = 0;
  let errorsCount = 0;

  try {
    await connectDatabase();
    console.log("==========================================");
    console.log("🚀 KẾT NỐI MONGODB THÀNH CÔNG");
    console.log("==========================================\n");

    const DEFAULT_STUDENT_PASSWORD = "11111111";
    const studentPasswordHash = await bcrypt.hash(DEFAULT_STUDENT_PASSWORD, 12);

    console.log(`=== SEED SINH VIÊN (${sampleStudents.length} SINH VIÊN MẪU) ===`);

    for (const stuData of sampleStudents) {
      try {
        const email = buildStudentEmail(stuData.fullName, stuData.studentCode);

        let existingUser = await User.findOne({
          $or: [{ code: stuData.studentCode }, { email }],
        });

        if (!existingUser) {
          existingUser = await User.create({
            fullName: stuData.fullName,
            code: stuData.studentCode,
            email,
            password: studentPasswordHash,
            role: "STUDENT",
            isActive: true,
          });
          createdStudentsCount++;
          console.log(`✓ Tạo mới sinh viên: ${stuData.studentCode} - ${stuData.fullName} (${stuData.className}) [${email}]`);
        } else {
          skippedStudentsCount++;
          console.log(`- Sinh viên ${stuData.studentCode} (${existingUser.fullName}) đã tồn tại, giữ nguyên.`);
        }

        const existingStudent = await Student.findOne({
          $or: [
            { studentCode: stuData.studentCode },
            ...(existingUser ? [{ userId: existingUser._id }] : []),
          ],
        });

        if (!existingStudent) {
          await Student.create({
            userId: existingUser._id,
            studentCode: stuData.studentCode,
            className: stuData.className,
            major: "Công nghệ Thông tin",
            internshipRegistered: false,
            thesisRegistered: false,
            isProfileCompleted: true,
            registrationEmailSent: true,
            isActive: true,
          });
        }
      } catch (err) {
        console.error(`✗ Lỗi khi xử lý sinh viên ${stuData.studentCode}:`, err.message);
        errorsCount++;
      }
    }

    console.log("\n==========================================");
    console.log("📊 KẾT QUẢ SEED SINH VIÊN:");
    console.log("==========================================");
    console.log(`- Tài khoản Sinh viên tạo mới: ${createdStudentsCount}`);
    console.log(`- Tài khoản Sinh viên đã tồn tại (giữ nguyên): ${skippedStudentsCount}`);
    console.log(`- Tổng số lỗi: ${errorsCount}`);
    console.log("------------------------------------------");
    console.log("🔑 THÔNG TIN ĐĂNG NHẬP:");
    console.log(`   - Sinh viên mẫu (${sampleStudents.length} sinh viên lớp DHCNTT17A, DHCNTT17B): Mật khẩu ${DEFAULT_STUDENT_PASSWORD}`);
    console.log("==========================================\n");

    process.exit(0);
  } catch (error) {
    console.error("CRITICAL SEED STUDENTS ERROR:", error);
    process.exit(1);
  }
};

seedStudents();
