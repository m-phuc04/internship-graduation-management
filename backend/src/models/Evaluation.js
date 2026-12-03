import mongoose from "mongoose";

const evaluationSchema = new mongoose.Schema(
  {
    evaluationType: {
      type: String,
      enum: ["INTERNSHIP", "THESIS"],
      required: [true, "Loại đánh giá là bắt buộc"],
    },

    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      required: [true, "Đối tượng đánh giá là bắt buộc"],
    },

    academicTermId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AcademicTerm",
      default: null,
      index: true,
    },

    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Student",
      default: null,
    },

    evaluationRequestId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },

    evaluatorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    evaluatorInfo: {
      name: { type: String, trim: true, default: null },
      position: { type: String, trim: true, default: null },
      email: { type: String, trim: true, default: null },
      phone: { type: String, trim: true, default: null },
    },

    evaluatorRole: {
      type: String,
      enum: ["LECTURER", "REVIEWER", "TBM"],
      required: [true, "Vai trò người đánh giá là bắt buộc"],
    },

    score: {
      type: Number,
      min: [0, "Điểm không được nhỏ hơn 0"],
      max: [10, "Điểm không được lớn hơn 10"],
      default: null,
    },

    // Điểm độc lập cho hồ sơ nhóm SV1/SV2 (nếu có)
    student1Score: {
      type: Number,
      min: [0, "Điểm không được nhỏ hơn 0"],
      max: [10, "Điểm không được lớn hơn 10"],
      default: null,
    },
    student2Score: {
      type: Number,
      min: [0, "Điểm không được nhỏ hơn 0"],
      max: [10, "Điểm không được lớn hơn 10"],
      default: null,
    },
    student1Status: {
      type: String,
      enum: ["UNGRADED", "DRAFT", "PUBLISHED"],
      default: "UNGRADED",
    },
    student2Status: {
      type: String,
      enum: ["UNGRADED", "DRAFT", "PUBLISHED"],
      default: "UNGRADED",
    },
    student1PublishedAt: { type: Date, default: null },
    student1PublishedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    student2PublishedAt: { type: Date, default: null },
    student2PublishedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    lastEditedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    lastEditedAt: {
      type: Date,
      default: null,
    },

    comments: {
      type: String,
      trim: true,
      maxlength: [3000, "Nhận xét không được quá 3000 ký tự"],
      default: null,
    },

    criteria: [
      {
        name: {
          type: String,
          required: true,
          trim: true,
        },

        score: {
          type: Number,
          min: 0,
          max: 10,
          required: true,
        },

        comment: {
          type: String,
          trim: true,
          default: null,
        },
      },
    ],

    // Thông tin chi tiết đánh giá thực tập tại doanh nghiệp
    companyInfo: {
      businessField: { type: String, trim: true, default: null },
      companySize: { type: String, trim: true, default: null },
    },

    workFields: {
      type: [String],
      default: [],
    },

    workFieldOther: {
      type: String,
      trim: true,
      default: null,
    },

    requirements: {
      endUserRequirements: { type: String, trim: true, default: null },
      leaderRequirements: { type: String, trim: true, default: null },
      peo1: { type: String, trim: true, default: null },
      peo2: { type: String, trim: true, default: null },
      peo3: { type: String, trim: true, default: null },
    },

    teamworkEvaluation: {
      type: String,
      enum: ["Đồng ý", "Xuất sắc", "Tốt", "Trung bình", "Yếu", "Khác"],
      default: "Tốt",
    },

    teamworkOther: {
      type: String,
      trim: true,
      default: null,
    },

    status: {
      type: String,
      enum: ["DRAFT", "SUBMITTED", "CONFIRMED"],
      default: "DRAFT",
    },

    submittedAt: {
      type: Date,
      default: null,
    },

    confirmedAt: {
      type: Date,
      default: null,
    },

    isScorePublished: {
      type: Boolean,
      default: false,
    },

    scorePublishStatus: {
      type: String,
      enum: ["UNPUBLISHED", "PUBLISHED", "HIDDEN"],
      default: "UNPUBLISHED",
    },

    publishedAt: {
      type: Date,
      default: null,
    },

    publishedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // Lịch sử thao tác công bố, ẩn, công bố lại điểm
    publishHistory: [
      {
        action: {
          type: String,
          enum: ["PUBLISH", "HIDE", "REPUBLISH"],
          required: true,
        },
        performedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          required: true,
        },
        performedAt: {
          type: Date,
          default: Date.now,
        },
        reason: {
          type: String,
          default: null,
          trim: true,
        },
      },
    ],

    // Lịch sử lưu vết chỉnh sửa, công bố và điều chỉnh điểm đánh giá
    editHistory: [
      {
        editedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          required: true,
        },
        performedRole: {
          type: String,
          default: "TBM",
        },
        studentId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Student",
          default: null,
        },
        studentIndex: {
          type: Number,
          enum: [1, 2],
          default: 1,
        },
        editedAt: {
          type: Date,
          default: Date.now,
        },
        previousScore: {
          type: Number,
          default: null,
        },
        newScore: {
          type: Number,
          default: null,
        },
        previousStatus: {
          type: String,
          default: null,
        },
        newStatus: {
          type: String,
          default: null,
        },
        previousComments: {
          type: String,
          default: null,
        },
        newComments: {
          type: String,
          default: null,
        },
        reason: {
          type: String,
          trim: true,
          default: null,
        },
        action: {
          type: String,
          enum: ["CREATE", "UPDATE", "SAVE_DRAFT", "CONFIRM_PUBLISH", "ADJUST_PUBLISHED"],
          default: "UPDATE",
        },
      },
    ],
  },
  {
    timestamps: true,
  },
);

const Evaluation = mongoose.model("Evaluation", evaluationSchema);

export default Evaluation;
