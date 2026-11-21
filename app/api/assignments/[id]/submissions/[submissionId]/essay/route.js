// app/api/assignments/[id]/submissions/[submissionId]/essay/route.js
//
// 🆕 تصحيح الأسئلة المقالية داخل الواجب (إجابات الطالب النصية في نفس الصفحة).
//
// PUT /api/assignments/[id]/submissions/[submissionId]/essay
//     { grades: [{ question, points, feedback? }] }
//   → صاحب الكورس / موديريتر / أدمن بس (canGradeCourse).
//   - بيحط درجة (0..points السؤال) + ملاحظة لكل سؤال مقالي، وبيعيد حساب نتيجة الأسئلة.
//   - واجب "أسئلة بس" (allowManualSubmission=false): لما كل المقالي يتصحح، الدرجة النهائية
//     بتتحسب تلقائي (مقياس maxScore) والتسليم بيبقى graded + إشعار للطالب.
//   - واجب فيه تسليم يدوي: الدرجة النهائية لسه بتاعة المدرّس (PUT العادي)، بس الطالب
//     بيتبلّغ إن المقالي اتصحح.

import mongoose from "mongoose";
import { connectToMongo } from "@/app/lib/mongodb";
import { getCourseModel, getAssignmentModel, getSubmissionModel } from "@/app/lib/models";
import { requireSession, canGradeCourse } from "@/app/lib/rbac";
import { applyEssayGrades, scaleToMaxScore, serializeEssayReviews, serializeQuizResult } from "@/app/lib/assignmentQuestions";
import { createNotification } from "@/app/lib/notificationHelpers";

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export async function PUT(request, { params }) {
  try {
    const { id, submissionId } = await params;
    if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(submissionId)) {
      return jsonResponse({ error: "not_found" }, 404);
    }

    await connectToMongo();
    const assignment = await getAssignmentModel().findById(id).lean();
    if (!assignment) return jsonResponse({ error: "not_found" }, 404);
    const course = await getCourseModel().findById(assignment.course).lean();
    const submission = await getSubmissionModel().findOne({ _id: submissionId, assignment: id });
    if (!course || !submission) return jsonResponse({ error: "not_found" }, 404);

    const auth = await requireSession();
    if (auth.response) return auth.response;
    const { session } = auth;
    if (!canGradeCourse(session, course.teacher)) return jsonResponse({ error: "forbidden" }, 403);

    if (!submission.quiz) return jsonResponse({ error: "no_quiz" }, 400);

    const body = await request.json().catch(() => null);
    const questions = assignment.questions || [];

    // نشتغل على نسخة عادية من نتيجة الأسئلة عشان نعدّلها ونحفظها مرة واحدة
    const quiz = submission.quiz.toObject ? submission.quiz.toObject() : { ...submission.quiz };
    const applied = applyEssayGrades(questions, quiz, body?.grades);
    if (!applied.ok) {
      return jsonResponse({ error: applied.error, question: applied.question, max: applied.max }, 400);
    }

    submission.quiz = applied.quiz;
    submission.markModified("quiz");

    const stillPending = applied.quiz.pendingReview;
    const questionsOnly = assignment.allowManualSubmission === false;
    let finalized = false;

    if (questionsOnly && !stillPending) {
      submission.score = scaleToMaxScore(applied.quiz.earnedPoints, applied.quiz.totalPoints, assignment.maxScore);
      submission.status = "graded";
      submission.gradedBy = session.user.id;
      submission.gradedAt = new Date();
      finalized = true;
    }

    await submission.save();

    if (!stillPending) {
      await createNotification({
        user: submission.student,
        type: "assignment_graded",
        key: finalized ? "assignment_graded" : "assignment_essay_graded",
        params: finalized
          ? { assignmentTitle: assignment.title, score: submission.score, maxScore: assignment.maxScore }
          : { assignmentTitle: assignment.title, scorePercent: applied.quiz.scorePercent },
        link: finalized ? `/student/grades` : `/student/assignments/${assignment._id}`,
        course: assignment.course,
      });
    }

    return jsonResponse({
      id: submission._id.toString(),
      status: submission.status,
      score: submission.score,
      finalized,
      quiz: serializeQuizResult(submission.quiz),
      essays: serializeEssayReviews(questions, submission.quiz),
    });
  } catch (err) {
    console.error("[/api/assignments/[id]/submissions/[submissionId]/essay] PUT error:", err);
    return jsonResponse({ error: "internal_error" }, 500);
  }
}
