import mongoose from "mongoose";

const internshipSchema = new mongoose.Schema(
  {
    academicTermId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AcademicTerm",
      default: null,
      index: true,
    },

    studentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Student",
      required: [true, "Sinh viên là bắt buộc"],
    },

    secondStudentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Student",
      default: null,
    },

    lecturerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Lecturer",
      default: null,
    },

    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: [true, "Doanh nghiệp là bắt buộc"],
    },

    position: {
      type: String,
      required: [true, "Vị trí thực tập là bắt buộc"],
      trim: true,
    },

    startDate: {
      type: Date,
      required: [true, "Ngày bắt đầu thực tập là bắt buộc"],
    },

    endDate: {
      type: Date,
      required: [true, "Ngày kết thúc thực tập là bắt buộc"],
    },

    durationInWeeks: {
      type: Number,
      enum: [10, 12],
      default: null,
    },

    reportCycle: {
      type: Number,
      enum: [1, 2, 3],
      default: 1,
    },

    mentorName: {
      type: String,
      trim: true,
      default: null,
    },

    mentorPosition: {
      type: String,
      trim: true,
      default: null,
    },

    mentorEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: null,
    },

    mentorPhone: {
      type: String,
      trim: true,
      default: null,
    },

    status: {
      type: String,
      enum: [
        "PENDING",
        "PENDING_SUPERVISOR_ACCEPTANCE",
        "APPROVED",
        "INTERNING",
        "COMPLETED",
        "CANCELLED",
        "REJECTED",
      ],
      default: "PENDING",
    },

    registrationNote: {
      type: String,
      trim: true,
      maxlength: [1000, "Ghi chú không được quá 1000 ký tự"],
      default: null,
    },

    rejectionReason: {
      type: String,
      trim: true,
      maxlength: [1000, "Lý do từ chối không được quá 1000 ký tự"],
      default: null,
    },

    assignedAt: {
      type: Date,
      default: null,
    },

    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    acceptedAt: {
      type: Date,
      default: null,
    },

    approvedAt: {
      type: Date,
      default: null,
    },

    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    rejectedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    rejectedAt: {
      type: Date,
      default: null,
    },

    completedAt: {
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

    scorePublishedAt: {
      type: Date,
      default: null,
    },

    scorePublishedBy: {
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

    // Tệp báo cáo thực tập doanh nghiệp tổng kết
    reportFile: {
      originalName: {
        type: String,
        trim: true,
        default: null,
      },
      fileName: {
        type: String,
        trim: true,
        default: null,
      },
      fileUrl: {
        type: String,
        trim: true,
        default: null,
      },
      fileSize: {
        type: Number,
        default: 0,
      },
      fileType: {
        type: String,
        trim: true,
        default: null,
      },
      uploadedAt: {
        type: Date,
        default: null,
      },
    },

    // Trạng thái đạt bài kiểm tra đầu vào (Pretest) trước khi chấm điểm
    pretest: {
      isPassed: {
        type: Boolean,
        default: false,
      },
      passedAt: {
        type: Date,
        default: null,
      },
      passedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
      },
      note: {
        type: String,
        trim: true,
        default: null,
      },
    },

    // Lịch sử thao tác gỡ file báo cáo thực tập (GVGS / Sinh viên)
    reportRemovalHistory: [
      {
        removedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          required: true,
        },
        removerRole: {
          type: String,
          enum: ["STUDENT", "LECTURER", "TBM", "ADMIN"],
          required: true,
        },
        removerName: {
          type: String,
          default: "",
        },
        studentId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Student",
        },
        studentName: {
          type: String,
          default: "",
        },
        studentCode: {
          type: String,
          default: "",
        },
        fileName: {
          type: String,
          default: "",
        },
        fileUrl: {
          type: String,
          default: "",
        },
        reason: {
          type: String,
          required: true,
        },
        removedAt: {
          type: Date,
          default: Date.now,
        },
      },
    ],

    // Danh sách các tuần nhật ký được Giảng viên hướng dẫn (GVHD) mở khóa ngoại lệ
    unlockedWeeks: [
      {
        weekNumber: {
          type: Number,
          required: true,
        },
        unlockedAt: {
          type: Date,
          default: Date.now,
        },
        unlockedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          default: null,
        },
        reason: {
          type: String,
          trim: true,
          default: null,
        },
        relockedAt: {
          type: Date,
          default: null,
        },
        relockedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          default: null,
        },
        status: {
          type: String,
          enum: ["UNLOCKED", "LATE_SUBMITTED", "RELOCKED"],
          default: "UNLOCKED",
        },
        submittedAt: {
          type: Date,
          default: null,
        },
      },
    ],
  },
  {
    timestamps: true,
  },
);

// Ngày kết thúc phải sau ngày bắt đầu
internshipSchema.pre("validate", function () {
  if (this.startDate && this.endDate && this.endDate < this.startDate) {
    throw new Error("Ngày kết thúc phải sau ngày bắt đầu");
  }
});

const Internship = mongoose.model("Internship", internshipSchema);

export default Internship;
