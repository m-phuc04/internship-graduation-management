import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import ThesisDocument from "../models/ThesisDocument.js";
import Thesis from "../models/Thesis.js";
import Lecturer from "../models/Lecturer.js";
import Council from "../models/Council.js";
import Student from "../models/Student.js";
import User from "../models/User.js";
import ThesisTopic from "../models/ThesisTopic.js";
import notificationService from "./notificationService.js";
import AppError from "../utils/AppError.js";
import { escapeRegex } from "../utils/regexUtils.js";
import {
  resolveTargetTerm,
  resolveStudentActiveTerm,
  termFilter,
  assertTermIsWritable,
  assertDocTermWritable,
  sameTerm,
} from "../utils/termGuard.js";
import {
  assertThesisEditableByStudent,
  isThesisReadOnlyForStudent,
} from "../utils/activityLockGuard.js";
import {
  ALLOWED_THESIS_DOCUMENT_STATUSES,
  assertThesisDocumentAccess,
  canStudentAccessThesisDocuments,
} from "../utils/thesisDocumentAccess.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Hàm bổ trợ xóa tệp vật lý an toàn
const unlinkFileSafe = (fileUrl) => {
  if (!fileUrl) return;
  try {
    const diskPath = path.join(
      __dirname,
      "../../public",
      fileUrl.startsWith("/") ? fileUrl : `/${fileUrl}`,
    );
    if (fs.existsSync(diskPath)) {
      fs.unlinkSync(diskPath);
    }
  } catch (err) {
    console.warn("Could not remove file from disk:", err.message);
  }
};

// 1. Get list of theses supervised by lecturer (for selection dropdown)
export const getLecturerSupervisedTheses = async (userId, academicTermId = null) => {
  if (!userId) return [];
  const scope = await resolveTargetTerm(academicTermId);
  const lecturer = await Lecturer.findOne({ userId });
  if (!lecturer) {
    return [];
  }

  const query = {
    supervisorId: lecturer._id,
    status: { $nin: ["REJECTED", "CANCELLED"] },
    ...termFilter(scope),
  };

  const theses = await Thesis.find(query)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email" },
    })
    .populate({
      path: "secondStudentId",
      populate: { path: "userId", select: "fullName email" },
    })
    .populate("topicId", "title")
    .sort({ createdAt: -1 });

  return theses.map((t) => {
    const s1Name = t.studentId?.userId?.fullName || "SV 1";
    const s2Name = t.secondStudentId?.userId?.fullName;
    const studentLabel = s2Name ? `${s1Name} & ${s2Name}` : s1Name;
    return {
      _id: t._id,
      thesisTitle: t.thesisTitle || t.topicId?.title || "Đề tài khóa luận",
      studentLabel,
      academicTermId: t.academicTermId,
    };
  });
};

// 2. Lecturer: Get guidance documents uploaded by lecturer
export const getLecturerGuides = async (
  userId,
  { academicTermId = null, search = "", thesisId = null } = {},
) => {
  if (!userId) return [];
  const scope = await resolveTargetTerm(academicTermId);
  const lecturer = await Lecturer.findOne({ userId });
  if (!lecturer) {
    return [];
  }

  const query = {
    supervisorId: lecturer._id,
    documentType: "GUIDE",
    ...termFilter(scope),
  };

  if (thesisId && thesisId !== "ALL") {
    query.thesisId = thesisId;
  }

  if (search && search.trim()) {
    const searchRegex = { $regex: escapeRegex(search.trim()), $options: "i" };
    query.$or = [
      { fileName: searchRegex },
      { title: searchRegex },
      { description: searchRegex },
    ];
  }

  const docs = await ThesisDocument.find(query)
    .populate("thesisId", "thesisTitle")
    .populate("academicTermId", "termName code")
    .sort({ createdAt: -1 });

  return docs;
};

// 3. Lecturer: Create new guidance document
export const createLecturerGuide = async ({
  userId,
  file,
  description = "",
  scope = "ALL",
  thesisId = null,
  academicTermId = null,
}) => {
  const lecturer = await Lecturer.findOne({ userId }).populate("userId", "fullName");
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin hồ sơ giảng viên của bạn", 404);
  }

  if (!file) {
    throw new AppError("Vui lòng chọn tệp tài liệu để tải lên", 400);
  }

  const fileUrl = `/uploads/thesis-documents/${file.filename}`;
  const normalizedScope = scope === "SPECIFIC" ? "SPECIFIC" : "ALL";
  let targetThesisId = null;
  let targetTermId = null;

  try {
    const termScope = await resolveTargetTerm(academicTermId, {
      allowDefaultActive: true,
      required: true,
    });
    targetTermId = termScope.termId;
    await assertTermIsWritable(targetTermId, "tải lên tài liệu hướng dẫn khóa luận");

    if (normalizedScope === "SPECIFIC") {
      if (!thesisId) {
        throw new AppError(
          "Vui lòng chọn đề tài cụ thể khi chọn phạm vi áp dụng riêng",
          400,
        );
      }
      const thesis = await Thesis.findById(thesisId);
      if (!thesis) {
        throw new AppError("Không tìm thấy đề tài khóa luận được chọn", 404);
      }
      await assertDocTermWritable(thesis, "tải lên tài liệu hướng dẫn khóa luận");
      if (thesis.academicTermId && !sameTerm(thesis.academicTermId, targetTermId)) {
        throw new AppError("Đề tài khóa luận không thuộc học kỳ đang chọn", 400, "TERM_MISMATCH");
      }
      targetThesisId = thesis._id;
    }
  } catch (err) {
    unlinkFileSafe(fileUrl);
    throw err;
  }

  const doc = await ThesisDocument.create({
    academicTermId: targetTermId,
    supervisorId: lecturer._id,
    thesisId: targetThesisId,
    documentType: "GUIDE",
    scope: normalizedScope,
    title: file.originalname,
    fileName: file.originalname,
    fileUrl,
    fileSize: file.size,
    fileType: file.mimetype,
    description: description ? description.trim() : "",
    uploadedBy: userId,
  });

  // Gửi thông báo đến sinh viên
  // Định dạng: "GVHD [Tên Giảng Viên] đã đăng 1 tài liệu"
  // Ràng buộc: Chỉ những sinh viên thuộc nhóm/đề tài nằm trong phạm vi áp dụng mới nhìn thấy thông báo này.
  try {
    const lecturerName = lecturer.userId?.fullName || "Giảng viên hướng dẫn";
    const notifTitle = `GVHD ${lecturerName} đã đăng 1 tài liệu`;
    const notifMessage = `Giảng viên hướng dẫn đã đăng tài liệu mới: "${file.originalname}".`;
    const recipientUserIds = new Set();

    if (normalizedScope === "SPECIFIC" && targetThesisId) {
      const specificThesis = await Thesis.findById(targetThesisId)
        .populate({ path: "studentId", select: "userId" })
        .populate({ path: "secondStudentId", select: "userId" });

      if (specificThesis && canStudentAccessThesisDocuments(specificThesis)) {
        if (specificThesis.studentId?.userId) {
          recipientUserIds.add(specificThesis.studentId.userId.toString());
        }
        if (specificThesis.secondStudentId?.userId) {
          recipientUserIds.add(specificThesis.secondStudentId.userId.toString());
        }
      }
    } else {
      // Scope ALL: Chỉ gửi thông báo cho các nhóm đã được duyệt thực hiện KLTN
      const queryTheses = {
        supervisorId: lecturer._id,
        status: { $in: ALLOWED_THESIS_DOCUMENT_STATUSES },
        academicTermId: targetTermId,
      };
      const supervisedTheses = await Thesis.find(queryTheses)
        .populate({ path: "studentId", select: "userId" })
        .populate({ path: "secondStudentId", select: "userId" });

      for (const t of supervisedTheses) {
        if (t.studentId?.userId) {
          recipientUserIds.add(t.studentId.userId.toString());
        }
        if (t.secondStudentId?.userId) {
          recipientUserIds.add(t.secondStudentId.userId.toString());
        }
      }
    }

    for (const recipientId of recipientUserIds) {
      await notificationService.createNotification({
        recipientId,
        type: "THESIS",
        title: notifTitle,
        message: notifMessage,
        referenceId: doc._id,
        referenceModel: "Thesis",
        link: "/student/thesis/documents",
      });
    }
  } catch (notifErr) {
    console.warn("[ThesisDocument] Notification error to students:", notifErr.message);
  }

  return doc;
};

// 4. Lecturer: Delete guidance document
export const deleteLecturerGuide = async (id, userId) => {
  const lecturer = await Lecturer.findOne({ userId });
  if (!lecturer) {
    throw new AppError("Không tìm thấy thông tin giảng viên", 404);
  }

  const doc = await ThesisDocument.findById(id);
  if (!doc) {
    throw new AppError("Không tìm thấy tài liệu cần xóa", 404);
  }

  if (doc.supervisorId?.toString() !== lecturer._id.toString()) {
    throw new AppError("Bạn không có quyền xóa tài liệu của giảng viên khác", 403);
  }

  if (doc.academicTermId) {
    await assertTermIsWritable(doc.academicTermId, "xóa tài liệu hướng dẫn khóa luận");
  } else if (doc.thesisId) {
    const parentThesis = await Thesis.findById(doc.thesisId).lean();
    if (parentThesis) {
      await assertDocTermWritable(parentThesis, "xóa tài liệu hướng dẫn khóa luận");
    }
  }

  unlinkFileSafe(doc.fileUrl);
  await ThesisDocument.findByIdAndDelete(id);

  return { success: true, message: "Đã xóa tài liệu khóa luận thành công" };
};

// 5. Lecturer: Get student submissions for supervised theses
export const getLecturerSubmissions = async (
  userId,
  { academicTermId = null, search = "", thesisId = null } = {},
) => {
  if (!userId) return [];
  const lecturer = await Lecturer.findOne({ userId });
  const user = await User.findById(userId);

  const query = {
    documentType: "SUBMISSION",
  };

  if (thesisId && thesisId !== "ALL") {
    query.thesisId = thesisId;
    const thesis = await Thesis.findById(thesisId);
    if (!thesis) return [];

    if (academicTermId && academicTermId !== "ALL") {
      const scope = await resolveTargetTerm(academicTermId);
      if (!sameTerm(thesis.academicTermId, scope.termId)) {
        return [];
      }
    }

    // Nếu người dùng không phải Admin/TBM, kiểm tra quyền xem đề tài này
    if (user?.role !== "ADMIN" && user?.role !== "TBM") {
      if (!lecturer) return [];

      const lecIdStr = lecturer._id.toString();
      const isSupervisor = thesis.supervisorId?.toString() === lecIdStr;
      const isReviewer1 = thesis.reviewer1Id?.toString() === lecIdStr;
      const isReviewer2 = thesis.reviewer2Id?.toString() === lecIdStr;
      const isReviewer =
        Array.isArray(thesis.reviewers) &&
        thesis.reviewers.some(
          (r) =>
            (r.lecturerId?.toString() || r.lecturerId?._id?.toString()) ===
            lecIdStr,
        );
      let isCouncil = false;
      if (thesis.councilId) {
        const councilExists = await Council.exists({
          _id: thesis.councilId,
          "lecturers.lecturerId": lecturer._id,
        });
        if (councilExists) {
          isCouncil = true;
        }
      }
      if (!isCouncil && Array.isArray(thesis.scores?.councilLecturerScores)) {
        isCouncil = thesis.scores.councilLecturerScores.some(
          (cls) =>
            (cls.lecturerId?.toString() || cls.lecturerId?._id?.toString()) ===
            lecIdStr,
        );
      }

      // Nếu không có quyền (không phải GVHD, GVPB, thành viên Hội đồng), từ chối truy cập
      if (!isSupervisor && !isReviewer1 && !isReviewer2 && !isReviewer && !isCouncil) {
        return [];
      }
    }
  } else {
    const scope = await resolveTargetTerm(academicTermId);
    if (!lecturer) {
      if (user?.role !== "ADMIN" && user?.role !== "TBM") return [];
      const termTheses = await Thesis.find({ ...termFilter(scope) }).select("_id").lean();
      query.thesisId = { $in: termTheses.map((t) => t._id) };
    } else {
      const termTheses = await Thesis.find({
        supervisorId: lecturer._id,
        ...termFilter(scope),
      })
        .select("_id")
        .lean();
      query.thesisId = { $in: termTheses.map((t) => t._id) };
    }
  }

  if (search && search.trim()) {
    const searchRegex = { $regex: escapeRegex(search.trim()), $options: "i" };
    const textFilter = {
      $or: [
        { fileName: searchRegex },
        { title: searchRegex },
        { description: searchRegex },
      ],
    };
    if (query.$or) {
      query.$and = [{ $or: query.$or }, textFilter];
      delete query.$or;
    } else {
      query.$or = textFilter.$or;
    }
  }

  const submissions = await ThesisDocument.find(query)
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email" },
      select: "studentCode className userId",
    })
    .populate("thesisId", "thesisTitle")
    .populate("uploadedBy", "fullName email")
    .populate("academicTermId", "termName code")
    .sort({ createdAt: -1 });

  return submissions;
};

// 6. Student: Get guidance documents from their supervisor
export const getStudentGuides = async (
  userId,
  { academicTermId = null, search = "" } = {},
) => {
  if (!userId) {
    return { hasThesis: false, supervisor: null, thesis: null, documents: [] };
  }
  const student = await Student.findOne({ userId });
  if (!student) {
    return {
      hasThesis: false,
      supervisor: null,
      thesis: null,
      documents: [],
    };
  }

  // Tìm đề tài KLTN của sinh viên CHỈ trong học kỳ ACTIVE (KHÔNG fallback sang học kỳ cũ)
  const scope = await resolveStudentActiveTerm(academicTermId, { required: false });
  const thesisQuery = {
    $or: [{ studentId: student._id }, { secondStudentId: student._id }],
    status: { $nin: ["REJECTED", "CANCELLED"] },
    ...termFilter(scope),
  };

  const populateSupervisor = {
    path: "supervisorId",
    populate: { path: "userId", select: "fullName email phone" },
    select: "academicTitle userId",
  };

  const thesis = await Thesis.findOne(thesisQuery)
    .sort({ updatedAt: -1 })
    .populate(populateSupervisor);

  if (!thesis) {
    const rejectedThesis = await Thesis.findOne({
      $or: [{ studentId: student._id }, { secondStudentId: student._id }],
      status: { $in: ["REJECTED", "CANCELLED"] },
      ...termFilter(scope),
    })
      .sort({ updatedAt: -1 })
      .select("status secondStudentId student2Status")
      .lean();

    if (rejectedThesis) {
      assertThesisDocumentAccess(rejectedThesis);
    }

    return {
      hasThesis: false,
      supervisor: null,
      thesis: null,
      documents: [],
    };
  }

  // BẮT BUỘC: Kiểm tra trạng thái hồ sơ KLTN thực tế từ DB trước khi trả danh sách tài liệu hướng dẫn
  assertThesisDocumentAccess(thesis);

  if (!thesis.supervisorId) {
    return {
      hasThesis: false,
      supervisor: null,
      thesis: null,
      documents: [],
    };
  }

  const query = {
    supervisorId: thesis.supervisorId,
    documentType: "GUIDE",
    ...termFilter(scope),
    $or: [{ scope: "ALL" }, { thesisId: thesis._id }],
  };

  if (search && search.trim()) {
    const searchRegex = { $regex: escapeRegex(search.trim()), $options: "i" };
    query.$and = [
      { $or: query.$or },
      {
        $or: [
          { fileName: searchRegex },
          { title: searchRegex },
          { description: searchRegex },
        ],
      },
    ];
    delete query.$or;
  }

  const docs = await ThesisDocument.find(query)
    .populate({
      path: "supervisorId",
      populate: { path: "userId", select: "fullName email" },
      select: "academicTitle userId",
    })
    .populate("thesisId", "thesisTitle")
    .populate("academicTermId", "termName code")
    .sort({ createdAt: -1 });

  const isReadOnlyLocked = isThesisReadOnlyForStudent(thesis, student._id);

  return {
    hasThesis: true,
    thesis: {
      _id: thesis._id,
      thesisTitle: thesis.thesisTitle,
      status: thesis.status,
    },
    supervisor: thesis.supervisorId,
    documents: docs,
    isReadOnlyLocked,
  };
};

// 7. Student: Get submissions made by the student / group
export const getStudentSubmissions = async (userId, { academicTermId = null } = {}) => {
  if (!userId) return [];
  const student = await Student.findOne({ userId });
  if (!student) {
    return [];
  }

  const scope = await resolveStudentActiveTerm(academicTermId, { required: false });
  const thesisQuery = {
    $or: [{ studentId: student._id }, { secondStudentId: student._id }],
    status: { $nin: ["REJECTED", "CANCELLED"] },
    ...termFilter(scope),
  };

  const thesis = await Thesis.findOne(thesisQuery).sort({ updatedAt: -1 });

  if (!thesis) {
    const rejectedThesis = await Thesis.findOne({
      $or: [{ studentId: student._id }, { secondStudentId: student._id }],
      status: { $in: ["REJECTED", "CANCELLED"] },
      ...termFilter(scope),
    })
      .sort({ updatedAt: -1 })
      .select("status secondStudentId student2Status")
      .lean();

    if (rejectedThesis) {
      assertThesisDocumentAccess(rejectedThesis);
    }

    return [];
  }

  // BẮT BUỘC: Kiểm tra trạng thái hồ sơ KLTN thực tế từ DB
  assertThesisDocumentAccess(thesis);

  const submissions = await ThesisDocument.find({
    thesisId: thesis._id,
    documentType: "SUBMISSION",
  })
    .populate({
      path: "studentId",
      populate: { path: "userId", select: "fullName email" },
      select: "studentCode className userId",
    })
    .populate("uploadedBy", "fullName email")
    .sort({ createdAt: -1 });

  return submissions;
};

// 8. Student: Upload / Submit file for supervisor
export const createStudentSubmission = async ({
  userId,
  file,
  description = "",
  academicTermId = null,
  thesisId = null,
}) => {
  const uploadedFileUrl = file?.filename ? `/uploads/thesis-documents/${file.filename}` : null;
  const student = await Student.findOne({ userId }).populate("userId", "fullName");
  if (!student) {
    unlinkFileSafe(uploadedFileUrl);
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  if (!file) {
    throw new AppError("Vui lòng chọn tệp tài liệu để nộp", 400);
  }

  let thesis = null;
  try {
    const scope = await resolveStudentActiveTerm(academicTermId, { required: true });

    if (thesisId) {
      thesis = await Thesis.findOne({
        _id: thesisId,
        $or: [{ studentId: student._id }, { secondStudentId: student._id }],
      })
        .populate({ path: "studentId", populate: { path: "userId", select: "fullName" } })
        .populate({ path: "secondStudentId", populate: { path: "userId", select: "fullName" } });

      if (!thesis) {
        throw new AppError("Không tìm thấy đề tài khóa luận hợp lệ của bạn.", 404);
      }
      if (!sameTerm(thesis.academicTermId, scope.termId)) {
        throw new AppError("Đề tài khóa luận không thuộc học kỳ hiện tại.", 403, "TERM_ACCESS_DENIED");
      }
    } else {
      thesis = await Thesis.findOne({
        $or: [{ studentId: student._id }, { secondStudentId: student._id }],
        status: { $nin: ["REJECTED", "CANCELLED"] },
        ...termFilter(scope),
      })
        .sort({ updatedAt: -1 })
        .populate({ path: "studentId", populate: { path: "userId", select: "fullName" } })
        .populate({ path: "secondStudentId", populate: { path: "userId", select: "fullName" } });

      if (!thesis) {
        const rejectedThesis = await Thesis.findOne({
          $or: [{ studentId: student._id }, { secondStudentId: student._id }],
          status: { $in: ["REJECTED", "CANCELLED"] },
          ...termFilter(scope),
        })
          .sort({ updatedAt: -1 })
          .select("status secondStudentId student2Status")
          .lean();

        if (rejectedThesis) {
          assertThesisDocumentAccess(rejectedThesis);
        }
      }
    }

    if (!thesis) {
      throw new AppError("Bạn chưa có đề tài khóa luận hợp lệ trong học kỳ này để nộp file", 400);
    }

    // BẮT BUỘC: Xác minh trạng thái hồ sơ KLTN thực tế trong DB trước khi cho nộp file
    assertThesisDocumentAccess(thesis);

    await assertDocTermWritable(thesis, "nộp tài liệu khóa luận", { requireActive: true });
    // Chặn nộp tài liệu nếu sinh viên đã hoàn thành KLTN và kết quả đã được công bố
    assertThesisEditableByStudent(thesis, student._id);
  } catch (err) {
    unlinkFileSafe(uploadedFileUrl);
    throw err;
  }

  const fileUrl = uploadedFileUrl;

  const doc = await ThesisDocument.create({
    academicTermId: thesis.academicTermId || null,
    supervisorId: thesis.supervisorId || null,
    thesisId: thesis._id,
    studentId: student._id,
    documentType: "SUBMISSION",
    scope: "SPECIFIC",
    title: file.originalname,
    fileName: file.originalname,
    fileUrl,
    fileSize: file.size,
    fileType: file.mimetype,
    description: description ? description.trim() : "",
    uploadedBy: userId,
  });

  // Gửi thông báo đến Giảng viên hướng dẫn
  // Định dạng: "Nhóm [Tên Nhóm] đã đăng 1 tài liệu"
  try {
    if (thesis.supervisorId) {
      const supervisor = await Lecturer.findById(thesis.supervisorId).populate("userId", "fullName");
      if (supervisor?.userId?._id) {
        // Xác định [Tên Nhóm]: Kiểm tra nếu groupOrder tồn tại trong registeredGroups của đề tài
        let groupName = "";
        if (thesis.topicId) {
          const topic = await ThesisTopic.findById(thesis.topicId).lean();
          const regGroup = topic?.registeredGroups?.find(
            (g) =>
              g.thesisId?.toString() === thesis._id.toString() ||
              g.studentId?.toString() === student._id.toString() ||
              g.secondStudentId?.toString() === student._id.toString()
          );
          if (regGroup?.groupOrder) {
            groupName = `${regGroup.groupOrder}`;
          }
        }

        // Nếu không có groupOrder, dùng họ tên sinh viên
        if (!groupName) {
          groupName = thesis.studentId?.userId?.fullName || student.userId?.fullName || "Sinh viên";
        }

        const notifTitle = `Nhóm ${groupName} đã đăng 1 tài liệu`;
        const notifMessage = `Nhóm sinh viên thuộc đề tài "${thesis.thesisTitle}" đã nộp tệp tài liệu: "${file.originalname}".`;

        await notificationService.createNotification({
          recipientId: supervisor.userId._id,
          type: "THESIS",
          title: notifTitle,
          message: notifMessage,
          referenceId: doc._id,
          referenceModel: "Thesis",
          link: "/lecturer/theses/documents?tab=SUBMISSIONS",
        });
      }
    }
  } catch (notifErr) {
    console.warn("[ThesisDocument] Notification error to supervisor:", notifErr.message);
  }

  return doc;
};

// 9. Student: Delete their submitted file
export const deleteStudentSubmission = async (id, userId) => {
  const student = await Student.findOne({ userId });
  if (!student) {
    throw new AppError("Không tìm thấy thông tin sinh viên", 404);
  }

  const doc = await ThesisDocument.findById(id);
  if (!doc) {
    throw new AppError("Không tìm thấy tệp tài liệu để xóa", 404);
  }

  if (doc.documentType !== "SUBMISSION") {
    throw new AppError("Không thể xóa tài liệu này", 400);
  }

  const isOwner =
    doc.studentId?.toString() === student._id.toString() ||
    doc.uploadedBy?.toString() === userId.toString();

  if (!isOwner) {
    throw new AppError("Bạn không có quyền xóa file do thành viên khác nộp", 403);
  }

  const parentThesis = doc.thesisId ? await Thesis.findById(doc.thesisId).lean() : null;
  if (!parentThesis) {
    throw new AppError("Không tìm thấy hồ sơ khóa luận liên quan đến tệp tài liệu này", 404);
  }

  const studentIdStr = student._id.toString();
  const isMemberOfThesis =
    parentThesis.studentId?.toString() === studentIdStr ||
    parentThesis.secondStudentId?.toString() === studentIdStr;
  if (!isMemberOfThesis) {
    throw new AppError("Bạn không có quyền thao tác trên tệp tài liệu của đề tài khác", 403);
  }

  // BẮT BUỘC: Chỉ cho phép gỡ file khi hồ sơ KLTN đang ở trạng thái được phép thao tác (bảo vệ lịch sử file)
  assertThesisDocumentAccess(parentThesis);

  if (doc.academicTermId) {
    await assertTermIsWritable(doc.academicTermId, "gỡ tài liệu khóa luận");
  } else {
    await assertDocTermWritable(parentThesis, "gỡ tài liệu khóa luận");
  }

  // Chặn gỡ tài liệu (HTTP 403) nếu sinh viên đã hoàn thành KLTN và kết quả đã được công bố
  assertThesisEditableByStudent(parentThesis, student._id);

  unlinkFileSafe(doc.fileUrl);
  await ThesisDocument.findByIdAndDelete(id);

  return { success: true, message: "Đã gỡ file tài liệu nộp thành công" };
};

export default {
  getLecturerSupervisedTheses,
  getLecturerGuides,
  createLecturerGuide,
  deleteLecturerGuide,
  getLecturerSubmissions,
  getStudentGuides,
  getStudentSubmissions,
  createStudentSubmission,
  deleteStudentSubmission,
};
