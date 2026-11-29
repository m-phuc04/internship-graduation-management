import Student from "../models/Student.js";
import User from "../models/User.js";
import { checkStudentProfileCompleteness } from "../services/authService.js";

const authorizeRoles = (...allowedRoles) => {
  const roles = allowedRoles.flat(Infinity);
  return async (req, res, next) => {
    if (!req.user) {
      const error = new Error("Bạn chưa đăng nhập");
      error.statusCode = 401;
      return next(error);
    }

    if (!roles.includes(req.user.role)) {
      const error = new Error("Bạn không có quyền thực hiện thao tác này");
      error.statusCode = 403;
      return next(error);
    }

    // Nếu người dùng là Sinh viên và truy cập các API nghiệp vụ:
    // Kiểm tra thực tế trong database và bắt buộc phải hoàn thiện hồ sơ trước
    if (req.user.role === "STUDENT") {
      try {
        const student = await Student.findOne({ userId: req.user.userId });
        const user = await User.findById(req.user.userId);
        const completeness = checkStudentProfileCompleteness(user, student);
        if (!completeness.isComplete) {
          return res.status(403).json({
            success: false,
            isProfileIncomplete: true,
            message: "Vui lòng hoàn thiện thông tin hồ sơ cá nhân trước khi sử dụng các chức năng này.",
            missingFields: completeness.missingFields,
          });
        }
      } catch (err) {
        return next(err);
      }
    }

    next();
  };
};

export { authorizeRoles };
export default authorizeRoles;
