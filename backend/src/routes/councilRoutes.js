import express from "express";
import councilController from "../controllers/councilController.js";
import authMiddleware from "../middlewares/authMiddleware.js";
import authorizeRoles from "../middlewares/roleMiddleware.js";

const router = express.Router();

// Kiểm tra đăng nhập
router.use(authMiddleware);

// Xem danh sách và chi tiết hội đồng
router.get("/", councilController.getCouncils);
router.get("/:id/detail", councilController.getCouncilDetail);
router.get("/:id", councilController.getCouncilById);

// Quản lý hội đồng khóa luận (chỉ TBM / ADMIN)
router.post(
  "/",
  authorizeRoles("TBM", "ADMIN"),
  councilController.createCouncil
);

router.put(
  "/bulk/report-date",
  authorizeRoles("TBM", "ADMIN"),
  councilController.bulkUpdateReportDate
);

router.post(
  "/batch/assign-theses",
  authorizeRoles("TBM", "ADMIN"),
  councilController.batchAssignTheses
);

router.patch(
  "/:id/complete",
  authorizeRoles("TBM", "ADMIN"),
  councilController.completeCouncil
);

router.patch(
  "/:id/archive",
  authorizeRoles("TBM", "ADMIN"),
  councilController.archiveCouncil
);

router.patch(
  "/:id/restore",
  authorizeRoles("TBM", "ADMIN"),
  councilController.restoreCouncil
);

router.put(
  "/:id",
  authorizeRoles("TBM", "ADMIN"),
  councilController.updateCouncil
);

router.delete(
  "/clear-all",
  authorizeRoles("TBM", "ADMIN"),
  councilController.clearAllCouncils
);

router.delete(
  "/:id",
  authorizeRoles("TBM", "ADMIN"),
  councilController.deleteCouncil
);

router.post(
  "/assign-thesis",
  authorizeRoles("TBM", "ADMIN"),
  councilController.assignCouncilToThesis
);

export default router;
