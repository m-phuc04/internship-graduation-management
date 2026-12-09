import http from "http";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

import errorMiddleware from "./middlewares/errorMiddleware.js";
import connectDatabase from "./config/database.js";
import env from "./config/env.js";
import authRoutes from "./routes/authRoutes.js";
import studentRoutes from "./routes/studentRoutes.js";
import lecturerRoutes from "./routes/lecturerRoutes.js";
import companyRoutes from "./routes/companyRoutes.js";
import internshipRoutes from "./routes/internshipRoutes.js";
import internshipReportRoutes from "./routes/internshipReportRoutes.js";
import internshipDocumentRoutes from "./routes/internshipDocumentRoutes.js";
import evaluationRoutes from "./routes/evaluationRoutes.js";
import thesisRoutes from "./routes/thesisRoutes.js";
import thesisProgressRoutes from "./routes/thesisProgressRoutes.js";
import thesisDocumentRoutes from "./routes/thesisDocumentRoutes.js";
import dashboardRoutes from "./routes/dashboardRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import profileRoutes from "./routes/profileRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import academicTermRoutes from "./routes/academicTermRoutes.js";
import academicTermService from "./services/academicTermService.js";
import { recoverInterruptedImportJobs } from "./services/studentImportJobService.js";
import { startThesisAutoFailScheduler } from "./services/thesisAutoFailService.js";
import newsRoutes from "./routes/newsRoutes.js";
import councilRoutes from "./routes/councilRoutes.js";
import researchFieldRoutes from "./routes/researchFieldRoutes.js";
import fileRoutes from "./routes/fileRoutes.js";
import { initSocketServer } from "./socket/socketHandler.js";

import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable("x-powered-by");
const httpServer = http.createServer(app);

// ====================
// Cấu hình Middleware & Security Headers (BUG-025)
// ====================

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-XSS-Protection", "0");
  next();
});

// Rate limiter nhẹ cho các endpoint xác thực nhạy cảm (30 req / 15 phút / IP)
const authRateStore = new Map();
const AUTH_RATE_WINDOW_MS = 15 * 60 * 1000;
const AUTH_RATE_MAX = 30;
const authRateLimiter = (req, res, next) => {
  const now = Date.now();
  const key = `${req.ip || req.socket?.remoteAddress || "unknown"}:${req.path}`;
  if (authRateStore.size > 5000) {
    for (const [k, v] of authRateStore.entries()) {
      if (v.resetAt <= now) authRateStore.delete(k);
    }
  }
  const entry = authRateStore.get(key);
  if (!entry || entry.resetAt <= now) {
    authRateStore.set(key, { count: 1, resetAt: now + AUTH_RATE_WINDOW_MS });
    return next();
  }
  entry.count += 1;
  if (entry.count > AUTH_RATE_MAX) {
    return res.status(429).json({
      success: false,
      message: "Bạn gửi quá nhiều yêu cầu trong thời gian ngắn. Vui lòng thử lại sau ít phút.",
    });
  }
  return next();
};

app.use(
  cors({
    origin: env.clientUrl,
    credentials: true,
  }),
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Truy cập tệp tài liệu riêng tư qua API có xác thực & kiểm tra quyền sở hữu (không công khai /uploads)
app.use("/api/files", fileRoutes);
app.use("/uploads", fileRoutes);

// Tuyến đường dữ liệu danh mục & hệ thống
app.use("/api/auth/login", authRateLimiter);
app.use("/api/auth/register", authRateLimiter);
app.use("/api/auth/forgot-password", authRateLimiter);
app.use("/api/auth", authRoutes);
app.use("/api/students", studentRoutes);
app.use("/api/lecturers", lecturerRoutes);
app.use("/api/companies", companyRoutes);
app.use("/api/academic-terms", academicTermRoutes);

// Tuyến đường Thực tập, Khóa luận, Báo cáo & Đánh giá
app.use("/api/internships", internshipRoutes);
app.use("/api/internship-reports", internshipReportRoutes);
app.use("/api/internship-documents", internshipDocumentRoutes);
app.use("/api/evaluations", evaluationRoutes);
app.use("/api/theses", thesisRoutes);
app.use("/api/thesis-progress", thesisProgressRoutes);
app.use("/api/thesis-documents", thesisDocumentRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/profile", profileRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/news", newsRoutes);
app.use("/api/councils", councilRoutes);
app.use("/api/fields", researchFieldRoutes);

// ====================
// Kiểm tra trạng thái máy chủ (Health Check)
// ====================

app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    message: "API is running",
    timestamp: new Date().toISOString(),
  });
});

// ====================
// Xử lý tuyến đường không tồn tại (404 Handler)
// ====================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

// ====================
// Xử lý lỗi tập trung (Error Handler)
// ====================

app.use(errorMiddleware);

// ====================
// Khởi chạy máy chủ (Start Server)
// ====================

const startServer = async () => {
  try {
    await connectDatabase();

    // Khôi phục trạng thái các Import Job sinh viên bị gián đoạn nếu máy chủ vừa khởi động lại
    try {
      await recoverInterruptedImportJobs();
    } catch (err) {
      console.error("Import job recovery startup notice:", err.message);
    }

    // Khởi tạo học kỳ mặc định và đồng bộ dữ liệu
    await academicTermService.ensureDefaultActiveTerm();

    // Đồng bộ số lượng sinh viên tối đa của giảng viên để đảm bảo tính nhất quán dữ liệu
    try {
      const Lecturer = (await import("./models/Lecturer.js")).default;
      const allLecs = await Lecturer.find({});
      for (const lec of allLecs) {
        const val =
          lec.maxSupervisedStudents !== undefined && lec.maxSupervisedStudents !== null
            ? lec.maxSupervisedStudents
            : (lec.maxStudents !== undefined && lec.maxStudents !== null ? lec.maxStudents : 10);
        if (lec.maxSupervisedStudents !== val || lec.maxStudents !== val) {
          lec.maxSupervisedStudents = val;
          lec.maxStudents = val;
          await lec.save();
        }
      }
    } catch (err) {
      console.error("Lecturer capacity startup sync notice:", err.message);
    }

    // Khởi tạo máy chủ Socket.IO
    initSocketServer(httpServer);

    // Khởi chạy tác vụ tự động xử lý KLTN quá hạn 72 giờ thiếu 1 trong 3 cột điểm bắt buộc
    startThesisAutoFailScheduler();

    httpServer.listen(env.port, () => {
      console.log(`Server running on port ${env.port}`);
      console.log(`http://localhost:${env.port}`);
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);

    process.exit(1);
  }
};

startServer();
