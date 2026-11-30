import mongoose from "mongoose";
import env from "../config/env.js";
import ThesisTopic from "../models/ThesisTopic.js";
import Thesis from "../models/Thesis.js";
import User from "../models/User.js";
import Lecturer from "../models/Lecturer.js";
import Student from "../models/Student.js";
import Log from "../models/Log.js";
import thesisService, { checkTopicHasRegisteredStudents } from "../services/thesisService.js";

async function runTests() {
  console.log("=== BẮT ĐẦU KIỂM THỬ QUY TẮC XÓA, ĐỔI TÊN ĐỀ TÀI VÀ GHI NHẬT KÝ THAO TÁC ===");
  await mongoose.connect(env.mongodbUri);

  // 1. Tìm hoặc tạo người dùng thử nghiệm: TBM, GVHD 1, GVHD 2, Sinh viên 1
  let tbmUser = await User.findOne({ role: "TBM" });
  if (!tbmUser) {
    tbmUser = await User.create({
      fullName: "Trưởng Bộ Môn Test",
      email: "tbm_test@example.com",
      password: "password123",
      role: "TBM",
    });
  }

  let gvhdUser1 = await User.findOne({ role: "LECTURER" });
  let lecturer1 = null;
  if (gvhdUser1) {
    lecturer1 = await Lecturer.findOne({ userId: gvhdUser1._id });
  }
  if (!lecturer1) {
    if (!gvhdUser1) {
      gvhdUser1 = await User.create({
        fullName: "TS. Nguyễn Văn A (GVHD 1)",
        email: "gvhd1_test@example.com",
        password: "password123",
        role: "LECTURER",
      });
    }
    lecturer1 = await Lecturer.create({
      userId: gvhdUser1._id,
      lecturerCode: "GV0099",
      academicTitle: "TS",
      fields: ["Công nghệ Web"],
    });
  }

  let gvhdUser2 = await User.findOne({ _id: { $ne: gvhdUser1._id }, role: "LECTURER" });
  let lecturer2 = null;
  if (gvhdUser2) {
    lecturer2 = await Lecturer.findOne({ userId: gvhdUser2._id });
  }
  if (!lecturer2) {
    if (!gvhdUser2) {
      gvhdUser2 = await User.create({
        fullName: "ThS. Trần Văn B (GVHD 2)",
        email: "gvhd2_test@example.com",
        password: "password123",
        role: "LECTURER",
      });
    }
    lecturer2 = await Lecturer.create({
      userId: gvhdUser2._id,
      lecturerCode: "GV0098",
      academicTitle: "ThS",
      fields: ["Trí tuệ nhân tạo"],
    });
  }

  let studentUser = await User.findOne({ role: "STUDENT" });
  let student1 = null;
  if (studentUser) {
    student1 = await Student.findOne({ userId: studentUser._id });
  }
  if (!student1) {
    if (!studentUser) {
      studentUser = await User.create({
        fullName: "Lê Văn C (Sinh viên)",
        email: "sv1_test@example.com",
        password: "password123",
        role: "STUDENT",
      });
    }
    student1 = await Student.create({
      userId: studentUser._id,
      studentCode: "20000001",
      className: "DHKTPM16A",
    });
  }

  console.log(`[Setup] TBM: ${tbmUser.fullName} (${tbmUser._id})`);
  console.log(`[Setup] GVHD 1: ${gvhdUser1.fullName} (Lecturer ID: ${lecturer1._id})`);
  console.log(`[Setup] GVHD 2: ${gvhdUser2.fullName} (Lecturer ID: ${lecturer2._id})`);
  console.log(`[Setup] SV 1: ${studentUser.fullName} (Student ID: ${student1._id})`);

  let passedTests = 0;
  let totalTests = 0;

  function assert(condition, message) {
    totalTests++;
    if (condition) {
      console.log(`  ✓ [PASS] ${message}`);
      passedTests++;
    } else {
      console.error(`  ✗ [FAIL] ${message}`);
    }
  }

  // ==========================================
  // Test 1: Đề tài chưa có SV đăng ký - GVHD xóa được
  // ==========================================
  console.log("\n--- TEST CASE 1: GVHD xóa đề tài chưa có sinh viên đăng ký ---");
  const topic1 = await ThesisTopic.create({
    title: "Đề tài thử nghiệm xóa bởi GVHD",
    supervisorId: lecturer1._id,
    currentGroups: 0,
    registeredGroups: [],
    status: "APPROVED",
  });

  const resDeleteByGvhd = await thesisService.deleteTopic(topic1._id, gvhdUser1._id);
  assert(resDeleteByGvhd.success === true, "GVHD xóa đề tài chưa có SV đăng ký thành công");

  const topic1InDb = await ThesisTopic.findById(topic1._id);
  assert(topic1InDb === null, "Đề tài đã được xóa hoàn toàn khỏi DB");

  const logDeleteGvhd = await Log.findOne({
    action: "DELETE_THESIS",
    targetId: topic1._id,
    status: "SUCCESS",
  });
  assert(logDeleteGvhd !== null, "Hệ thống ghi nhận Log DELETE_THESIS thành công");
  assert(logDeleteGvhd?.role === "GVHD", `Vai trò trong Log là GVHD (actual: ${logDeleteGvhd?.role})`);
  assert(logDeleteGvhd?.description?.includes(topic1.title), "Log chứa tên đề tài trước khi xóa");

  // ==========================================
  // Test 2: Đề tài chưa có SV đăng ký - TBM xóa được
  // ==========================================
  console.log("\n--- TEST CASE 2: TBM xóa đề tài chưa có sinh viên đăng ký ---");
  const topic2 = await ThesisTopic.create({
    title: "Đề tài thử nghiệm xóa bởi TBM",
    supervisorId: lecturer1._id,
    currentGroups: 0,
    registeredGroups: [],
    status: "APPROVED",
  });

  const resDeleteByTbm = await thesisService.deleteTopic(topic2._id, tbmUser._id);
  assert(resDeleteByTbm.success === true, "TBM xóa đề tài chưa có SV đăng ký thành công");

  const topic2InDb = await ThesisTopic.findById(topic2._id);
  assert(topic2InDb === null, "Đề tài đã được xóa hoàn toàn khỏi DB");

  const logDeleteTbm = await Log.findOne({
    action: "DELETE_THESIS",
    targetId: topic2._id,
    status: "SUCCESS",
  });
  assert(logDeleteTbm !== null, "Hệ thống ghi nhận Log DELETE_THESIS cho TBM thành công");
  assert(logDeleteTbm?.role === "TBM", `Vai trò trong Log là TBM (actual: ${logDeleteTbm?.role})`);

  // ==========================================
  // Test 3: Đề tài ĐÃ CÓ sinh viên đăng ký - Backend TỪ CHỐI xóa
  // ==========================================
  console.log("\n--- TEST CASE 3: Đề tài đã có sinh viên đăng ký - Backend từ chối xóa ---");
  const topicWithStudent = await ThesisTopic.create({
    title: "Đề tài đã có SV đăng ký không được xóa",
    supervisorId: lecturer1._id,
    currentGroups: 1,
    registeredGroups: [
      {
        groupOrder: 1,
        studentId: student1._id,
        studentCode: student1.studentCode,
        status: "REGISTERED",
      },
    ],
    status: "APPROVED",
  });

  // Tạo thêm bản ghi Thesis thực tế
  const thesisRec = await Thesis.create({
    studentId: student1._id,
    supervisorId: lecturer1._id,
    topicId: topicWithStudent._id,
    thesisTitle: topicWithStudent.title,
    status: "IN_PROGRESS",
  });

  // Thử GVHD xóa
  let gvhdDeleteRejected = false;
  try {
    await thesisService.deleteTopic(topicWithStudent._id, gvhdUser1._id);
  } catch (err) {
    gvhdDeleteRejected = true;
    assert(
      err.message === "Không thể xóa đề tài vì đã có sinh viên đăng ký.",
      `GVHD xóa bị từ chối với thông báo chính xác: "${err.message}"`
    );
  }
  assert(gvhdDeleteRejected, "GVHD không thể xóa đề tài đã có SV đăng ký");

  // Thử TBM xóa
  let tbmDeleteRejected = false;
  try {
    await thesisService.deleteTopic(topicWithStudent._id, tbmUser._id);
  } catch (err) {
    tbmDeleteRejected = true;
    assert(
      err.message === "Không thể xóa đề tài vì đã có sinh viên đăng ký.",
      `TBM xóa bị từ chối với thông báo chính xác: "${err.message}"`
    );
  }
  assert(tbmDeleteRejected, "TBM không thể xóa đề tài đã có SV đăng ký");

  // Thử TBM phê duyệt yêu cầu xóa
  topicWithStudent.deleteRequest = {
    status: "PENDING",
    reason: "Thử duyệt xóa",
  };
  await topicWithStudent.save();

  let tbmApproveDeleteRejected = false;
  try {
    await thesisService.approveDeleteTopicByTbm(topicWithStudent._id, tbmUser._id);
  } catch (err) {
    tbmApproveDeleteRejected = true;
    assert(
      err.message === "Không thể xóa đề tài vì đã có sinh viên đăng ký.",
      `TBM phê duyệt xóa bị từ chối với thông báo chính xác: "${err.message}"`
    );
  }
  assert(tbmApproveDeleteRejected, "TBM phê duyệt yêu cầu xóa bị từ chối khi đã có SV");

  // Kiểm tra Log FAILED được ghi nhận
  const logFailed = await Log.findOne({
    action: "DELETE_THESIS",
    targetId: topicWithStudent._id,
    status: "FAILED",
  });
  assert(logFailed !== null, "Hệ thống ghi nhận Log FAILED khi cố gắng xóa đề tài đã có SV");

  // Kiểm tra bản ghi vẫn tồn tại nguyên vẹn
  const topicCheck = await ThesisTopic.findById(topicWithStudent._id);
  assert(topicCheck !== null, "Bản ghi ThesisTopic vẫn tồn tại nguyên vẹn");
  assert(topicCheck.registeredGroups.length === 1, "Danh sách sinh viên đăng ký vẫn giữ nguyên");

  // ==========================================
  // Test 4: Đổi tên đề tài đã có SV đăng ký - GVHD & TBM thành công
  // ==========================================
  console.log("\n--- TEST CASE 4: Đổi tên đề tài (Kể cả khi đã có SV đăng ký) ---");
  const oldTitleBeforeEdit = topicWithStudent.title;
  const newTitleGvhdInput = "Xây dựng website quản lý thực tập tốt nghiệp";
  const expectedTitleGvhd = "Xây Dựng Website Quản Lý Thực Tập Tốt Nghiệp";

  const resEditGvhd = await thesisService.updateTopic(topicWithStudent._id, gvhdUser1._id, {
    title: newTitleGvhdInput,
  });

  assert(resEditGvhd.title === expectedTitleGvhd, "GVHD đổi tên đề tài thành công");
  assert(resEditGvhd._id.toString() === topicWithStudent._id.toString(), "Không tạo bản ghi mới, giữ nguyên ID đề tài");
  assert(resEditGvhd.registeredGroups.length === 1, "Không làm mất danh sách sinh viên đăng ký");
  assert(resEditGvhd.registeredGroups[0].groupOrder === 1, "Thứ tự FIFO N1 vẫn được bảo toàn");

  // Kiểm tra Thesis record đã được đồng bộ tiêu đề mới
  const updatedThesisRec = await Thesis.findById(thesisRec._id);
  assert(updatedThesisRec.thesisTitle === expectedTitleGvhd, "Bản ghi Thesis đồng bộ chính xác tiêu đề mới");

  // Kiểm tra Log đổi tên của GVHD
  const logEditGvhd = await Log.findOne({
    action: "UPDATE_THESIS_TITLE",
    targetId: topicWithStudent._id,
    description: { $regex: expectedTitleGvhd },
  });
  assert(logEditGvhd !== null, "Hệ thống ghi nhận Log UPDATE_THESIS_TITLE mới");
  assert(logEditGvhd?.role === "GVHD", `Vai trò trong Log đổi tên là GVHD (actual: ${logEditGvhd?.role})`);
  assert(logEditGvhd?.description?.includes(oldTitleBeforeEdit), "Log lưu chính xác tên cũ trước khi thay đổi");
  assert(logEditGvhd?.description?.includes(expectedTitleGvhd), "Log lưu chính xác tên mới sau khi thay đổi");

  // Tiếp tục TBM đổi tên
  const newTitleTbmInput = "Hệ thống quản lý thực tập và khóa luận tốt nghiệp IUH";
  const expectedTitleTbm = "Hệ Thống Quản Lý Thực Tập Và Khóa Luận Tốt Nghiệp Iuh";
  const resEditTbm = await thesisService.updateTopic(topicWithStudent._id, tbmUser._id, {
    title: newTitleTbmInput,
  });

  assert(resEditTbm.title === expectedTitleTbm, "TBM đổi tên đề tài thành công");
  const logEditTbm = await Log.findOne({
    action: "UPDATE_THESIS_TITLE",
    targetId: topicWithStudent._id,
    description: { $regex: expectedTitleTbm },
  });
  assert(logEditTbm !== null, "Mỗi lần đổi tên tạo một bản ghi Log mới, không ghi đè");
  assert(logEditTbm?.role === "TBM", `Vai trò trong Log đổi tên lần 2 là TBM (actual: ${logEditTbm?.role})`);

  // ==========================================
  // Test 5: Phân quyền Backend - GVHD không được sửa/xóa đề tài của GVHD khác
  // ==========================================
  console.log("\n--- TEST CASE 5: Kiểm tra phân quyền Backend ---");
  let gvhd2EditRejected = false;
  try {
    await thesisService.updateTopic(topicWithStudent._id, gvhdUser2._id, {
      title: "Đề tài bị GV khác can thiệp trái phép",
    });
  } catch (err) {
    gvhd2EditRejected = true;
    assert(err.statusCode === 403, `GVHD 2 sửa đề tài của GVHD 1 bị từ chối 403: "${err.message}"`);
  }
  assert(gvhd2EditRejected, "GVHD chỉ được thao tác với đề tài thuộc quyền quản lý của mình");

  // Dọn dẹp dữ liệu kiểm thử
  await Thesis.findByIdAndDelete(thesisRec._id);
  await ThesisTopic.findByIdAndDelete(topicWithStudent._id);

  console.log(`\n=== TỔNG KẾT KIỂM THỬ: ${passedTests}/${totalTests} TESTS PASS ===\n`);
  await mongoose.disconnect();
  process.exit(passedTests === totalTests ? 0 : 1);
}

runTests().catch((err) => {
  console.error("Test error:", err);
  process.exit(1);
});
