"use client";

// app/teacher/assignments/[assignmentId]/submissions/page.jsx
//
// Phase 4 — اليوم 39-40: "Teacher: تصحيح يدوي + درجة + Feedback" — قائمة كل
// تسليمات الطلاب لواجب معيّن، مع فورم تصحيح مباشر لكل تسليم.

import { useEffect, useState, use as usePromise } from "react";
import Link from "next/link";
import { ArrowRight, ArrowLeft, ListChecks, Loader, CheckCircle2, Clock, MessageSquare, PenLine } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";
import AssignmentMedia from "@/app/components/AssignmentMedia";
import FileViewer from "@/app/components/FileViewer";
import ThreadChat from "@/app/components/ThreadChat";

const STRINGS = {
  ar: {
    statusSubmitted: "مُسلَّم",
    statusLate: "متأخر",
    statusGraded: "مُصحَّح",
    scoreRange: (max) => `يجب أن تكون الدرجة بين 0 و ${max}`,
    loadError: "تعذّر تحميل التسليمات",
    gradeSaveError: "حدث خطأ أثناء حفظ الدرجة",
    backToCourses: "الرجوع إلى دوراتي",
    submissionsFor: "تسليمات",
    fullScore: "الدرجة الكاملة",
    noSubmissionsYet: "لم يسلّم أحد هذا الواجب بعد",
    submittedAt: "تم التسليم في",
    viewSubmittedFile: "الملف المُسلَّم",
    quizScore: "درجة الأسئلة (تصحيح تلقائي)",
    essaySection: "الأسئلة المقالية",
    essayPending: "بانتظار تصحيحك",
    essayNoAnswer: "لم يجب الطالب عن هذا السؤال (صفر)",
    essayPoints: (max) => `الدرجة من ${max}`,
    essayFeedback: "ملاحظة للطالب (اختياري)",
    saveEssay: "حفظ درجات المقالي",
    essayInvalid: (max) => `درجة السؤال المقالي يجب أن تكون بين 0 و ${max}`,
    essaySaveError: "حدث خطأ أثناء حفظ درجات المقالي",
    essayFinalized: "تم حساب الدرجة النهائية للواجب تلقائيًا",
    feedbackPlaceholder: "ملاحظات للطالب (اختياري)",
    update: "تحديث",
    grade: "تصحيح",
  },
  en: {
    statusSubmitted: "Submitted",
    statusLate: "Late",
    statusGraded: "Graded",
    scoreRange: (max) => `Score must be between 0 and ${max}`,
    loadError: "Couldn't load submissions",
    gradeSaveError: "Something went wrong while saving the grade",
    backToCourses: "Back to my courses",
    submissionsFor: "Submissions",
    fullScore: "Full score",
    noSubmissionsYet: "No one has submitted this assignment yet",
    submittedAt: "Submitted on",
    viewSubmittedFile: "Submitted file",
    quizScore: "Questions score (auto-graded)",
    essaySection: "Essay questions",
    essayPending: "Waiting for your grading",
    essayNoAnswer: "The student didn't answer this question (zero)",
    essayPoints: (max) => `Points out of ${max}`,
    essayFeedback: "Feedback for the student (optional)",
    saveEssay: "Save essay grades",
    essayInvalid: (max) => `Essay points must be between 0 and ${max}`,
    essaySaveError: "Something went wrong while saving the essay grades",
    essayFinalized: "The final assignment grade was calculated automatically",
    feedbackPlaceholder: "Feedback for the student (optional)",
    update: "Update",
    grade: "Grade",
  },
};

function GradeForm({ submission, maxScore, onGraded }) {
  const [score, setScore] = useState(submission.score ?? "");
  const [feedback, setFeedback] = useState(submission.feedback ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    const numScore = Number(score);
    if (!Number.isFinite(numScore) || numScore < 0 || numScore > maxScore) {
      return setError(t.scoreRange(maxScore));
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/assignments/${submission.assignment || ""}`.replace(/\/$/, "") === "" ? "" : "", {});
    } catch {
      // placeholder — replaced below by real call
    }
  }

  return null;
}

export default function AssignmentSubmissionsPage({ params }) {
  const { assignmentId } = usePromise(params);
  const { language, isRTL } = useLanguage();
  const t = STRINGS[language] || STRINGS.en;
  const BackArrow = isRTL ? ArrowRight : ArrowLeft;
  const locale = language === "ar" ? "ar-EG" : language === "es" ? "es-ES" : "en-US";
  const discussionLabel = language === "ar" ? "المحادثة مع الطالب" : "Discussion with student";
  const STATUS_LABELS = {
    submitted: { label: t.statusSubmitted, cls: "bg-[#EBEFF6] text-[#003A91]" },
    late: { label: t.statusLate, cls: "bg-amber-50 text-amber-600" },
    graded: { label: t.statusGraded, cls: "bg-green-50 text-green-600" },
  };
  const [data, setData] = useState(null);
  const [openThreadId, setOpenThreadId] = useState(null); // 🆕
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState({}); // submissionId -> { score, feedback }
  const [savingId, setSavingId] = useState(null);
  const [essayDrafts, setEssayDrafts] = useState({}); // `${submissionId}:${questionId}` -> { points, feedback }
  const [savingEssayId, setSavingEssayId] = useState(null);

  async function load() {
    try {
      const res = await fetch(`/api/assignments/${assignmentId}/submissions`);
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error);
      setData(json);
      setDrafts(
        Object.fromEntries(
          json.submissions.map((s) => [s.id, { score: s.score ?? "", feedback: s.feedback ?? "" }])
        )
      );
      setEssayDrafts(
        Object.fromEntries(
          json.submissions.flatMap((s) =>
            (s.essays || []).map((e) => [
              `${s.id}:${e.question}`,
              { points: e.manuallyGraded ? e.pointsEarned : "", feedback: e.feedback ?? "" },
            ])
          )
        )
      );
    } catch {
      setError(t.loadError);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignmentId]);

  function updateDraft(id, field, value) {
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], [field]: value } }));
  }

  function updateEssayDraft(key, field, value) {
    setEssayDrafts((prev) => ({ ...prev, [key]: { ...prev[key], [field]: value } }));
  }

  // 🆕 حفظ درجات الأسئلة المقالية لتسليم واحد (بس الأسئلة اللي فيها إجابة مكتوبة)
  async function handleSaveEssays(submission) {
    const grades = [];
    for (const e of submission.essays) {
      if (!e.textAnswer) continue;
      const draft = essayDrafts[`${submission.id}:${e.question}`] || {};
      if (draft.points === "" || draft.points === undefined) continue; // لسه ما اتصحّحش
      const points = Number(draft.points);
      if (!Number.isFinite(points) || points < 0 || points > e.maxPoints) {
        alert(t.essayInvalid(e.maxPoints));
        return;
      }
      grades.push({ question: e.question, points, feedback: draft.feedback || "" });
    }
    if (grades.length === 0) return;

    setSavingEssayId(submission.id);
    try {
      const res = await fetch(`/api/assignments/${assignmentId}/submissions/${submission.id}/essay`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grades }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error);
      setData((prev) => ({
        ...prev,
        submissions: prev.submissions.map((x) =>
          x.id === submission.id
            ? {
                ...x,
                essays: json.essays,
                quiz: { earnedPoints: json.quiz.earnedPoints, totalPoints: json.quiz.totalPoints, scorePercent: json.quiz.scorePercent, pendingReview: json.quiz.pendingReview },
                status: json.status,
                score: json.score,
              }
            : x
        ),
      }));
      if (json.finalized) {
        setDrafts((prev) => ({ ...prev, [submission.id]: { ...prev[submission.id], score: json.score ?? "" } }));
      }
    } catch {
      alert(t.essaySaveError);
    } finally {
      setSavingEssayId(null);
    }
  }

  async function handleGrade(submissionId) {
    const draft = drafts[submissionId];
    const score = Number(draft.score);
    if (!Number.isFinite(score) || score < 0 || score > data.maxScore) {
      alert(t.scoreRange(data.maxScore));
      return;
    }
    setSavingId(submissionId);
    try {
      const res = await fetch(`/api/assignments/${assignmentId}/submissions/${submissionId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ score, feedback: draft.feedback }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error);
      setData((prev) => ({
        ...prev,
        submissions: prev.submissions.map((s) =>
          s.id === submissionId ? { ...s, score: json.score, feedback: json.feedback, status: "graded", gradedAt: json.gradedAt } : s
        ),
      }));
    } catch {
      alert(t.gradeSaveError);
    } finally {
      setSavingId(null);
    }
  }

  if (error) return <div className="max-w-4xl mx-auto px-6 py-16 text-center text-red-500">{error}</div>;
  if (!data) {
    return (
      <div className="flex justify-center py-24">
        <Loader className="animate-spin text-[#2456A1]" size={36} />
      </div>
    );
  }

  return (
    <div dir={isRTL ? "rtl" : "ltr"} className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
      <Link href="/teacher" className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800 mb-6">
        <BackArrow size={15} /> {t.backToCourses}
      </Link>

      <h1 className="text-xl font-semibold text-gray-800 mb-1">{t.submissionsFor}: {data.assignmentTitle}</h1>
      <p className="text-sm text-gray-400 mb-8">{data.courseTitle} · {t.fullScore} {data.maxScore}</p>

      {data.submissions.length === 0 ? (
        <div className="bg-white border-2 border-dashed border-gray-200 rounded-2xl py-14 text-center text-gray-400">
          {t.noSubmissionsYet}
        </div>
      ) : (
        <div className="space-y-4">
          {data.submissions.map((s) => {
            const draft = drafts[s.id] || { score: "", feedback: "" };
            const status = STATUS_LABELS[s.status] || STATUS_LABELS.submitted;
            return (
              <div key={s.id} className="bg-white rounded-2xl border border-gray-200 p-5">
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div>
                    <p className="font-bold text-gray-800">{s.studentName}</p>
                    <p className="text-xs text-gray-400">{s.studentEmail}</p>
                  </div>
                  <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full shrink-0 ${status.cls}`}>{status.label}</span>
                </div>

                <div className="flex items-center gap-2 text-xs text-gray-400 mb-3">
                  <Clock size={12} /> {t.submittedAt} {new Date(s.submittedAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}
                </div>

                {/* 🆕 درجة الأسئلة التفاعلية (لو الواجب فيه أسئلة وحلّها الطالب) */}
                {s.quiz && (
                  <div className="inline-flex items-center gap-2 text-sm font-semibold text-[#003A91] bg-[#EBEFF6] rounded-xl px-3 py-2 mb-3">
                    <ListChecks size={15} /> {t.quizScore}: {s.quiz.earnedPoints} / {s.quiz.totalPoints} ({s.quiz.scorePercent}%)
                  </div>
                )}
                {/* 🆕 الأسئلة المقالية: إجابة الطالب النصية + درجة وملاحظة لكل سؤال */}
                {(s.essays || []).length > 0 && (
                  <div className="border border-gray-100 rounded-xl p-4 mb-3 space-y-4">
                    <p className="text-sm font-semibold text-gray-700 flex items-center gap-2">
                      <PenLine size={15} /> {t.essaySection}
                      {s.quiz?.pendingReview && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-600">{t.essayPending}</span>
                      )}
                    </p>
                    {s.essays.map((e, ei) => {
                      const key = `${s.id}:${e.question}`;
                      const draft = essayDrafts[key] || { points: "", feedback: "" };
                      return (
                        <div key={e.question} className="space-y-2">
                          <p className="text-sm font-semibold text-gray-800 whitespace-pre-line break-words">
                            {ei + 1}. {e.text}
                          </p>
                          {e.textAnswer ? (
                            <>
                              <div className="bg-gray-50 rounded-lg px-3 py-2.5 text-sm text-gray-700 whitespace-pre-line break-words">
                                {e.textAnswer}
                              </div>
                              <div className="grid sm:grid-cols-[140px_1fr] gap-2">
                                <input
                                  type="number"
                                  min={0}
                                  max={e.maxPoints}
                                  step={0.5}
                                  placeholder={t.essayPoints(e.maxPoints)}
                                  className="border border-gray-300 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#5279B4]"
                                  value={draft.points}
                                  onChange={(ev) => updateEssayDraft(key, "points", ev.target.value)}
                                />
                                <input
                                  type="text"
                                  placeholder={t.essayFeedback}
                                  className="border border-gray-300 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#5279B4]"
                                  value={draft.feedback}
                                  onChange={(ev) => updateEssayDraft(key, "feedback", ev.target.value)}
                                />
                              </div>
                            </>
                          ) : (
                            <p className="text-xs text-amber-600">{t.essayNoAnswer}</p>
                          )}
                        </div>
                      );
                    })}
                    {s.essays.some((e) => e.textAnswer) && (
                      <button
                        type="button"
                        onClick={() => handleSaveEssays(s)}
                        disabled={savingEssayId === s.id}
                        className="flex items-center justify-center gap-1.5 bg-[#003A91] text-white text-sm font-semibold px-4 py-2 rounded-xl hover:bg-[#002E74] disabled:opacity-60"
                      >
                        {savingEssayId === s.id ? <Loader size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                        {t.saveEssay}
                      </button>
                    )}
                  </div>
                )}
                {/* 🆕 عرض ملف التسليم داخل المنصة بدون تحميل */}
                {s.fileUrl && (
                  <FileViewer className="mb-3" url={s.fileUrl} title={s.studentName} label={t.viewSubmittedFile} />
                )}
                {s.mediaUrl && (
                  <div className="mb-3">
                    <AssignmentMedia url={s.mediaUrl} type={s.mediaType} title={s.studentName} />
                  </div>
                )}
                {s.textAnswer && (
                  <div className="bg-gray-50 rounded-xl p-3 text-sm text-gray-600 whitespace-pre-line mb-3">{s.textAnswer}</div>
                )}

                <div className="grid sm:grid-cols-[120px_1fr_auto] gap-3 items-start pt-3 border-t border-gray-100">
                  <input
                    type="number"
                    min={0}
                    max={data.maxScore}
                    placeholder={`0-${data.maxScore}`}
                    className="border border-gray-300 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#5279B4]"
                    value={draft.score}
                    onChange={(e) => updateDraft(s.id, "score", e.target.value)}
                  />
                  <textarea
                    rows={3}
                    placeholder={t.feedbackPlaceholder}
                    className="border border-gray-300 rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#5279B4] resize-y"
                    value={draft.feedback}
                    onChange={(e) => updateDraft(s.id, "feedback", e.target.value)}
                  />
                  <button
                    onClick={() => handleGrade(s.id)}
                    disabled={savingId === s.id}
                    className="flex items-center justify-center gap-1.5 bg-[#003A91] text-white text-sm font-semibold px-4 py-2 rounded-xl hover:bg-[#002E74] disabled:opacity-60"
                  >
                    {savingId === s.id ? <Loader size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                    {s.status === "graded" ? t.update : t.grade}
                  </button>
                </div>

                {/* 🆕 محادثة نصية مع الطالب (المدرّس/الموديريتر ⇄ الطالب) */}
                <button
                  type="button"
                  onClick={() => setOpenThreadId(openThreadId === s.id ? null : s.id)}
                  className="flex items-center gap-1.5 text-xs font-semibold text-[#003A91] hover:underline mt-4"
                >
                  <MessageSquare size={13} /> {discussionLabel}
                  {s.messagesCount > 0 ? ` (${s.messagesCount})` : ""}
                </button>
                {openThreadId === s.id && (
                  <div className="mt-3">
                    <ThreadChat endpoint={`/api/assignments/${assignmentId}/submissions/${s.id}/messages`} viewer="staff" allowVoice />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}