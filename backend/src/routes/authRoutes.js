import express from "express";

import authController from "../controllers/authController.js";
import authMiddleware from "../middlewares/authMiddleware.js";

const router = express.Router();

// Lấy mã CAPTCHA
router.get("/captcha", authController.getCaptcha);

// Đăng ký tài khoản
router.post("/register", authController.register);
router.post("/resend-registration-email", authController.resendRegistrationEmail);

// Đăng nhập hệ thống
router.post("/login", authController.login);

// Làm mới access token
router.post("/refresh", authController.refresh);

// Đăng xuất hệ thống (bắt buộc xác thực, không tin req.body.userId)
router.post("/logout", authMiddleware, authController.logout);

// Lấy thông tin tài khoản đang đăng nhập
router.get("/me", authMiddleware, (req, res) => {
  res.status(200).json({
    success: true,
    message: "Access token hợp lệ",
    data: {
      user: req.user,
    },
  });
});

// Quản lý thông tin cá nhân và đổi mật khẩu
router.get("/profile", authMiddleware, authController.getProfile);
router.patch("/profile", authMiddleware, authController.updateProfile);
router.post("/change-password", authMiddleware, authController.changePassword);
router.post("/dismiss-password-reminder", authMiddleware, authController.dismissPasswordReminder);

export default router;
