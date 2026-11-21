// app/lib/assignmentQuestions.js
//
// 🆕 أسئلة تفاعلية داخل الواجب (اختيار من متعدد / صح وغلط) — إضافية جنب منطق
// الواجب الحالي (وصف + مرفق + تسليم ملف/نص). نفس فكرة الكويزات:
//   - المدرّس بيضيف الأسئلة يدوي أو باستيراد PDF (نفس صيغة بنك الأسئلة).
//   - الطالب بيبعت اختياراته بس، والتصحيح كله سيرفر-سايد فور الإرسال.
//   - 🔒 isCorrect ما بيتبعتش للطالب إلا بعد ما يسلّم (مراجعة إجاباته).
//
// بنعيد استخدام قواعد التحقق بتاعة الكويزات (quizQuestionHelpers) عشان السؤال
// يطلع بنفس القيود سواء اتضاف يدوي أو من PDF.

import mongoose from "mongoose";
import {
  validateOptionsLikeForm,
  normalizeOptions,
  normalizePoints,
  MAX_ESSAY_ANSWER_LENGTH,
} from "@/app/lib/quizQuestionHelpers";

// 🆕 essay = سؤال مقالي: الطالب بيكتب إجابته نص في نفس الصفحة، والمدرّس بيصحّحه يدوي
// ويدّيه درجة (0..points). باقي الأنواع بتتصحح تلقائي.
export const ASSIGNMENT_QUESTION_TYPES = ["multiple_choice", "true_false", "essay"];
export const MAX_ASSIGNMENT_QUESTIONS = 100;

/**
 * تنضيف + تحقق من قايمة أسئلة جاية من الـ client.
 * @returns {{ ok: true, questions: object[] } | { ok: false, error: string, index?: number }}
 */
export function sanitizeAssignmentQuestions(raw) {
  if (raw === undefined || raw === null) return { ok: true, questions: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "invalid_questions" };
  if (raw.length > MAX_ASSIGNMENT_QUESTIONS) return { ok: false, error: "too_many_questions" };

  const questions = [];
  for (let index = 0; index < raw.length; index++) {
    const q = raw[index];
    const type = ASSIGNMENT_QUESTION_TYPES.includes(q?.type) ? q.type : null;
    if (!type) return { ok: false, error: "invalid_type", index };

    const text = String(q?.text || "").trim();
    if (!text) return { ok: false, error: "missing_text", index };

    // essay → من غير خيارات خالص (تصحيح يدوي)
    const options = type === "essay" ? [] : normalizeOptions(q?.options);
    const optionsError = validateOptionsLikeForm(type, options);
    if (optionsError) return { ok: false, error: optionsError, index };

    const item = { type, text, options, points: normalizePoints(q?.points) };
    // نحافظ على id السؤال القديم عند التعديل عشان إجابات الطلاب السابقة تفضل مربوطة بيه
    const id = q?.id || q?._id;
    if (id && mongoose.Types.ObjectId.isValid(String(id))) item._id = String(id);
    questions.push(item);
  }
  return { ok: true, questions };
}

/** 🔒 revealAnswers=false (الطالب قبل التسليم) → من غير isCorrect خالص. */
export function serializeAssignmentQuestions(questions, { revealAnswers = false } = {}) {
  return (questions || []).map((q) => ({
    id: q._id.toString(),
    type: q.type,
    text: q.text,
    points: q.points,
    options:
      q.type === "essay"
        ? []
        : (q.options || []).map((o, index) =>
            revealAnswers ? { index, text: o.text, isCorrect: Boolean(o.isCorrect) } : { index, text: o.text }
          ),
  }));
}

/**
 * تصحيح تلقائي للاختيار/صح-غلط + تجميع إجابات المقالي لحد ما المدرّس يصححها.
 * submittedAnswers = [{ question, selectedOptionIndex?, textAnswer? }].
 * سؤال متسيّب فاضي = غلط (selectedOptionIndex: null).
 * المقالي: بيتخزّن النص و needsManualGrading=true (لو الطالب كتب حاجة)، والدرجة 0 مؤقتًا.
 * مقالي فاضي = صفر على طول ومفيش حاجة تستنى المراجعة.
 */
export function gradeAssignmentQuestions(questions, submittedAnswers) {
  const byQuestion = new Map(
    (Array.isArray(submittedAnswers) ? submittedAnswers : [])
      .filter((a) => a && a.question)
      .map((a) => [String(a.question), a])
  );

  let totalPoints = 0;
  let earnedPoints = 0;
  let pendingReview = false;
  const answers = (questions || []).map((q) => {
    totalPoints += q.points;
    const submitted = byQuestion.get(String(q._id));

    if (q.type === "essay") {
      const rawText = typeof submitted?.textAnswer === "string" ? submitted.textAnswer.trim() : "";
      const textAnswer = rawText ? rawText.slice(0, MAX_ESSAY_ANSWER_LENGTH) : null;
      const needsManualGrading = Boolean(textAnswer);
      if (needsManualGrading) pendingReview = true;
      return {
        question: q._id,
        selectedOptionIndex: null,
        textAnswer,
        needsManualGrading,
        manuallyGraded: false,
        feedback: null,
        isCorrect: false,
        pointsEarned: 0,
      };
    }

    const raw = submitted?.selectedOptionIndex;
    const selectedOptionIndex = Number.isInteger(raw) && raw >= 0 && raw < q.options.length ? raw : null;
    const isCorrect = selectedOptionIndex !== null && Boolean(q.options[selectedOptionIndex]?.isCorrect);
    const pointsEarned = isCorrect ? q.points : 0;
    earnedPoints += pointsEarned;
    return { question: q._id, selectedOptionIndex, isCorrect, pointsEarned };
  });

  const scorePercent = totalPoints > 0 ? Math.round((earnedPoints / totalPoints) * 100) : 0;
  return { answers, earnedPoints, totalPoints, scorePercent, pendingReview };
}

/**
 * 🆕 تطبيق درجات المدرّس على الأسئلة المقالية ثم إعادة حساب مجموع النقاط.
 * grades = [{ question, points, feedback? }] — بس للأسئلة المقالية، والدرجة بين 0 و q.points.
 * بتعدّل quiz.answers في مكانها (الـ caller هو اللي بيحفظ).
 * @returns {{ ok: true, quiz: object } | { ok: false, error: string, question?: string, max?: number }}
 */
export function applyEssayGrades(questions, quiz, grades) {
  if (!quiz || !Array.isArray(quiz.answers)) return { ok: false, error: "no_quiz" };
  if (!Array.isArray(grades) || grades.length === 0) return { ok: false, error: "no_grades" };

  const questionById = new Map((questions || []).map((q) => [String(q._id), q]));

  for (const g of grades) {
    const q = questionById.get(String(g?.question));
    const answer = quiz.answers.find((a) => String(a.question) === String(g?.question));
    if (!q || !answer || q.type !== "essay") return { ok: false, error: "invalid_question" };
    const points = Number(g.points);
    if (!Number.isFinite(points) || points < 0 || points > q.points) {
      return { ok: false, error: "invalid_points", question: String(q._id), max: q.points };
    }
    answer.pointsEarned = points;
    answer.isCorrect = points >= q.points;
    answer.needsManualGrading = false;
    answer.manuallyGraded = true;
    if (g.feedback !== undefined) answer.feedback = String(g.feedback || "").trim().slice(0, 5000) || null;
  }

  quiz.earnedPoints = quiz.answers.reduce((sum, a) => sum + (a.pointsEarned || 0), 0);
  quiz.scorePercent = quiz.totalPoints > 0 ? Math.round((quiz.earnedPoints / quiz.totalPoints) * 100) : 0;
  quiz.pendingReview = quiz.answers.some((a) => a.needsManualGrading);
  return { ok: true, quiz };
}

/** تحويل درجة الأسئلة لمقياس الدرجة الكاملة للواجب (maxScore)، بكسرين عشريين. */
export function scaleToMaxScore(earnedPoints, totalPoints, maxScore) {
  if (!totalPoints || totalPoints <= 0) return 0;
  return Math.round((earnedPoints / totalPoints) * maxScore * 100) / 100;
}

/** نتيجة الأسئلة للعرض (بعد التسليم — كشف الإجابة الصح مقبول وقتها). */
export function serializeQuizResult(quiz) {
  if (!quiz) return null;
  return {
    earnedPoints: quiz.earnedPoints,
    totalPoints: quiz.totalPoints,
    scorePercent: quiz.scorePercent,
    pendingReview: Boolean(quiz.pendingReview),
    submittedAt: quiz.submittedAt,
    answers: (quiz.answers || []).map((a) => ({
      question: a.question.toString(),
      selectedOptionIndex: a.selectedOptionIndex ?? null,
      isCorrect: a.isCorrect,
      pointsEarned: a.pointsEarned,
      textAnswer: a.textAnswer ?? null,
      needsManualGrading: Boolean(a.needsManualGrading),
      manuallyGraded: Boolean(a.manuallyGraded),
      feedback: a.feedback ?? null,
    })),
  };
}

/** ملخص خفيف (للقوايم) — من غير تفاصيل الإجابات. */
export function summarizeQuizResult(quiz) {
  if (!quiz) return null;
  return {
    earnedPoints: quiz.earnedPoints,
    totalPoints: quiz.totalPoints,
    scorePercent: quiz.scorePercent,
    pendingReview: Boolean(quiz.pendingReview),
  };
}

/**
 * 🆕 إجابات المقالي لتسليم واحد (للمدرّس): كل سؤال مقالي + نص الطالب + درجته/ملاحظته.
 * بترجع [] لو الواجب مفيهوش مقالي.
 */
export function serializeEssayReviews(questions, quiz) {
  const answerByQ = new Map((quiz?.answers || []).map((a) => [String(a.question), a]));
  return (questions || [])
    .filter((q) => q.type === "essay")
    .map((q) => {
      const a = answerByQ.get(String(q._id));
      return {
        question: q._id.toString(),
        text: q.text,
        maxPoints: q.points,
        answered: Boolean(a),
        textAnswer: a?.textAnswer ?? null,
        pointsEarned: a?.pointsEarned ?? 0,
        needsManualGrading: Boolean(a?.needsManualGrading),
        manuallyGraded: Boolean(a?.manuallyGraded),
        feedback: a?.feedback ?? null,
      };
    });
}
