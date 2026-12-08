import mongoose from "mongoose";

const councilSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Tên phòng hội đồng là bắt buộc"],
      trim: true,
    },
    room: {
      type: String,
      trim: true,
      default: "",
    },
    type: {
      type: String,
      enum: ["ORAL", "POSTER"],
      default: "ORAL",
    },
    academicTermId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AcademicTerm",
      default: null,
    },
    reportDate: {
      type: Date,
      default: null,
    },
    reportStartTime: {
      type: String,
      default: "",
    },
    reportEndTime: {
      type: String,
      default: "",
    },
    reportTime: {
      type: String,
      default: "",
    },
    description: {
      type: String,
      trim: true,
      default: "",
    },
    lecturers: [
      {
        lecturerId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Lecturer",
          required: true,
        },
        role: {
          type: String,
          default: "",
        },
        score: {
          type: Number,
          default: null,
        },
      },
    ],
    status: {
      type: String,
      enum: ["UPCOMING", "IN_PROGRESS", "COMPLETED", "ARCHIVED"],
      default: "UPCOMING",
      index: true,
    },
    previousStatus: {
      type: String,
      enum: ["UPCOMING", "IN_PROGRESS", "COMPLETED", null],
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    completedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    completionNote: {
      type: String,
      trim: true,
      default: "",
    },
    archivedAt: {
      type: Date,
      default: null,
    },
    archivedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    restoredAt: {
      type: Date,
      default: null,
    },
    restoredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    // Bản chụp dữ liệu tại thời điểm kết thúc phòng để bảo toàn minh chứng lịch sử
    completionSnapshot: {
      capturedAt: { type: Date, default: null },
      capturedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      roomInfo: {
        name: { type: String, default: "" },
        room: { type: String, default: "" },
        type: { type: String, default: "ORAL" },
        reportDate: { type: Date, default: null },
        reportStartTime: { type: String, default: "" },
        reportEndTime: { type: String, default: "" },
        reportTime: { type: String, default: "" },
        description: { type: String, default: "" },
      },
      lecturers: [
        {
          lecturerId: { type: mongoose.Schema.Types.ObjectId, ref: "Lecturer", default: null },
          fullName: { type: String, default: "" },
          academicTitle: { type: String, default: "" },
          lecturerCode: { type: String, default: "" },
          email: { type: String, default: "" },
          role: { type: String, default: "" },
        },
      ],
      theses: [
        {
          thesisId: { type: mongoose.Schema.Types.ObjectId, ref: "Thesis", default: null },
          thesisTitle: { type: String, default: "" },
          studentCount: { type: Number, default: 1 },
          student1: {
            studentId: { type: mongoose.Schema.Types.ObjectId, ref: "Student", default: null },
            studentCode: { type: String, default: "" },
            fullName: { type: String, default: "" },
          },
          student2: {
            studentId: { type: mongoose.Schema.Types.ObjectId, ref: "Student", default: null },
            studentCode: { type: String, default: "" },
            fullName: { type: String, default: "" },
          },
          supervisorName: { type: String, default: "" },
          councilScore: { type: Number, default: null },
          student1CouncilScore: { type: Number, default: null },
          student2CouncilScore: { type: Number, default: null },
          finalScore: { type: Number, default: null },
          student1FinalScore: { type: Number, default: null },
          student2FinalScore: { type: Number, default: null },
          reviewer2Comment: { type: String, default: null },
          publishedScores: { type: mongoose.Schema.Types.Mixed, default: null },
          scorePublishedAt: { type: Date, default: null },
          councilLecturerScores: [
            {
              lecturerId: { type: mongoose.Schema.Types.ObjectId, ref: "Lecturer", default: null },
              lecturerName: { type: String, default: "" },
              student1Score: { type: Number, default: null },
              student2Score: { type: Number, default: null },
              score: { type: Number, default: null },
              comment: { type: String, default: null },
              gradedAt: { type: Date, default: null },
            },
          ],
        },
      ],
    },
    statusHistory: [
      {
        action: { type: String, required: true },
        fromStatus: { type: String, default: null },
        toStatus: { type: String, required: true },
        performedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        performedAt: { type: Date, default: Date.now },
        note: { type: String, default: "" },
      },
    ],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

councilSchema.index({ academicTermId: 1, status: 1 });

const Council = mongoose.model("Council", councilSchema);

export default Council;
