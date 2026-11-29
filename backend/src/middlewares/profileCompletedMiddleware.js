import Student from "../models/Student.js";

/**
 * Middleware kiểm tra trạng thái hoàn thiện hồ sơ sinh viên đối với các API nghiệp vụ
 * Nếu sinh viên chưa hoàn thiện Profile (isProfileCompleted === false), chặn truy cập với mã 403.
 */
const requireProfileCompleted = async (req, res, next) => {
  try {
    if (req.user && req.user.role === "STUDENT") {
      const student = await Student.findOne({ userId: req.user.userId }).select("isProfileCompleted");
      if (student && student.isProfileCompleted === false) {
        return res.status(403).json({
          success: false,
          isProfileIncomplete: true,
          message: "Vui lòng hoàn thiện thông tin hồ sơ cá nhân trước khi sử dụng các chức năng này.",
        });
      }
    }
    next();
  } catch (error) {
    next(error);
  }
};

export default requireProfileCompleted;
