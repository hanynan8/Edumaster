// app/lib/assignmentEssayGradeRoute.test.js
//
// 🆕 PUT /api/assignments/[id]/submissions/[submissionId]/essay — تصحيح المقالي في الواجب:
// الصلاحيات + نطاق الدرجة + إنهاء الدرجة تلقائي في واجب "أسئلة بس" + الإشعارات.

const mockSession = jest.fn();
const mockCanGrade = jest.fn();
const mockAssignmentFindById = jest.fn();
const mockCourseFindById = jest.fn();
const mockSubmissionFindOne = jest.fn();
const mockNotify = jest.fn();

jest.mock("@/app/lib/mongodb", () => ({ connectToMongo: jest.fn().mockResolvedValue() }));
jest.mock("@/app/lib/models", () => ({
  getAssignmentModel: () => ({ findById: (...a) => mockAssignmentFindById(...a) }),
  getCourseModel: () => ({ findById: (...a) => mockCourseFindById(...a) }),
  getSubmissionModel: () => ({ findOne: (...a) => mockSubmissionFindOne(...a) }),
}));
jest.mock("@/app/lib/rbac", () => ({
  requireSession: (...a) => mockSession(...a),
  canGradeCourse: (...a) => mockCanGrade(...a),
}));
jest.mock("@/app/lib/notificationHelpers", () => ({ createNotification: (...a) => mockNotify(...a) }));

import mongoose from "mongoose";
import { PUT } from "@/app/api/assignments/[id]/submissions/[submissionId]/essay/route";

const ASSIGNMENT_ID = "507f1f77bcf86cd799439011";
const SUBMISSION_ID = "507f1f77bcf86cd799439012";
const qMc = new mongoose.Types.ObjectId();
const qEssay = new mongoose.Types.ObjectId();

const lean = (v) => ({ lean: () => Promise.resolve(v) });
const makeAssignment = (over = {}) => ({
  _id: new mongoose.Types.ObjectId(ASSIGNMENT_ID),
  course: new mongoose.Types.ObjectId(),
  title: "واجب 1",
  maxScore: 20,
  allowManualSubmission: false,
  questions: [
    { _id: qMc, type: "multiple_choice", text: "س1", points: 5, options: [{ text: "أ", isCorrect: true }, { text: "ب", isCorrect: false }] },
    { _id: qEssay, type: "essay", text: "اشرح", points: 5, options: [] },
  ],
  ...over,
});

// submission بسيط بيحاكي mongoose doc (quiz كـ object عادي)
const makeSubmission = () => ({
  _id: new mongoose.Types.ObjectId(SUBMISSION_ID),
  student: "student1",
  status: "submitted",
  score: null,
  quiz: {
    earnedPoints: 5,
    totalPoints: 10,
    scorePercent: 50,
    pendingReview: true,
    answers: [
      { question: qMc, selectedOptionIndex: 0, isCorrect: true, pointsEarned: 5 },
      { question: qEssay, selectedOptionIndex: null, textAnswer: "إجابتي", needsManualGrading: true, manuallyGraded: false, isCorrect: false, pointsEarned: 0 },
    ],
  },
  markModified: jest.fn(),
  save: jest.fn().mockResolvedValue(),
});

const call = (body) =>
  PUT(
    new Request("http://x", { method: "PUT", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    { params: Promise.resolve({ id: ASSIGNMENT_ID, submissionId: SUBMISSION_ID }) }
  );

let submission;
beforeEach(() => {
  jest.clearAllMocks();
  submission = makeSubmission();
  mockSession.mockResolvedValue({ session: { user: { id: "teacher1", role: "teacher" } } });
  mockCanGrade.mockReturnValue(true);
  mockAssignmentFindById.mockReturnValue(lean(makeAssignment()));
  mockCourseFindById.mockReturnValue(lean({ _id: "c1", teacher: "teacher1" }));
  mockSubmissionFindOne.mockResolvedValue(submission);
});

describe("PUT /api/assignments/[id]/submissions/[submissionId]/essay", () => {
  test("أسئلة بس: بعد تصحيح كل المقالي الدرجة النهائية بتتحسب (مقياس maxScore) والتسليم graded + إشعار", async () => {
    const res = await call({ grades: [{ question: qEssay.toString(), points: 3, feedback: "جيد" }] });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.finalized).toBe(true);
    expect(data.status).toBe("graded");
    expect(data.score).toBe(16); // (5+3)/10 * 20
    expect(data.quiz).toMatchObject({ earnedPoints: 8, pendingReview: false });
    expect(data.essays[0]).toMatchObject({ pointsEarned: 3, manuallyGraded: true, feedback: "جيد" });
    expect(submission.save).toHaveBeenCalled();
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ key: "assignment_graded", user: "student1" }));
  });

  test("مع تسليم يدوي مسموح: الدرجة النهائية مبتتلمسش، والطالب بيتبلّغ إن المقالي اتصحح", async () => {
    mockAssignmentFindById.mockReturnValue(lean(makeAssignment({ allowManualSubmission: true })));
    const res = await call({ grades: [{ question: qEssay.toString(), points: 4 }] });
    const data = await res.json();
    expect(data.finalized).toBe(false);
    expect(data.score).toBeNull();
    expect(data.status).toBe("submitted");
    expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ key: "assignment_essay_graded" }));
  });

  test("🔒 درجة أكبر من درجة السؤال → 400 ومفيش حفظ", async () => {
    const res = await call({ grades: [{ question: qEssay.toString(), points: 6 }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_points");
    expect(submission.save).not.toHaveBeenCalled();
  });

  test("🔒 مينفعش تصحّح سؤال اختيار من متعدد بالطريقة دي → 400", async () => {
    const res = await call({ grades: [{ question: qMc.toString(), points: 1 }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_question");
  });

  test("🔒 مش صاحب الكورس/موديريتر → 403", async () => {
    mockCanGrade.mockReturnValue(false);
    const res = await call({ grades: [{ question: qEssay.toString(), points: 3 }] });
    expect(res.status).toBe(403);
    expect(submission.save).not.toHaveBeenCalled();
  });

  test("الطالب لسه ما حلّش الأسئلة (quiz: null) → 400 no_quiz", async () => {
    submission.quiz = null;
    const res = await call({ grades: [{ question: qEssay.toString(), points: 3 }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("no_quiz");
  });

  test("تسليم مش موجود → 404", async () => {
    mockSubmissionFindOne.mockResolvedValue(null);
    expect((await call({ grades: [] })).status).toBe(404);
  });
});
