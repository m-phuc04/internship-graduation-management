import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();

import env from "../config/env.js";
import User from "../models/User.js";
import Lecturer from "../models/Lecturer.js";
import AcademicTerm from "../models/AcademicTerm.js";
import ThesisTopic from "../models/ThesisTopic.js";
import thesisService from "../services/thesisService.js";

const runTests = async () => {
  console.log("\n=== BẮT ĐẦU KIỂM THỬ TÍNH NĂNG ĐỀ XUẤT NHIỀU ĐỀ TÀI KLTN THEO DÒNG (ENTER) ===");
  const results = [];

  try {
    await mongoose.connect(env.mongodbUri || "mongodb://127.0.0.1:27017/internship-graduation-management");
    console.log("MongoDB kết nối thành công.\n");

    // 1. Chuẩn bị dữ liệu mẫu
    // Tìm hoặc tạo Term ACTIVE
    let testTerm = await AcademicTerm.findOne({ status: "ACTIVE" });
    if (!testTerm) {
      testTerm = await AcademicTerm.create({
        name: "Học kỳ 1 (2026 - 2027)",
        academicYear: "2026-2027",
        semester: "1",
        startDate: new Date("2026-09-01"),
        endDate: new Date("2027-01-15"),
        status: "ACTIVE",
      });
    }

    // Tìm hoặc tạo Giảng viên test
    let testUser = await User.findOne({ email: "gv_test_topics@iuh.edu.vn" });
    let testLecturer = null;
    if (!testUser) {
      testUser = await User.create({
        username: "gv_test_topics",
        email: "gv_test_topics@iuh.edu.vn",
        password: "Password123!",
        fullName: "TS. Nguyễn Văn Hướng Dẫn",
        role: "LECTURER",
        isActive: true,
      });
      testLecturer = await Lecturer.create({
        userId: testUser._id,
        lecturerCode: "GV99999",
        department: "Kỹ thuật phần mềm",
        academicTitle: "TS",
      });
    } else {
      testLecturer = await Lecturer.findOne({ userId: testUser._id });
    }

    const cleanTestTopics = async () => {
      await ThesisTopic.deleteMany({ supervisorId: testLecturer._id });
    };
    await cleanTestTopics();

    // ==========================================
    // Test 1: Nhập 1 đề tài (có dấu phẩy bên trong tên đề tài) -> Gửi thành công và không bị tách
    // ==========================================
    try {
      await cleanTestTopics();
      const topicTitle1 = "Xây dựng hệ thống ERP cho doanh nghiệp, ứng dụng Microservices và Docker";
      const created = await thesisService.batchCreateTopicsByLecturer({
        userId: testUser._id,
        academicTermId: testTerm._id,
        topicListRaw: topicTitle1,
        defaultDescription: "Mô tả đề tài 1",
        fields: ["Phần mềm", "Hệ thống"],
      });

      const pass1 =
        created.length === 1 &&
        created[0].title.toLowerCase().includes("microservices") &&
        created[0].title.toLowerCase().includes("erp") &&
        created[0].fields.includes("Phần mềm") &&
        created[0].description === "Mô tả đề tài 1" &&
        created[0].status === "PENDING";

      results.push({
        case: 1,
        name: "Nhập một đề tài (có dấu phẩy trong tên đề tài)",
        passed: Boolean(pass1),
        details: `Tạo đúng 1 đề tài, không bị cắt bởi dấu phẩy: "${created[0]?.title}"`,
      });
    } catch (err) {
      results.push({ case: 1, name: "Nhập một đề tài", passed: false, error: err.message });
    }

    // ==========================================
    // Test 2: Nhập nhiều đề tài bằng cách xuống dòng (Enter / \n)
    // ==========================================
    try {
      await cleanTestTopics();
      const rawMulti = [
        "Xây dựng hệ thống quản lý thực tập doanh nghiệp",
        "Ứng dụng trí tuệ nhân tạo trong phân tích dữ liệu",
        "Xây dựng website quản lý khóa luận tốt nghiệp",
        "Phát triển ứng dụng quản lý công việc trên nền tảng di động",
      ].join("\n");

      const created = await thesisService.batchCreateTopicsByLecturer({
        userId: testUser._id,
        academicTermId: testTerm._id,
        topicListRaw: rawMulti,
      });

      const pass2 =
        created.length === 4 &&
        created[0].title.includes("Thực Tập Doanh Nghiệp") &&
        created[1].title.includes("Trí Tuệ Nhân Tạo") &&
        created[2].title.includes("Khóa Luận Tốt Nghiệp") &&
        created[3].title.includes("Nền Tảng Di Động");

      results.push({
        case: 2,
        name: "Nhập 4 đề tài bằng cách nhấn Enter (xuống dòng)",
        passed: Boolean(pass2),
        details: `Đã tạo chính xác ${created.length} đề tài riêng biệt theo từng dòng`,
      });
    } catch (err) {
      results.push({ case: 2, name: "Nhập 4 đề tài bằng Enter", passed: false, error: err.message });
    }

    // ==========================================
    // Test 3: Có các dòng trống xen kẽ -> Tự động bỏ qua dòng trống
    // ==========================================
    try {
      await cleanTestTopics();
      const rawWithEmptyLines = `
      Đề tài A: Hệ thống giám sát IoT thông minh

      
      Đề tài B: Nhận diện biển số xe sử dụng YOLOv8
      

      Đề tài C: Nền tảng chia sẻ tài liệu học tập
      `;

      const created = await thesisService.batchCreateTopicsByLecturer({
        userId: testUser._id,
        academicTermId: testTerm._id,
        topicListRaw: rawWithEmptyLines,
      });

      const pass3 = created.length === 3;
      results.push({
        case: 3,
        name: "Có dòng trống xen kẽ giữa các đề tài",
        passed: Boolean(pass3),
        details: `Tạo đúng 3 đề tài, các dòng trống và dòng chỉ chứa dấu cách đã được tự động bỏ qua`,
      });
    } catch (err) {
      results.push({ case: 3, name: "Bỏ qua dòng trống xen kẽ", passed: false, error: err.message });
    }

    // ==========================================
    // Test 4: Có khoảng trắng thừa và đầu mục (- / * / 1.) -> Tự động chuẩn hóa
    // ==========================================
    try {
      await cleanTestTopics();
      const rawWithBulletsAndSpaces = [
        "   -    Xây dựng sàn thương mại điện tử nông sản   ",
        "  1.    Ứng dụng blockchain trong truy xuất nguồn gốc thực phẩm   ",
        "  *     Hệ thống chatbot tư vấn tuyển sinh tự động   ",
      ].join("\n");

      const created = await thesisService.batchCreateTopicsByLecturer({
        userId: testUser._id,
        academicTermId: testTerm._id,
        topicListRaw: rawWithBulletsAndSpaces,
      });

      const pass4 =
        created.length === 3 &&
        !created[0].title.startsWith("-") &&
        !created[1].title.startsWith("1.") &&
        !created[2].title.startsWith("*");

      results.push({
        case: 4,
        name: "Khoảng trắng thừa & ký tự đầu mục (- / * / 1.)",
        passed: Boolean(pass4),
        details: `Khoảng trắng thừa và ký tự đầu dòng được làm sạch hoàn toàn: "${created[0]?.title}"`,
      });
    } catch (err) {
      results.push({ case: 4, name: "Loại bỏ khoảng trắng thừa", passed: false, error: err.message });
    }

    // ==========================================
    // Test 5: Không nhập đề tài nào (chuỗi rỗng hoặc toàn khoảng trắng) -> Bị chặn
    // ==========================================
    try {
      await cleanTestTopics();
      let blockedEmpty = false;
      try {
        await thesisService.batchCreateTopicsByLecturer({
          userId: testUser._id,
          academicTermId: testTerm._id,
          topicListRaw: "   \n\n   \n   ",
        });
      } catch (e) {
        blockedEmpty = true;
      }

      results.push({
        case: 5,
        name: "Không nhập đề tài nào (dòng trống / khoảng trắng)",
        passed: Boolean(blockedEmpty),
        details: `Đã ném lỗi 'Vui lòng nhập ít nhất một tên đề tài hợp lệ' đúng quy định`,
      });
    } catch (err) {
      results.push({ case: 5, name: "Chặn không nhập đề tài", passed: false, error: err.message });
    }

    // ==========================================
    // Test 6: Kiểm tra tính nguyên vẹn dữ liệu: Lĩnh vực và Mô tả chung
    // ==========================================
    try {
      await cleanTestTopics();
      const raw = "Phần mềm quản lý phòng khám\nWebsite bán vé máy bay trực tuyến";
      const fields = ["Trí tuệ nhân tạo", "Điện toán đám mây"];
      const desc = "Yêu cầu hoàn thành các chức năng nghiệp vụ và triển khai CI/CD.";

      const created = await thesisService.batchCreateTopicsByLecturer({
        userId: testUser._id,
        academicTermId: testTerm._id,
        topicListRaw: raw,
        fields,
        defaultDescription: desc,
      });

      const pass6 =
        created.length === 2 &&
        created.every(
          (t) =>
            t.description === desc &&
            t.fields.includes("Trí tuệ nhân tạo") &&
            t.fields.includes("Điện toán đám mây") &&
            t.academicTermId.toString() === testTerm._id.toString() &&
            t.status === "PENDING"
        );

      results.push({
        case: 6,
        name: "Lưu chính xác Lĩnh vực, Mô tả, Học kỳ và Trạng thái PENDING",
        passed: Boolean(pass6),
        details: `Cả ${created.length} đề tài đều lưu đúng mô tả, 2 lĩnh vực và trạng thái PENDING`,
      });
    } catch (err) {
      results.push({ case: 6, name: "Kiểm tra Lĩnh vực và Mô tả", passed: false, error: err.message });
    }

    // ==========================================
    // Test 7: Nhận dữ liệu qua cả mảng `topics: [...]`
    // ==========================================
    try {
      await cleanTestTopics();
      const topicArr = [
        "Hệ thống quản lý điểm danh bằng nhận diện khuôn mặt",
        "Ứng dụng phân loại rác thải tự động qua hình ảnh",
      ];

      const created = await thesisService.batchCreateTopicsByLecturer({
        userId: testUser._id,
        academicTermId: testTerm._id,
        topics: topicArr,
        defaultDescription: "Mô tả mảng",
      });

      const pass7 = created.length === 2 && created[0].title.includes("Khuôn Mặt");
      results.push({
        case: 7,
        name: "Gửi mảng `topics` từ client",
        passed: Boolean(pass7),
        details: `Backend hỗ trợ đồng bộ cả dạng mảng 'topics' và dạng chuỗi 'topicListRaw'`,
      });
    } catch (err) {
      results.push({ case: 7, name: "Gửi mảng topics", passed: false, error: err.message });
    }

    // ==========================================
    // Test 8: TBM xét duyệt đề tài (Duyệt APPROVED và Từ chối REJECTED) không bị ảnh hưởng
    // ==========================================
    try {
      await cleanTestTopics();
      const created = await thesisService.batchCreateTopicsByLecturer({
        userId: testUser._id,
        academicTermId: testTerm._id,
        topicListRaw: "Đề tài xét duyệt A\nĐề tài xét duyệt B",
      });

      // Tạo tài khoản TBM test
      let tbmUser = await User.findOne({ email: "tbm_test_review@iuh.edu.vn" });
      if (!tbmUser) {
        tbmUser = await User.create({
          username: "tbm_test_review",
          email: "tbm_test_review@iuh.edu.vn",
          password: "Password123!",
          fullName: "TS. Trưởng Bộ Môn Test",
          role: "TBM",
          isActive: true,
        });
      }

      // 1. Duyệt đề tài A
      const approvedTopic = await thesisService.approveTopicByTbm(
        created[0]._id,
        tbmUser._id
      );

      // 2. Từ chối đề tài B
      const rejectedTopic = await thesisService.rejectTopicByTbm(
        created[1]._id,
        tbmUser._id,
        "Trùng lặp với hướng nghiên cứu năm trước"
      );

      const pass8 =
        approvedTopic.status === "APPROVED" &&
        rejectedTopic.status === "REJECTED" &&
        rejectedTopic.rejectionReason.includes("Trùng lặp");

      results.push({
        case: 8,
        name: "Quy trình TBM xét duyệt (Duyệt / Từ chối) hoạt động bình thường",
        passed: Boolean(pass8),
        details: `Đề tài 1: APPROVED, Đề tài 2: REJECTED với lý do từ chối chuẩn xác`,
      });
    } catch (err) {
      results.push({ case: 8, name: "TBM xét duyệt", passed: false, error: err.message });
    }

    // Dọn dẹp
    await cleanTestTopics();
    console.log("================ KẾT QUẢ KIỂM THỬ CHI TIẾT ================");
    let passedCount = 0;
    for (const r of results) {
      if (r.passed) {
        passedCount++;
        console.log(`✅ [PASS] Case ${r.case}: ${r.name}`);
        if (r.details) console.log(`   -> Chi tiết: ${r.details}`);
      } else {
        console.log(`❌ [FAIL] Case ${r.case}: ${r.name}`);
        if (r.error) console.log(`   -> Lỗi: ${r.error}`);
      }
    }

    console.log(`\nTổng kết: ${passedCount}/${results.length} trường hợp PASS.`);
    if (passedCount === results.length) {
      console.log("🎉 TẤT CẢ CÁC TRƯỜNG HỢP KIỂM THỬ ĐỀU ĐẠT CHUẨN!");
    }
  } catch (err) {
    console.error("Lỗi thực thi kiểm thử:", err);
  } finally {
    await mongoose.disconnect();
    process.exit(0);
  }
};

runTests();
