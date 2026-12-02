import { verifyAccessToken } from "../utils/token.js";
import User from "../models/User.js";

const authMiddleware = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
      const error = new Error("Access token không được cung cấp");
      error.statusCode = 401;
      throw error;
    }

    const parts = authHeader.split(" ");

    if (parts.length !== 2 || parts[0] !== "Bearer") {
      const error = new Error("Authorization header không hợp lệ");
      error.statusCode = 401;
      throw error;
    }

    const token = parts[1];
    const payload = verifyAccessToken(token);

    // Xác minh trực tiếp trạng thái tài khoản & vai trò hiện tại trong DB (BUG-009)
    const dbUser = await User.findById(payload.userId).select("isActive role").lean();
    if (!dbUser) {
      const error = new Error("Tài khoản không tồn tại hoặc phiên đăng nhập đã hết hạn");
      error.statusCode = 401;
      throw error;
    }
    if (dbUser.isActive === false) {
      const error = new Error("Tài khoản của bạn đã bị vô hiệu hóa. Vui lòng liên hệ Quản trị viên.");
      error.statusCode = 401;
      throw error;
    }
    if (dbUser.role !== payload.role) {
      const error = new Error("Quyền hạn tài khoản đã thay đổi. Vui lòng đăng nhập lại.");
      error.statusCode = 401;
      throw error;
    }

    req.user = {
      _id: payload.userId,
      id: payload.userId,
      userId: payload.userId,
      role: dbUser.role,
    };

    next();
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      error.statusCode = 401;
      error.message = "Access token đã hết hạn";
    }

    if (error.name === "JsonWebTokenError") {
      error.statusCode = 401;
      error.message = "Access token không hợp lệ";
    }

    next(error);
  }
};

export default authMiddleware;
