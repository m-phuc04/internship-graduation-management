import nodemailer from "nodemailer";
import emailSettingService from "./emailSettingService.js";

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/**
 * Cấu hình Email Transporter
 * Tự động nhận diện SMTP từ biến môi trường (.env)
 * Nếu chưa cấu hình SMTP, hệ thống sẽ ghi log an toàn mà không làm gián đoạn nghiệp vụ.
 */
let transporter = null;

const parsePositiveInt = (val, fallback) => {
  const num = Number.parseInt(val, 10);
  return Number.isFinite(num) && num > 0 ? num : fallback;
};

const TRANSIENT_SMTP_ERROR_CODES = new Set([
  "ETIMEDOUT",
  "ECONNRESET",
  "EPIPE",
  "ESOCKET",
  "ECONNECTION",
  "EAI_AGAIN",
  "ENOTFOUND",
]);

/**
 * Xác định lỗi SMTP/mạng có phải lỗi tạm thời (chưa tiếp nhận thư) hay không.
 * Chỉ retry khi SMTP chưa xác nhận tiếp nhận (lỗi mạng hoặc mã phản hồi 4xx).
 * Không retry khi lỗi vĩnh viễn (5xx, sai địa chỉ, sai thông tin xác thực...).
 */
export const isTransientSmtpError = (err) => {
  if (!err) return false;
  if (err.code && TRANSIENT_SMTP_ERROR_CODES.has(String(err.code).toUpperCase())) {
    return true;
  }
  const responseCode = Number(err.responseCode);
  if (Number.isFinite(responseCode) && responseCode >= 400 && responseCode < 500) {
    return true;
  }
  return false;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const sendMailWithTransientRetry = async (
  activeTransporter,
  mailOptions,
  { maxRetries = 2, baseDelayMs = 1000 } = {}
) => {
  let attempt = 0;
  while (true) {
    try {
      const info = await activeTransporter.sendMail(mailOptions);
      return { info, attempts: attempt + 1 };
    } catch (err) {
      if (attempt < maxRetries && isTransientSmtpError(err)) {
        attempt += 1;
        const delayMs = baseDelayMs * attempt;
        console.warn(
          `[EmailService] Transient SMTP error for ${mailOptions.to} (attempt ${attempt}/${maxRetries}, code=${err.code || err.responseCode}): ${err.message}. Retrying in ${delayMs}ms...`
        );
        await sleep(delayMs);
        continue;
      }
      throw err;
    }
  }
};

const getTransporter = () => {
  if (transporter) return transporter;

  const {
    SMTP_HOST,
    SMTP_PORT,
    SMTP_USER,
    SMTP_PASS,
    SMTP_SECURE,
  } = process.env;

  if (SMTP_HOST && SMTP_USER && SMTP_PASS) {
    try {
      const maxConnections = parsePositiveInt(process.env.SMTP_MAX_CONNECTIONS, 3);
      const maxMessages = parsePositiveInt(process.env.SMTP_MAX_MESSAGES, 100);
      const rateLimit = parsePositiveInt(process.env.SMTP_RATE_LIMIT, 5);

      transporter = nodemailer.createTransport({
        pool: true,
        maxConnections,
        maxMessages,
        rateDelta: 1000,
        rateLimit,
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 30000,
        host: SMTP_HOST,
        port: Number(SMTP_PORT) || 587,
        secure: SMTP_SECURE === "true" || SMTP_PORT === "465",
        auth: {
          user: SMTP_USER,
          pass: SMTP_PASS,
        },
        tls: {
          rejectUnauthorized: process.env.SMTP_REJECT_UNAUTHORIZED !== "false",
        },
      });
      console.log(
        `[EmailService] Pooled SMTP Transporter configured for: ${SMTP_USER}@${SMTP_HOST} (maxConnections=${maxConnections}, rateLimit=${rateLimit}/s)`
      );
    } catch (err) {
      console.warn("[EmailService] Failed to initialize SMTP Transporter:", err.message);
      transporter = null;
    }
  }

  return transporter;
};

/**
 * Format thời gian tiếng Việt
 */
const formatVietnameseDateTime = (date = new Date()) => {
  return new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "full",
    timeStyle: "medium",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(date);
};

/**
 * Map loại thông báo sang nhãn tiếng Việt
 */
const getTypeLabel = (type) => {
  switch (type) {
    case "THESIS":
      return "Khóa Luận Tốt Nghiệp";
    case "THESIS_PROGRESS":
      return "Tiến Độ & Nhật Ký KLTN";
    case "INTERNSHIP":
      return "Thực Tập Doanh Nghiệp";
    case "INTERNSHIP_REPORT":
      return "Báo Cáo Thực Tập";
    case "EVALUATION":
      return "Đánh Giá Thực Tập";
    case "NEWS":
      return "Bản Tin & Sự Kiện";
    case "SCHEDULE":
      return "Lịch Trình Đào Tạo";
    case "SYSTEM":
    default:
      return "Hệ Thống";
  }
};

/**
 * Gửi email thông báo cá nhân
 * @param {Object} params
 * @param {string} params.to - Email người nhận
 * @param {string} params.recipientName - Tên người nhận
 * @param {string} params.title - Tiêu đề thông báo
 * @param {string} params.message - Nội dung thông báo
 * @param {string} [params.link] - Đường dẫn xem chi tiết (nội bộ hệ thống)
 * @param {string} [params.priority] - Mức độ ưu tiên (LOW, NORMAL, HIGH, URGENT)
 * @param {string} [params.type] - Loại thông báo
 */
export const sendNotificationEmail = async ({
  to,
  recipientName = "Quý Thầy/Cô và Sinh viên",
  title,
  message,
  link = null,
  priority = "NORMAL",
  type = "SYSTEM",
}) => {
  if (!to || !to.trim() || !title || !message) {
    console.warn("[EmailService] Missing required email parameters (to, title, message).");
    return { success: false, reason: "Missing parameters" };
  }

  // Bảo vệ đa tầng: Kiểm tra công tắc tổng hệ thống
  const settings = await emailSettingService.getEmailSettings().catch(() => null);
  if (settings && !settings.isMasterEnabled) {
    return { success: false, disabled: true, error: "Hệ thống đang tạm tắt toàn bộ email theo cấu hình của Quản trị viên." };
  }

  const sanitizeActionUrl = (rawLink, baseUrl) => {
    const cleanBase = String(baseUrl || "http://localhost:5173").replace(/\/+$/, "");
    if (!rawLink || typeof rawLink !== "string") return cleanBase;
    const trimmed = rawLink.trim();
    if (!trimmed) return cleanBase;
    // Chỉ cho phép đường dẫn tương đối nội bộ (không phải protocol-relative //)
    if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
      return `${cleanBase}${trimmed}`;
    }
    // Hoặc URL tuyệt đối có đúng origin với frontendBaseUrl
    try {
      const baseOrigin = new URL(cleanBase).origin;
      const parsed = new URL(trimmed);
      if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.origin === baseOrigin) {
        return parsed.toString();
      }
    } catch {
      // ignore invalid URL
    }
    return cleanBase;
  };

  const targetEmail = to.trim();
  const frontendBaseUrl = process.env.APP_FRONTEND_URL || "http://localhost:5173";
  const actionUrl = sanitizeActionUrl(link, frontendBaseUrl);
  const sentTimeStr = formatVietnameseDateTime(new Date());
  const typeLabel = getTypeLabel(type);
  const fromAddress = process.env.SMTP_FROM || `"Hệ Thống KLTN & TTDN - IUH" <${process.env.SMTP_USER || "no-reply@iuh.edu.vn"}>`;

  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  const safeRecipientName = escapeHtml(recipientName);
  const safeTypeLabel = escapeHtml(typeLabel);
  const safeSentTimeStr = escapeHtml(sentTimeStr);
  const safeActionUrl = escapeHtml(actionUrl);

  // HTML Template chuyên nghiệp chuẩn giao diện IUH
  const htmlContent = `
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #1e293b; background-color: #f8fafc; margin: 0; padding: 0; }
    .container { max-width: 600px; margin: 24px auto; background: #ffffff; border-radius: 16px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05); }
    .header { background: linear-gradient(135deg, #0d2a75 0%, #123891 100%); color: #ffffff; padding: 24px 32px; text-align: center; }
    .header h1 { margin: 0; font-size: 16px; font-weight: 800; letter-spacing: 0.5px; text-transform: uppercase; color: #ffffff; }
    .header p { margin: 6px 0 0 0; font-size: 12px; color: #cbd5e1; }
    .badge { display: inline-block; background: #ECA124; color: #0f172a; font-weight: 700; font-size: 11px; padding: 3px 10px; border-radius: 20px; margin-top: 10px; text-transform: uppercase; }
    .content { padding: 32px; }
    .greeting { font-size: 15px; font-weight: 600; color: #0f172a; margin-bottom: 16px; }
    .notification-box { background: #f8fafc; border-left: 4px solid #123891; border-radius: 8px; padding: 18px 20px; margin: 20px 0; border: 1px solid #e2e8f0; border-left-width: 4px; }
    .notif-title { font-size: 15px; font-weight: 700; color: #0f172a; margin-bottom: 8px; }
    .notif-message { font-size: 14px; color: #334155; white-space: pre-line; line-height: 1.6; }
    .notif-time { font-size: 12px; color: #64748b; margin-top: 12px; font-style: italic; }
    .btn-container { text-align: center; margin: 32px 0 20px 0; }
    .btn { display: inline-block; background: #123891; color: #ffffff !important; font-weight: 700; font-size: 14px; text-decoration: none; padding: 12px 28px; border-radius: 10px; box-shadow: 0 2px 4px rgba(18, 56, 145, 0.2); }
    .footer { background: #f1f5f9; padding: 20px 32px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; }
    .footer p { margin: 4px 0; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>KHOA CÔNG NGHỆ THÔNG TIN - ĐH CÔNG NGHIỆP TP.HCM</h1>
      <p>CỔNG QUẢN LÝ THỰC TẬP DOANH NGHIỆP & KHÓA LUẬN TỐT NGHIỆP</p>
      <div class="badge">${safeTypeLabel}</div>
    </div>
    
    <div class="content">
      <div class="greeting">Xin chào ${safeRecipientName},</div>
      <p style="font-size: 14px; color: #475569; margin: 0 0 12px 0;">
        Hệ thống vừa ghi nhận một thông báo mới liên quan đến tài khoản của bạn:
      </p>
      
      <div class="notification-box">
        <div class="notif-title">${safeTitle}</div>
        <div class="notif-message">${safeMessage}</div>
        <div class="notif-time">🕒 Thời gian: ${safeSentTimeStr}</div>
      </div>

      <div class="btn-container">
        <a href="${safeActionUrl}" target="_blank" class="btn">
          Truy cập Hệ thống để xem chi tiết &rarr;
        </a>
      </div>

      <p style="font-size: 12px; color: #64748b; text-align: center; margin: 0;">
        Nếu nút bấm trên không hoạt động, bạn có thể truy cập qua liên kết: <br/>
        <a href="${safeActionUrl}" style="color: #123891; word-break: break-all;">${safeActionUrl}</a>
      </p>
    </div>

    <div class="footer">
      <p><strong>Khoa Công nghệ Thông tin - Đại học Công nghiệp TP.HCM (IUH)</strong></p>
      <p>Số 12 Nguyễn Văn Bảo, Phường 4, Quận Gò Vấp, TP. Hồ Chí Minh</p>
      <p style="margin-top: 10px; color: #94a3b8;">
        Đây là email thông báo tự động từ hệ thống. Vui lòng không trả lời trực tiếp email này.
      </p>
    </div>
  </div>
</body>
</html>
  `;

  const textContent = `
[HỆ THỐNG KLTN & TTDN - KHOA CNTT IUH]
THÔNG BÁO: ${title}

Xin chào ${recipientName},

Nội dung:
${message}

Thời gian: ${sentTimeStr}
Loại thông báo: ${typeLabel}

Truy cập xem chi tiết tại: ${actionUrl}
--------------------------------------------------
Email tự động từ Hệ thống Quản lý Thực tập & Khóa luận Tốt nghiệp IUH.
  `;

  const mailOptions = {
    from: fromAddress,
    to: targetEmail,
    subject: `[Hệ thống KLTN/TTDN] ${title}`,
    text: textContent,
    html: htmlContent,
  };

  try {
    const activeTransporter = getTransporter();
    if (activeTransporter) {
      const info = await activeTransporter.sendMail(mailOptions);
      console.log(`[EmailService] Email sent successfully to ${targetEmail} (MessageId: ${info.messageId})`);
      return { success: true, messageId: info.messageId };
    } else {
      // Fallback khi chưa cấu hình SMTP: Log console chi tiết
      console.log(`\n================== [EMAIL NOTIFICATION DISPATCHED] ==================`);
      console.log(`To: ${targetEmail} (${recipientName})`);
      console.log(`Subject: [Hệ thống KLTN/TTDN] ${title}`);
      console.log(`Type: ${typeLabel} | Priority: ${priority}`);
      console.log(`Message: ${message}`);
      console.log(`Link: ${actionUrl}`);
      console.log(`Time: ${sentTimeStr}`);
      console.log(`Status: SIMULATED (Configure SMTP in .env for live dispatch)`);
      console.log(`=====================================================================\n`);
      return { success: true, simulated: true };
    }
  } catch (error) {
    console.error(`[EmailService] Failed to send email to ${targetEmail}:`, error.message);
    // Bắt lỗi an toàn, không làm hỏng nghiệp vụ chính
    return { success: false, error: error.message };
  }
};

/**
 * Gửi email đặt lại mật khẩu mới cho Sinh viên hoặc Giảng viên
 */
export const sendPasswordResetEmail = async ({
  to,
  recipientName = "Người dùng",
  accountCode,
  studentCode,
  role = "STUDENT",
  roleLabel,
  newPassword,
}) => {
  if (!to || !newPassword) {
    throw new Error("Email người nhận và mật khẩu mới không được để trống");
  }

  // Bảo vệ đa tầng: Kiểm tra công tắc tổng hệ thống
  const settings = await emailSettingService.getEmailSettings().catch(() => null);
  if (settings && !settings.isMasterEnabled) {
    return { success: false, disabled: true, error: "Hệ thống đang tạm tắt toàn bộ email theo cấu hình của Quản trị viên." };
  }

  const codeDisplay = accountCode || studentCode || "—";
  const isStaff = role === "LECTURER" || role === "TBM";
  const defaultTitle = role === "TBM" ? "Trưởng bộ môn" : isStaff ? "Giảng viên" : "Sinh viên";
  const userTypeTitle = roleLabel || defaultTitle;
  const codeTitle = isStaff ? "Mã giảng viên" : "Mã số sinh viên (MSSV)";

  const targetEmail = to.trim();
  const frontendBaseUrl = process.env.APP_FRONTEND_URL || "http://localhost:5173";
  const sentTimeStr = formatVietnameseDateTime(new Date());
  const fromAddress = process.env.SMTP_FROM || `"Hệ Thống KLTN & TTDN - IUH" <${process.env.SMTP_USER || "no-reply@iuh.edu.vn"}>`;

  const htmlContent = `
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <title>Đặt lại mật khẩu tài khoản ${escapeHtml(userTypeTitle)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #1e293b; background-color: #f8fafc; margin: 0; padding: 0; }
    .container { max-width: 600px; margin: 24px auto; background: #ffffff; border-radius: 16px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05); }
    .header { background: linear-gradient(135deg, #0d2a75 0%, #123891 100%); color: #ffffff; padding: 24px 32px; text-align: center; }
    .header h1 { margin: 0; font-size: 16px; font-weight: 800; text-transform: uppercase; color: #ffffff; }
    .content { padding: 32px; }
    .greeting { font-size: 15px; font-weight: 600; color: #0f172a; margin-bottom: 16px; }
    .credential-box { background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 12px; padding: 20px; margin: 20px 0; }
    .password-badge { font-family: monospace; font-size: 18px; font-weight: 700; color: #15803d; letter-spacing: 1px; background: #ffffff; padding: 4px 12px; border-radius: 6px; border: 1px dashed #86efac; display: inline-block; }
    .warning-box { background: #fffbeb; border-left: 4px solid #f59e0b; padding: 12px 16px; border-radius: 6px; margin: 20px 0; font-size: 13px; color: #b45309; }
    .btn-container { text-align: center; margin: 28px 0; }
    .btn { display: inline-block; background: #123891; color: #ffffff !important; font-weight: 700; font-size: 14px; text-decoration: none; padding: 12px 28px; border-radius: 10px; }
    .footer { background: #f1f5f9; padding: 20px 32px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>KHOA CÔNG NGHỆ THÔNG TIN - ĐH CÔNG NGHIỆP TP.HCM</h1>
      <p style="margin: 6px 0 0 0; font-size: 12px; color: #cbd5e1;">CỔNG QUẢN LÝ THỰC TẬP & KHÓA LUẬN TỐT NGHIỆP</p>
    </div>
    <div class="content">
      <div class="greeting">Xin chào ${escapeHtml(recipientName)},</div>
      <p style="font-size: 14px; color: #475569;">
        Quản trị viên hệ thống đã đặt lại mật khẩu cho tài khoản ${escapeHtml(userTypeTitle.toLowerCase())} của bạn. Dưới đây là thông tin đăng nhập mới:
      </p>

      <div class="credential-box">
        <p style="margin: 4px 0; font-size: 14px;"><strong>${escapeHtml(codeTitle)}:</strong> <span style="font-family: monospace;">${escapeHtml(codeDisplay)}</span></p>
        <p style="margin: 4px 0; font-size: 14px;"><strong>Email:</strong> ${escapeHtml(targetEmail)}</p>
        <div style="margin-top: 12px;">
          <strong style="font-size: 14px; display: block; margin-bottom: 6px;">Mật khẩu mới:</strong>
          <span class="password-badge">${escapeHtml(newPassword)}</span>
        </div>
      </div>

      <div class="warning-box">
        <strong>⚠️ Lưu ý bảo mật quan trọng:</strong>
        <p style="margin: 4px 0 0 0;">
          Vì lý do an toàn, hệ thống sẽ yêu cầu bạn đổi mật khẩu mới ngay trong lần đăng nhập đầu tiên. Tuyệt đối không chia sẻ mật khẩu này cho bất kỳ ai.
        </p>
      </div>

      <div class="btn-container">
        <a href="${frontendBaseUrl}" target="_blank" class="btn">
          Đăng nhập hệ thống ngay &rarr;
        </a>
      </div>

      <p style="font-size: 12px; color: #94a3b8; text-align: center; margin: 0;">
        Thời gian gửi: ${sentTimeStr}
      </p>
    </div>
    <div class="footer">
      <p><strong>Khoa Công nghệ Thông tin – Trường Đại học Công nghiệp TP. Hồ Chí Minh</strong></p>
      <p>Số 12 Nguyễn Văn Bảo, Phường Hạnh Thông, TP. Hồ Chí Minh</p>
    </div>
  </div>
</body>
</html>
  `;

  const textContent = `
[KHOA CNTT - ĐH CÔNG NGHIỆP TP.HCM] ĐẶT LẠI MẬT KHẨU TÀI KHOẢN ${userTypeTitle.toUpperCase()}

Xin chào ${recipientName},
Quản trị viên đã đặt lại mật khẩu cho tài khoản ${userTypeTitle.toLowerCase()} của bạn.

Thông tin đăng nhập:
- ${codeTitle}: ${codeDisplay}
- Email: ${targetEmail}
- Mật khẩu mới: ${newPassword}

* Lưu ý: Bạn sẽ được yêu cầu đổi mật khẩu ở lần đăng nhập tiếp theo.
Đăng nhập tại: ${frontendBaseUrl}
Thời gian: ${sentTimeStr}
  `;

  const mailOptions = {
    from: fromAddress,
    to: targetEmail,
    subject: `[Hệ thống KLTN/TTDN] Đặt lại mật khẩu tài khoản ${userTypeTitle.toLowerCase()} ${codeDisplay}`,
    text: textContent,
    html: htmlContent,
  };

  const activeTransporter = getTransporter();
  if (activeTransporter) {
    try {
      const info = await activeTransporter.sendMail(mailOptions);
      console.log(`[EmailService] Password reset email accepted by SMTP for ${targetEmail} (MessageId: ${info.messageId})`);
      return { success: true, messageId: info.messageId };
    } catch (err) {
      console.error(`[EmailService] SMTP rejected password reset email for ${targetEmail}:`, err.message);
      return { success: false, error: err.message };
    }
  } else {
    console.log(`\n================== [PASSWORD RESET EMAIL SIMULATED] ==================`);
    console.log(`To: ${targetEmail} (${recipientName})`);
    console.log(`Role: ${userTypeTitle}`);
    console.log(`Account Code: ${codeDisplay}`);
    console.log(`Status: SIMULATED (SMTP not configured; password redacted from logs)`);
    console.log(`======================================================================\n`);
    return { success: true, simulated: true };
  }
};

/**
 * Gửi email cấp tài khoản mới cho Sinh viên hoặc Giảng viên
 */
export const sendAccountCreationEmail = async ({
  to,
  recipientName,
  studentCode,
  lecturerCode,
  code,
  password,
  className,
  role = "STUDENT",
  skipSettingsCheck = false,
  retryOnTransient = false,
  maxRetries = 2,
}) => {
  if (!to || !password) return { success: false, reason: "Missing parameters" };

  // Bảo vệ đa tầng: Kiểm tra công tắc tổng hệ thống (trừ khi caller đã kiểm tra ở đầu batch)
  if (!skipSettingsCheck) {
    const settings = await emailSettingService.getEmailSettings().catch(() => null);
    if (settings && !settings.isMasterEnabled) {
      return { success: false, disabled: true, error: "Hệ thống đang tạm tắt toàn bộ email theo cấu hình của Quản trị viên." };
    }
  }

  const isStaff = role === "LECTURER" || role === "TBM";
  const roleTitle = role === "TBM" ? "Trưởng bộ môn" : isStaff ? "Giảng viên" : "Sinh viên";
  const finalRecipientName = recipientName || roleTitle;
  const greeting = isStaff ? `Xin chào Quý Thầy/Cô ${finalRecipientName},` : `Xin chào ${finalRecipientName},`;
  const codeLabel = isStaff ? "Mã giảng viên" : "Mã số sinh viên (MSSV)";
  const codeValue = (isStaff ? (lecturerCode || code || studentCode) : (studentCode || code || lecturerCode)) || "—";

  const targetEmail = to.trim();
  const frontendBaseUrl = process.env.APP_FRONTEND_URL || "http://localhost:5173";
  const sentTimeStr = formatVietnameseDateTime(new Date());
  const fromAddress = process.env.SMTP_FROM || `"Hệ Thống KLTN & TTDN - IUH" <${process.env.SMTP_USER || "no-reply@iuh.edu.vn"}>`;

  const htmlContent = `
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <title>Thông tin tài khoản ${roleTitle} mới</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #1e293b; background-color: #f8fafc; margin: 0; padding: 0; }
    .container { max-width: 600px; margin: 24px auto; background: #ffffff; border-radius: 16px; overflow: hidden; border: 1px solid #e2e8f0; }
    .header { background: linear-gradient(135deg, #0d2a75 0%, #123891 100%); color: #ffffff; padding: 24px 32px; text-align: center; }
    .content { padding: 32px; }
    .credential-box { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 12px; padding: 20px; margin: 20px 0; }
    .password-badge { font-family: monospace; font-size: 18px; font-weight: 700; color: #1d4ed8; letter-spacing: 1px; background: #ffffff; padding: 4px 12px; border-radius: 6px; border: 1px dashed #93c5fd; display: inline-block; }
    .btn { display: inline-block; background: #123891; color: #ffffff !important; font-weight: 700; font-size: 14px; text-decoration: none; padding: 12px 28px; border-radius: 10px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1 style="margin: 0; font-size: 16px; color: #ffffff;">KHOA CÔNG NGHỆ THÔNG TIN - ĐH CÔNG NGHIỆP TP.HCM</h1>
      <p style="margin: 6px 0 0 0; font-size: 12px; color: #cbd5e1;">CỔNG QUẢN LÝ THỰC TẬP & KHÓA LUẬN TỐT NGHIỆP</p>
    </div>
    <div class="content">
      <p>${escapeHtml(greeting)}</p>
      <p>Tài khoản ${escapeHtml(roleTitle.toLowerCase())} của bạn đã được khởi tạo trên Hệ thống Quản lý TTDN & KLTN:</p>
      <div class="credential-box">
        <p style="margin: 4px 0;"><strong>${escapeHtml(codeLabel)}:</strong> <span style="font-family: monospace;">${escapeHtml(codeValue)}</span></p>
        ${!isStaff && className ? `<p style="margin: 4px 0;"><strong>Lớp học:</strong> ${escapeHtml(className)}</p>` : ''}
        <p style="margin: 4px 0;"><strong>Email đăng nhập:</strong> ${escapeHtml(targetEmail)}</p>
        <div style="margin-top: 10px;">
          <strong>Mật khẩu khởi tạo:</strong> <span class="password-badge">${escapeHtml(password)}</span>
        </div>
      </div>
      <p style="font-size: 13px; color: #b45309; background: #fffbeb; padding: 10px; border-radius: 8px;">
        ⚠️ Bạn sẽ được yêu cầu đổi mật khẩu ở lần đăng nhập đầu tiên.
      </p>
      <div style="text-align: center; margin: 24px 0;">
        <a href="${frontendBaseUrl}" target="_blank" class="btn">Đăng nhập ngay &rarr;</a>
      </div>
      <p style="font-size: 11px; color: #94a3b8; text-align: center;">Thời gian: ${sentTimeStr}</p>
    </div>
  </div>
</body>
</html>
  `;

  const textContent = `
[KHOA CNTT - ĐH CÔNG NGHIỆP TP.HCM] THÔNG TIN TÀI KHOẢN ${roleTitle.toUpperCase()} MỚI

${greeting}
Tài khoản ${roleTitle.toLowerCase()} của bạn đã được khởi tạo trên Hệ thống Quản lý TTDN & KLTN:
- ${codeLabel}: ${codeValue}
${!isStaff && className ? `- Lớp học: ${className}\n` : ''}- Email đăng nhập: ${targetEmail}
- Mật khẩu khởi tạo: ${password}

* Lưu ý: Bạn sẽ được yêu cầu đổi mật khẩu ở lần đăng nhập đầu tiên.
Đăng nhập tại: ${frontendBaseUrl}
Thời gian: ${sentTimeStr}
  `;

  try {
    const activeTransporter = getTransporter();
    if (activeTransporter) {
      const mailOptions = {
        from: fromAddress,
        to: targetEmail,
        subject: `[Cổng thông tin TTDN & KLTN] Thông tin tài khoản ${roleTitle}`,
        text: textContent,
        html: htmlContent,
      };
      const info = retryOnTransient
        ? (await sendMailWithTransientRetry(activeTransporter, mailOptions, { maxRetries })).info
        : await activeTransporter.sendMail(mailOptions);
      console.log(`[EmailService] Account creation email accepted by SMTP for ${targetEmail} (MessageId: ${info?.messageId})`);
      return { success: true, messageId: info?.messageId };
    } else {
      console.log(`[EmailService Simulated] Account creation email skipped (SMTP not configured) for ${targetEmail} (${codeLabel}: ${codeValue})`);
      return { success: true, simulated: true };
    }
  } catch (err) {
    console.error(`[EmailService] Failed to send account creation email to ${targetEmail}:`, err.message);
    return { success: false, error: err.message, transient: isTransientSmtpError(err) };
  }
};

/**
 * Gửi email thông tin tài khoản đăng ký mới cho Sinh viên
 */
export const sendStudentRegistrationEmail = async ({
  to,
  studentCode,
  password,
}) => {
  if (!to || !password || !studentCode) {
    return { success: false, reason: "Missing parameters" };
  }

  // Bảo vệ đa tầng: Kiểm tra công tắc tổng hệ thống
  const settings = await emailSettingService.getEmailSettings().catch(() => null);
  if (settings && !settings.isMasterEnabled) {
    return {
      success: false,
      disabled: true,
      error: "Hệ thống đang tạm tắt toàn bộ email theo cấu hình của Quản trị viên.",
    };
  }

  const targetEmail = to.trim();
  const frontendBaseUrl = process.env.APP_FRONTEND_URL || "http://localhost:5173";
  const sentTimeStr = formatVietnameseDateTime(new Date());
  const fromAddress =
    process.env.SMTP_FROM ||
    `"Hệ Thống KLTN & TTDN - IUH" <${process.env.SMTP_USER || "no-reply@iuh.edu.vn"}>`;

  const htmlContent = `
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <title>Thông tin tài khoản hệ thống quản lý TTDN/KLTN IUH</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #1e293b; background-color: #f8fafc; margin: 0; padding: 0; }
    .container { max-width: 600px; margin: 24px auto; background: #ffffff; border-radius: 16px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05); }
    .header { background: linear-gradient(135deg, #0d2a75 0%, #123891 100%); color: #ffffff; padding: 24px 32px; text-align: center; }
    .header h1 { margin: 0; font-size: 16px; font-weight: 800; text-transform: uppercase; color: #ffffff; }
    .header p { margin: 6px 0 0 0; font-size: 12px; color: #cbd5e1; }
    .content { padding: 32px; }
    .greeting { font-size: 15px; font-weight: 600; color: #0f172a; margin-bottom: 16px; }
    .credential-box { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 12px; padding: 20px; margin: 20px 0; }
    .password-badge { font-family: monospace; font-size: 18px; font-weight: 700; color: #1d4ed8; letter-spacing: 1px; background: #ffffff; padding: 4px 12px; border-radius: 6px; border: 1px dashed #93c5fd; display: inline-block; }
    .notice-box { background: #fffbeb; border-left: 4px solid #f59e0b; padding: 14px 18px; border-radius: 8px; margin: 20px 0; font-size: 13px; color: #92400e; }
    .btn-container { text-align: center; margin: 28px 0; }
    .btn { display: inline-block; background: #123891; color: #ffffff !important; font-weight: 700; font-size: 14px; text-decoration: none; padding: 12px 28px; border-radius: 10px; }
    .guide-list { margin: 12px 0; padding-left: 20px; font-size: 13px; color: #334155; }
    .guide-list li { margin-bottom: 8px; }
    .footer { background: #f1f5f9; padding: 20px 32px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>KHOA CÔNG NGHỆ THÔNG TIN - ĐH CÔNG NGHIỆP TP.HCM</h1>
      <p>CỔNG QUẢN LÝ THỰC TẬP DOANH NGHIỆP & KHÓA LUẬN TỐT NGHIỆP</p>
    </div>
    <div class="content">
      <div class="greeting">Xin chào Sinh viên (MSSV: ${escapeHtml(studentCode)}),</div>
      <p style="font-size: 14px; color: #334155;">
        Chúc mừng bạn đã đăng ký tài khoản thành công trên Hệ thống Quản lý Thực tập Doanh nghiệp và Khóa luận Tốt nghiệp (TTDN/KLTN) IUH.
      </p>

      <div class="credential-box">
        <p style="margin: 4px 0; font-size: 14px;"><strong>Tên đăng nhập (Username):</strong> <span style="font-family: monospace; font-weight: bold; color: #0d2a75;">${escapeHtml(studentCode)}</span></p>
        <p style="margin: 4px 0; font-size: 14px;"><strong>Email sinh viên:</strong> ${escapeHtml(targetEmail)}</p>
        <div style="margin-top: 12px;">
          <strong style="font-size: 14px; display: block; margin-bottom: 6px;">Mật khẩu ban đầu:</strong>
          <span class="password-badge">${escapeHtml(password)}</span>
        </div>
      </div>

      <div class="notice-box">
        <strong style="display: block; margin-bottom: 6px;">📌 Hướng dẫn đăng nhập lần đầu & Quy định bắt buộc:</strong>
        <ol class="guide-list" style="margin: 6px 0 0 0; padding-left: 20px;">
          <li><strong>Đăng nhập hệ thống:</strong> Sử dụng Tên đăng nhập là MSSV và mật khẩu ban đầu được cấp ở trên.</li>
          <li><strong>Bắt buộc hoàn thiện Profile:</strong> Ngay sau khi đăng nhập lần đầu, bạn bắt buộc phải cập nhật đầy đủ thông tin cá nhân và học vụ (Họ và tên, Email liên hệ, Số điện thoại, Lớp danh nghĩa, GPA, Tín chỉ tích lũy) trong trang Hồ sơ cá nhân trước khi có thể sử dụng các chức năng nghiệp vụ khác của hệ thống.</li>
          <li><strong>Đổi mật khẩu:</strong> Chúng tôi khuyến nghị bạn nên đổi mật khẩu mới ngay sau khi đăng nhập để đảm bảo an toàn tài khoản.</li>
        </ol>
      </div>

      <div class="btn-container">
        <a href="${frontendBaseUrl}" target="_blank" class="btn">
          Đăng nhập hệ thống ngay &rarr;
        </a>
      </div>

      <p style="font-size: 12px; color: #94a3b8; text-align: center; margin: 0;">
        Thời gian gửi: ${sentTimeStr}
      </p>
    </div>
    <div class="footer">
      <p><strong>Khoa Công nghệ Thông tin – Trường Đại học Công nghiệp TP. Hồ Chí Minh</strong></p>
      <p>Số 12 Nguyễn Văn Bảo, Phường 4, Quận Gò Vấp, TP. Hồ Chí Minh</p>
      <p style="margin-top: 8px; color: #94a3b8;">Đây là email tự động từ hệ thống. Vui lòng không trả lời trực tiếp email này.</p>
    </div>
  </div>
</body>
</html>
  `;

  const textContent = `
[KHOA CNTT - ĐH CÔNG NGHIỆP TP.HCM] THÔNG TIN TÀI KHOẢN HỆ THỐNG QUẢN LÝ TTDN/KLTN IUH

Xin chào Sinh viên (MSSV: ${studentCode}),

Chúc mừng bạn đã đăng ký tài khoản thành công trên Hệ thống Quản lý Thực tập Doanh nghiệp và Khóa luận Tốt nghiệp IUH.

Thông tin tài khoản:
- Username (MSSV): ${studentCode}
- Email sinh viên: ${targetEmail}
- Mật khẩu ban đầu: ${password}

HƯỚNG DẪN ĐĂNG NHẬP VÀ QUY ĐỊNH BẮT BUỘC:
1. Đăng nhập hệ thống bằng Tên đăng nhập là MSSV và mật khẩu ban đầu ở trên.
2. Bắt buộc hoàn thiện thông tin Profile cá nhân (Họ tên, email, SĐT, lớp, GPA, tín chỉ) trước khi sử dụng các chức năng khác.
3. Khuyến nghị đổi mật khẩu sau khi đăng nhập lần đầu.

Đăng nhập tại: ${frontendBaseUrl}
Thời gian: ${sentTimeStr}
  `;

  const mailOptions = {
    from: fromAddress,
    to: targetEmail,
    subject: "Thông tin tài khoản hệ thống quản lý TTDN/KLTN IUH",
    text: textContent,
    html: htmlContent,
  };

  try {
    const activeTransporter = getTransporter();
    if (activeTransporter) {
      const info = await activeTransporter.sendMail(mailOptions);
      console.log(`[EmailService] Student registration email sent to ${targetEmail} (MessageId: ${info?.messageId})`);
      return { success: true, messageId: info?.messageId };
    } else {
      console.log(`[EmailService Simulated] Student registration email dispatched to ${targetEmail} (MSSV: ${studentCode})`);
      return { success: true, simulated: true };
    }
  } catch (err) {
    console.error(`[EmailService] Failed to send student registration email to ${targetEmail}:`, err.message);
    return { success: false, error: err.message };
  }
};

export default {
  sendNotificationEmail,
  sendPasswordResetEmail,
  sendAccountCreationEmail,
  sendStudentRegistrationEmail,
  isTransientSmtpError,
};
