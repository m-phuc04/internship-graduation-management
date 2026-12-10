import express from "express";
import evaluationController from "../controllers/evaluationController.js";
import authMiddleware from "../middlewares/authMiddleware.js";
import authorizeRoles from "../middlewares/roleMiddleware.js";

const router = express.Router();

// 1. Nhập điểm nháp TTDN (GVGS được phân công & TBM)
router.post(
  "/internship/grade",
  authMiddleware,
  authorizeRoles("LECTURER", "TBM"),
  evaluationController.gradeInternship,
);

router.put(
  "/internship/grade",
  authMiddleware,
  authorizeRoles("LECTURER", "TBM"),
  evaluationController.gradeInternship,
);

// Giảng viên xem danh sách đánh giá của sinh viên phụ trách (chỉ xem)
router.get(
  "/lecturer/supervised",
  authMiddleware,
  authorizeRoles("LECTURER", "TBM", "ADMIN"),
  evaluationController.getEvaluationsForLecturer,
);

// 2. Chức năng dành cho TBM (và xem cho ADMIN)

// TBM / ADMIN xem toàn bộ đánh giá thực tập (hỗ trợ mọi học kỳ)
router.get(
  "/tbm/all",
  authMiddleware,
  authorizeRoles("TBM", "ADMIN"),
  evaluationController.getAllEvaluationsForTbm,
);

// Xem lịch sử nhập/sửa/công bố/điều chỉnh điểm
router.get(
  "/tbm/history/:id",
  authMiddleware,
  authorizeRoles("TBM", "ADMIN"),
  evaluationController.getScoreHistory,
);

// TBM: Xác nhận và công bố điểm đơn lẻ (CHỈ TBM)
router.post(
  "/tbm/publish/:id",
  authMiddleware,
  authorizeRoles("TBM"),
  evaluationController.publishScore,
);

router.post(
  "/publish/:id",
  authMiddleware,
  authorizeRoles("TBM"),
  evaluationController.publishScore,
);

// TBM: Điều chỉnh điểm đã công bố (CHỈ TBM, bắt buộc lý do)
router.post(
  "/tbm/adjust/:id",
  authMiddleware,
  authorizeRoles("TBM"),
  evaluationController.adjustPublishedScore,
);

// TBM: Công bố hàng loạt điểm (CHỈ TBM)
router.post(
  "/tbm/publish-bulk",
  authMiddleware,
  authorizeRoles("TBM"),
  evaluationController.publishScoresBulk,
);

// TBM: Ẩn điểm đơn lẻ (CHỈ TBM)
router.post(
  "/tbm/hide/:id",
  authMiddleware,
  authorizeRoles("TBM"),
  evaluationController.hideScore,
);

// TBM: Ẩn hàng loạt điểm (CHỈ TBM)
router.post(
  "/tbm/hide-bulk",
  authMiddleware,
  authorizeRoles("TBM"),
  evaluationController.hideScoresBulk,
);

// TBM: Công bố lại điểm (CHỈ TBM)
router.post(
  "/tbm/republish/:id",
  authMiddleware,
  authorizeRoles("TBM"),
  evaluationController.republishScore,
);

// TBM: Xóa kết quả đánh giá nháp (CHỈ TBM)
router.delete(
  "/tbm/:id",
  authMiddleware,
  authorizeRoles("TBM"),
  evaluationController.tbmDeleteEvaluation,
);

// 3. Chức năng dùng chung

// Xem chi tiết đánh giá theo ID
router.get(
  "/:id",
  authMiddleware,
  evaluationController.getEvaluationById,
);

export default router;
