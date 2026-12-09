import mongoose from "mongoose";

const importJobItemSchema = new mongoose.Schema(
  {
    mssv: { type: String, required: true, trim: true },
    fullName: { type: String, default: "", trim: true },
    email: { type: String, default: "", trim: true, lowercase: true },
    className: { type: String, default: "", trim: true },
    accountStatus: {
      type: String,
      enum: ["PENDING", "CREATED", "SKIPPED", "FAILED"],
      default: "PENDING",
    },
    emailStatus: {
      type: String,
      enum: ["PENDING", "SENDING", "SENT", "FAILED", "UNKNOWN", "DISABLED", "SKIPPED"],
      default: "PENDING",
    },
    accountError: { type: String, default: null },
    emailError: { type: String, default: null },
    emailMessageId: { type: String, default: null },
  },
  { _id: false }
);

const studentImportJobSchema = new mongoose.Schema(
  {
    jobId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    idempotencyKey: {
      type: String,
      default: null,
      index: { sparse: true },
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    createdByRole: {
      type: String,
      enum: ["ADMIN", "TBM"],
      required: true,
    },
    status: {
      type: String,
      enum: ["QUEUED", "CREATING_ACCOUNTS", "SENDING_EMAILS", "COMPLETED", "INTERRUPTED", "FAILED"],
      default: "QUEUED",
      index: true,
    },
    message: {
      type: String,
      default: "",
    },
    summary: {
      totalRequested: { type: Number, default: 0 },
      processedAccounts: { type: Number, default: 0 },
      created: { type: Number, default: 0 },
      skipped: { type: Number, default: 0 },
      errorsCount: { type: Number, default: 0 },
      emailTotal: { type: Number, default: 0 },
      emailProcessed: { type: Number, default: 0 },
      emailSuccess: { type: Number, default: 0 },
      emailFailed: { type: Number, default: 0 },
      emailUnknown: { type: Number, default: 0 },
      emailDisabled: { type: Boolean, default: false },
    },
    timings: {
      validationMs: { type: Number, default: 0 },
      hashingMs: { type: Number, default: 0 },
      userInsertMs: { type: Number, default: 0 },
      studentInsertMs: { type: Number, default: 0 },
      emailMs: { type: Number, default: 0 },
      totalMs: { type: Number, default: 0 },
    },
    // Danh sách _id User của batch đang ghi dở để khôi phục/dọn orphan nếu server restart đột ngột
    pendingBatchUserIds: {
      type: [mongoose.Schema.Types.ObjectId],
      default: [],
    },
    // Tập MSSV và Email đang được khóa bởi job active để chống import trùng
    lockedMssvs: {
      type: [String],
      default: [],
    },
    lockedEmails: {
      type: [String],
      default: [],
    },
    // Danh sách kết quả từng dòng (TUYỆT ĐỐI KHÔNG lưu mật khẩu plaintext)
    items: {
      type: [importJobItemSchema],
      default: [],
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    finishedAt: {
      type: Date,
      default: null,
    },
    lastHeartbeatAt: {
      type: Date,
      default: Date.now,
    },
    // Chỉ gán ngày hết hạn (7 ngày) khi job COMPLETED và không còn emailFailed/emailUnknown
    // Các job đang chạy, bị gián đoạn hoặc còn email lỗi giữ expiresAt = null để không bao giờ bị TTL xóa
    expiresAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

studentImportJobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
studentImportJobSchema.index({ status: 1, lockedMssvs: 1 });
studentImportJobSchema.index({ status: 1, lockedEmails: 1 });

const StudentImportJob = mongoose.model("StudentImportJob", studentImportJobSchema);

export default StudentImportJob;
