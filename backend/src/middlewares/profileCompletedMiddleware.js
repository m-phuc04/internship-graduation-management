import Student from "../models/Student.js";
import User from "../models/User.js";
import { checkStudentProfileCompleteness } from "../services/authService.js";

/**
 * Middleware kiểm tra trạng thái hoàn thiện hồ sơ sinh viên đối với các API nghiệp vụ
 * Đối chiếu dữ liệu thực tế trong database thay vì chỉ dựa vào cờ boolean.
 * Nếu sinh viên chưa hoàn thiện Profile, chặn truy cập với mã 403.
 */
const requireProfileCompleted = async (req, res, next) => {
  try {
    if (req.user && req.user.role === "STUDENT") {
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
    }
    next();
  } catch (error) {
    next(error);
  }
};

export default requireProfileCompleted;
