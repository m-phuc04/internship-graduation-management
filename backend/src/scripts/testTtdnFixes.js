import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import evaluationService from "../services/evaluationService.js";
import internshipService from "../services/internshipService.js";
import User from "../models/User.js";
import Lecturer from "../models/Lecturer.js";
import Internship from "../models/Internship.js";
import AcademicTerm from "../models/AcademicTerm.js";
import Evaluation from "../models/Evaluation.js";
import InternshipReport from "../models/InternshipReport.js";
import InternshipDocument from "../models/InternshipDocument.js";
import { resolveLecturerReportCycle } from "../utils/internshipDateUtils.js";
import {
  decodeOriginalFilename,
  buildContentDispositionHeader,
  normalizeInternshipDocFilenames,
} from "../utils/internshipFilenameUtils.js";

const oid = () => new mongoose.Types.ObjectId();

// Helper to stub model methods safely and restore after each test
const withStubs = async (stubs, fn) => {
  const originals = [];
  for (const [obj, key, impl] of stubs) {
    originals.push([obj, key, obj[key]]);
    obj[key] = impl;
  }
  try {
    return await fn();
  } finally {
    for (const [obj, key, orig] of originals.reverse()) {
      obj[key] = orig;
    }
  }
};

const makeLeanQuery = (value) => ({
  select() { return this; },
  populate() { return this; },
  sort() { return this; },
  lean: async () => value,
  then(resolve, reject) {
    return Promise.resolve(value).then(resolve, reject);
  },
});

// =========================================================================
// PART 1: LECTURER DRAFT GRADING PERMISSIONS
// =========================================================================

test("Part 1 – Lecturer draft grading permissions & prerequisites", async (t) => {
  const termId = oid();
  const lecAUserId = oid();
  const lecAId = oid();
  const lecBUserId = oid();
  const lecBId = oid();
  const tbmUserId = oid();
  const studentId = oid();
  const internshipId = oid();

  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const twoDaysAgo = new Date(now.getTime() - 48 * 60 * 60 * 1000);

  const makeTerm = (overrides = {}) => ({
    _id: termId,
    name: "HK1 2026-2027",
    status: "ACTIVE",
    internship: {
      gradingStart: yesterday,
      gradingEnd: tomorrow,
      reportCycle: 1,
      lecturerReportCycles: [{ lecturerId: lecAId, reportCycle: 2 }],
    },
    ...overrides,
  });

  const makeInternship = (overrides = {}) => ({
    _id: internshipId,
    academicTermId: termId,
    studentId,
    lecturerId: lecAId,
    status: "INTERNING",
    durationInWeeks: 10,
    reportCycle: 2,
    pretest: { isPassed: true },
    reportFile: { fileUrl: "/uploads/internship-reports/report.pdf" },
    isScorePublished: false,
    scorePublishStatus: "UNPUBLISHED",
    ...overrides,
  });

  const fullReportsCycle2 = [2, 4, 6, 8, 10].map((w) => ({
    reportType: "WEEKLY",
    weekNumber: w,
    status: "SUBMITTED",
  }));

  await t.test("1. Assigned lecturer grades own internship student -> Allowed & records LECTURER role", async () => {
    let createdPayload = null;
    await withStubs(
      [
        [User, "findById", () => makeLeanQuery({ _id: lecAUserId, fullName: "GV A", email: "a@iuh.edu.vn", role: "LECTURER" })],
        [Internship, "findById", () => makeLeanQuery(makeInternship())],
        [AcademicTerm, "findById", () => makeLeanQuery(makeTerm())],
        [Lecturer, "findOne", () => makeLeanQuery({ _id: lecAId })],
        [InternshipReport, "find", () => makeLeanQuery(fullReportsCycle2)],
        [Evaluation, "findOne", async () => null],
        [Evaluation, "create", async (payload) => { createdPayload = payload; return { _id: oid(), ...payload }; }],
      ],
      async () => {
        const res = await evaluationService.gradeInternshipByTbm({
          internshipId,
          requestingUser: { userId: lecAUserId, role: "LECTURER" },
          score: 8.5,
          comments: "Tốt",
        });
        assert.equal(res.isUpdate, false);
        assert.equal(createdPayload.evaluatorRole, "LECTURER");
        assert.equal(createdPayload.editHistory[0].performedRole, "LECTURER");
        assert.equal(createdPayload.score, 8.5);
        assert.equal(createdPayload.status, "DRAFT");
      },
    );
  });

  await t.test("2. Assigned lecturer updates unpublished draft score -> Allowed & logs LECTURER", async () => {
    let saved = false;
    const existingEval = {
      _id: oid(),
      score: 8.0,
      student1Score: 8.0,
      student1Status: "DRAFT",
      status: "DRAFT",
      isScorePublished: false,
      scorePublishStatus: "UNPUBLISHED",
      editHistory: [],
      save: async () => { saved = true; },
    };

    await withStubs(
      [
        [User, "findById", () => makeLeanQuery({ _id: lecAUserId, fullName: "GV A", email: "a@iuh.edu.vn", role: "LECTURER" })],
        [Internship, "findById", () => makeLeanQuery(makeInternship())],
        [AcademicTerm, "findById", () => makeLeanQuery(makeTerm())],
        [Lecturer, "findOne", () => makeLeanQuery({ _id: lecAId })],
        [InternshipReport, "find", () => makeLeanQuery(fullReportsCycle2)],
        [Evaluation, "findOne", async () => existingEval],
      ],
      async () => {
        const res = await evaluationService.gradeInternshipByTbm({
          internshipId,
          requestingUser: { userId: lecAUserId, role: "LECTURER" },
          score: 9.0,
          comments: "Cập nhật",
        });
        assert.equal(saved, true);
        assert.equal(res.isUpdate, true);
        assert.equal(existingEval.evaluatorRole, "LECTURER");
        assert.equal(existingEval.editHistory[0].performedRole, "LECTURER");
        assert.equal(existingEval.score, 9.0);
      },
    );
  });

  await t.test("3. Non-assigned lecturer attempts to grade another lecturer's student -> HTTP 403", async () => {
    await withStubs(
      [
        [User, "findById", () => makeLeanQuery({ _id: lecBUserId, fullName: "GV B", email: "b@iuh.edu.vn", role: "LECTURER" })],
        [Internship, "findById", () => makeLeanQuery(makeInternship({ lecturerId: lecAId }))],
        [AcademicTerm, "findById", () => makeLeanQuery(makeTerm())],
        [Lecturer, "findOne", () => makeLeanQuery({ _id: lecBId })],
      ],
      async () => {
        await assert.rejects(
          () =>
            evaluationService.gradeInternshipByTbm({
              internshipId,
              requestingUser: { userId: lecBUserId, role: "LECTURER" },
              score: 7.5,
            }),
          (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN_NOT_ASSIGNED_LECTURER",
        );
      },
    );
  });

  await t.test("4. ADMIN / STUDENT attempts to grade -> HTTP 403", async () => {
    for (const role of ["ADMIN", "STUDENT"]) {
      await assert.rejects(
        () =>
          evaluationService.gradeInternshipByTbm({
            internshipId,
            requestingUser: { userId: oid(), role },
            score: 8,
          }),
        (err) => err.statusCode === 403,
      );
    }
  });

  await t.test("5. Lecturer attempts to grade PENDING internship -> Rejected", async () => {
    await withStubs(
      [
        [User, "findById", () => makeLeanQuery({ _id: lecAUserId, fullName: "GV A", role: "LECTURER" })],
        [Internship, "findById", () => makeLeanQuery(makeInternship({ status: "PENDING" }))],
        [AcademicTerm, "findById", () => makeLeanQuery(makeTerm())],
        [Lecturer, "findOne", () => makeLeanQuery({ _id: lecAId })],
      ],
      async () => {
        await assert.rejects(
          () =>
            evaluationService.gradeInternshipByTbm({
              internshipId,
              requestingUser: { userId: lecAUserId, role: "LECTURER" },
              score: 8,
            }),
          (err) => err.statusCode === 400 && err.errorCode === "INVALID_INTERNSHIP_STATUS",
        );
      },
    );
  });

  await t.test("6. Lecturer attempts to grade CLOSED academic term -> Rejected (403 TERM_CLOSED)", async () => {
    await withStubs(
      [
        [User, "findById", () => makeLeanQuery({ _id: lecAUserId, fullName: "GV A", role: "LECTURER" })],
        [Internship, "findById", () => makeLeanQuery(makeInternship())],
        [AcademicTerm, "findById", () => makeLeanQuery(makeTerm({ status: "CLOSED" }))],
        [Lecturer, "findOne", () => makeLeanQuery({ _id: lecAId })],
      ],
      async () => {
        await assert.rejects(
          () =>
            evaluationService.gradeInternshipByTbm({
              internshipId,
              requestingUser: { userId: lecAUserId, role: "LECTURER" },
              score: 8,
            }),
          (err) => err.statusCode === 403 && err.errorCode === "TERM_CLOSED",
        );
      },
    );
  });

  await t.test("7. Lecturer attempts to grade outside grading window -> Rejected", async () => {
    await withStubs(
      [
        [User, "findById", () => makeLeanQuery({ _id: lecAUserId, fullName: "GV A", role: "LECTURER" })],
        [Internship, "findById", () => makeLeanQuery(makeInternship())],
        [
          AcademicTerm,
          "findById",
          () => makeLeanQuery(makeTerm({ internship: { gradingStart: twoDaysAgo, gradingEnd: yesterday } })),
        ],
        [Lecturer, "findOne", () => makeLeanQuery({ _id: lecAId })],
      ],
      async () => {
        await assert.rejects(
          () =>
            evaluationService.gradeInternshipByTbm({
              internshipId,
              requestingUser: { userId: lecAUserId, role: "LECTURER" },
              score: 8,
            }),
          (err) => err.statusCode === 400,
        );
      },
    );
  });

  await t.test("8. Lecturer attempts to grade without passing PRETEST -> Rejected", async () => {
    await withStubs(
      [
        [User, "findById", () => makeLeanQuery({ _id: lecAUserId, fullName: "GV A", role: "LECTURER" })],
        [Internship, "findById", () => makeLeanQuery(makeInternship({ pretest: { isPassed: false } }))],
        [AcademicTerm, "findById", () => makeLeanQuery(makeTerm())],
        [Lecturer, "findOne", () => makeLeanQuery({ _id: lecAId })],
      ],
      async () => {
        await assert.rejects(
          () =>
            evaluationService.gradeInternshipByTbm({
              internshipId,
              requestingUser: { userId: lecAUserId, role: "LECTURER" },
              score: 8,
            }),
          (err) => err.statusCode === 400 && err.errorCode === "PRETEST_NOT_PASSED",
        );
      },
    );
  });

  await t.test("9. Lecturer attempts to grade without uploaded report -> Rejected", async () => {
    await withStubs(
      [
        [User, "findById", () => makeLeanQuery({ _id: lecAUserId, fullName: "GV A", role: "LECTURER" })],
        [Internship, "findById", () => makeLeanQuery(makeInternship({ reportFile: null }))],
        [AcademicTerm, "findById", () => makeLeanQuery(makeTerm())],
        [Lecturer, "findOne", () => makeLeanQuery({ _id: lecAId })],
        [InternshipDocument, "findOne", () => makeLeanQuery(null)],
      ],
      async () => {
        await assert.rejects(
          () =>
            evaluationService.gradeInternshipByTbm({
              internshipId,
              requestingUser: { userId: lecAUserId, role: "LECTURER" },
              score: 8,
            }),
          (err) => err.statusCode === 400 && err.errorCode === "REPORT_FILE_MISSING",
        );
      },
    );
  });

  await t.test("10. Lecturer attempts to grade without completed weekly logs -> Rejected", async () => {
    await withStubs(
      [
        [User, "findById", () => makeLeanQuery({ _id: lecAUserId, fullName: "GV A", role: "LECTURER" })],
        [Internship, "findById", () => makeLeanQuery(makeInternship())],
        [AcademicTerm, "findById", () => makeLeanQuery(makeTerm())],
        [Lecturer, "findOne", () => makeLeanQuery({ _id: lecAId })],
        [InternshipReport, "find", () => makeLeanQuery([{ reportType: "WEEKLY", weekNumber: 2, status: "SUBMITTED" }])],
      ],
      async () => {
        await assert.rejects(
          () =>
            evaluationService.gradeInternshipByTbm({
              internshipId,
              requestingUser: { userId: lecAUserId, role: "LECTURER" },
              score: 8,
            }),
          (err) => err.statusCode === 400 && err.errorCode === "DIARY_INCOMPLETE",
        );
      },
    );
  });

  await t.test("11. Lecturer attempts to edit published score -> HTTP 400 SCORE_ALREADY_PUBLISHED", async () => {
    await withStubs(
      [
        [User, "findById", () => makeLeanQuery({ _id: lecAUserId, fullName: "GV A", role: "LECTURER" })],
        [Internship, "findById", () => makeLeanQuery(makeInternship({ isScorePublished: true, scorePublishStatus: "PUBLISHED" }))],
        [AcademicTerm, "findById", () => makeLeanQuery(makeTerm())],
        [Lecturer, "findOne", () => makeLeanQuery({ _id: lecAId })],
        [InternshipReport, "find", () => makeLeanQuery(fullReportsCycle2)],
        [Evaluation, "findOne", async () => ({ isScorePublished: true, scorePublishStatus: "PUBLISHED" })],
      ],
      async () => {
        await assert.rejects(
          () =>
            evaluationService.gradeInternshipByTbm({
              internshipId,
              requestingUser: { userId: lecAUserId, role: "LECTURER" },
              score: 9.5,
            }),
          (err) => err.statusCode === 400 && err.errorCode === "SCORE_ALREADY_PUBLISHED",
        );
      },
    );
  });

  await t.test("12. TBM enters draft score across internships (even CLOSED term) -> Allowed & logs TBM", async () => {
    let createdPayload = null;
    await withStubs(
      [
        [User, "findById", () => makeLeanQuery({ _id: tbmUserId, fullName: "TBM", email: "tbm@iuh.edu.vn", role: "TBM" })],
        [Internship, "findById", () => makeLeanQuery(makeInternship({ pretest: { isPassed: false }, reportFile: null }))],
        [AcademicTerm, "findById", () => makeLeanQuery(makeTerm({ status: "CLOSED" }))],
        [Evaluation, "findOne", async () => null],
        [Evaluation, "create", async (payload) => { createdPayload = payload; return { _id: oid(), ...payload }; }],
      ],
      async () => {
        const res = await evaluationService.gradeInternshipByTbm({
          internshipId,
          requestingUser: { userId: tbmUserId, role: "TBM" },
          score: 8.0,
        });
        assert.equal(res.isUpdate, false);
        assert.equal(createdPayload.evaluatorRole, "TBM");
        assert.equal(createdPayload.editHistory[0].performedRole, "TBM");
      },
    );
  });
});

// =========================================================================
// PART 2: VIETNAMESE FILENAME ENCODING
// =========================================================================

test("Part 2 – Vietnamese UTF-8 filename decoding and Content-Disposition", async (t) => {
  const samples = [
    "Báo cáo thực tập.docx",
    "Nhật ký thực tập.pdf",
    "Đánh giá cuối kỳ.xlsx",
    "Báo cáo.docx",
    "Internship_Report_2026.pdf",
  ];

  await t.test("Decodes Multer Latin-1 mojibake back to exact Vietnamese UTF-8 without double decoding", () => {
    for (const original of samples) {
      const multerMojibake = Buffer.from(original, "utf8").toString("latin1");
      const decoded = decodeOriginalFilename(multerMojibake);
      assert.equal(decoded, original);

      // Idempotency: decoding an already-clean UTF-8 string must NOT corrupt it
      const decodedTwice = decodeOriginalFilename(decoded);
      assert.equal(decodedTwice, original);
    }
  });

  await t.test("Builds RFC 5987 Content-Disposition with ASCII fallback and UTF-8 filename*", () => {
    const header = buildContentDispositionHeader("Báo cáo thực tập.docx", { inline: false });
    assert.ok(header.startsWith('attachment; filename="Bao cao thuc tap.docx"; filename*=UTF-8\'\''));
    const encodedPart = header.split("filename*=UTF-8''")[1];
    assert.equal(decodeURIComponent(encodedPart), "Báo cáo thực tập.docx");

    const inlineHeader = buildContentDispositionHeader("Đánh giá cuối kỳ.pdf", { inline: true });
    assert.ok(inlineHeader.startsWith('inline; filename="Danh gia cuoi ky.pdf"; filename*=UTF-8\'\''));
    assert.equal(decodeURIComponent(inlineHeader.split("filename*=UTF-8''")[1]), "Đánh giá cuối kỳ.pdf");
  });

  await t.test("Normalizes legacy mojibake InternshipDocument records non-destructively", () => {
    const mojibake = Buffer.from("Nhật ký thực tập.pdf", "utf8").toString("latin1");
    const normalized = normalizeInternshipDocFilenames({
      _id: oid(),
      title: mojibake,
      fileName: mojibake,
    });
    assert.equal(normalized.fileName, "Nhật ký thực tập.pdf");
    assert.equal(normalized.title, "Nhật ký thực tập.pdf");
  });
});

// =========================================================================
// PART 3: SUBMISSION CYCLE PERMISSIONS & PER-LECTURER ISOLATION (3 LECTURERS)
// =========================================================================

test("Part 3 – Independent lecturer submission cycles, permissions, and student consistency", async (t) => {
  const termId = oid();
  const lecAUserId = oid();
  const lecAId = oid();
  const lecBUserId = oid();
  const lecBId = oid();
  const lecCUserId = oid();
  const lecCId = oid();
  const tbmUserId = oid();

  const termState = {
    _id: termId,
    name: "HK1 2026-2027",
    status: "ACTIVE",
    internship: {
      reportCycle: 1,
      lecturerReportCycles: [],
    },
    markModified() {},
    async save() { return this; },
  };

  const internshipsDb = [
    { _id: oid(), academicTermId: termId, lecturerId: lecAId, studentName: "SV A1", reportCycle: 1 },
    { _id: oid(), academicTermId: termId, lecturerId: lecBId, studentName: "SV B1", reportCycle: 1 },
    { _id: oid(), academicTermId: termId, lecturerId: lecCId, studentName: "SV C1", reportCycle: 1 },
  ];

  const lecturerByUserId = new Map([
    [String(lecAUserId), { _id: lecAId }],
    [String(lecBUserId), { _id: lecBId }],
    [String(lecCUserId), { _id: lecCId }],
  ]);

  const lecturerById = new Map([
    [String(lecAId), { _id: lecAId }],
    [String(lecBId), { _id: lecBId }],
    [String(lecCId), { _id: lecCId }],
  ]);

  const commonStubs = [
    [
      Lecturer,
      "findOne",
      (q) => makeLeanQuery(lecturerByUserId.get(String(q?.userId)) || null),
    ],
    [
      Lecturer,
      "findById",
      (id) => makeLeanQuery(lecturerById.get(String(id)) || null),
    ],
    [AcademicTerm, "findById", () => makeLeanQuery(termState)],
    [
      Internship,
      "updateMany",
      async (filter, update) => {
        for (const doc of internshipsDb) {
          const matchTerm = String(doc.academicTermId) === String(filter.academicTermId);
          const matchLec =
            filter.lecturerId === null
              ? doc.lecturerId === null
              : String(doc.lecturerId) === String(filter.lecturerId);
          if (matchTerm && matchLec) {
            doc.reportCycle = update.$set.reportCycle;
          }
        }
        return { acknowledged: true };
      },
    ],
  ];

  await t.test("Lecturer A, B, C configure independent cycles without affecting each other", async () => {
    await withStubs(commonStubs, async () => {
      await internshipService.updateAcademicTermReportCycle(
        termId,
        { userId: lecAUserId, role: "LECTURER" },
        2,
      );
      assert.equal(resolveLecturerReportCycle(termState, lecAId), 2);
      assert.equal(resolveLecturerReportCycle(termState, lecBId), 1);
      assert.equal(resolveLecturerReportCycle(termState, lecCId), 1);
      assert.equal(internshipsDb[0].reportCycle, 2);
      assert.equal(internshipsDb[1].reportCycle, 1);
      assert.equal(internshipsDb[2].reportCycle, 1);

      await internshipService.updateAcademicTermReportCycle(
        termId,
        { userId: lecBUserId, role: "LECTURER" },
        3,
      );
      assert.equal(resolveLecturerReportCycle(termState, lecAId), 2);
      assert.equal(resolveLecturerReportCycle(termState, lecBId), 3);
      assert.equal(resolveLecturerReportCycle(termState, lecCId), 1);
      assert.equal(internshipsDb[0].reportCycle, 2);
      assert.equal(internshipsDb[1].reportCycle, 3);
      assert.equal(internshipsDb[2].reportCycle, 1);

      await internshipService.updateAcademicTermReportCycle(
        termId,
        { userId: lecCUserId, role: "LECTURER" },
        1,
      );
      assert.equal(resolveLecturerReportCycle(termState, lecAId), 2);
      assert.equal(resolveLecturerReportCycle(termState, lecBId), 3);
      assert.equal(resolveLecturerReportCycle(termState, lecCId), 1);
    });
  });

  await t.test("Lecturer A attempting to modify Lecturer B's cycle -> HTTP 403", async () => {
    await withStubs(commonStubs, async () => {
      await assert.rejects(
        () =>
          internshipService.updateAcademicTermReportCycle(
            termId,
            { userId: lecAUserId, role: "LECTURER" },
            1,
            { lecturerId: lecBId },
          ),
        (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN_OTHER_LECTURER_CYCLE",
      );
      assert.equal(resolveLecturerReportCycle(termState, lecBId), 3);
    });
  });

  await t.test("Lecturer B attempting to modify Lecturer A's cycle -> HTTP 403", async () => {
    await withStubs(commonStubs, async () => {
      await assert.rejects(
        () =>
          internshipService.updateAcademicTermReportCycle(
            termId,
            { userId: lecBUserId, role: "LECTURER" },
            1,
            { lecturerId: lecAId },
          ),
        (err) => err.statusCode === 403 && err.errorCode === "FORBIDDEN_OTHER_LECTURER_CYCLE",
      );
      assert.equal(resolveLecturerReportCycle(termState, lecAId), 2);
    });
  });

  await t.test("TBM modifies only Lecturer B's cycle -> Lecturer A and C remain unchanged", async () => {
    await withStubs(commonStubs, async () => {
      await internshipService.updateAcademicTermReportCycle(
        termId,
        { userId: tbmUserId, role: "TBM" },
        1,
        { lecturerId: lecBId },
      );
      assert.equal(resolveLecturerReportCycle(termState, lecAId), 2);
      assert.equal(resolveLecturerReportCycle(termState, lecBId), 1);
      assert.equal(resolveLecturerReportCycle(termState, lecCId), 1);
      assert.equal(internshipsDb[0].reportCycle, 2);
      assert.equal(internshipsDb[1].reportCycle, 1);
      assert.equal(internshipsDb[2].reportCycle, 1);
    });
  });

  await t.test("Students resolve their assigned lecturer's exact cycle", () => {
    assert.equal(
      resolveLecturerReportCycle(termState, internshipsDb[0].lecturerId, internshipsDb[0].reportCycle),
      2,
    );
    assert.equal(
      resolveLecturerReportCycle(termState, internshipsDb[1].lecturerId, internshipsDb[1].reportCycle),
      1,
    );
    assert.equal(
      resolveLecturerReportCycle(termState, internshipsDb[2].lecturerId, internshipsDb[2].reportCycle),
      1,
    );
  });
});
