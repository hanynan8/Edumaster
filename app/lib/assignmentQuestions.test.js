// app/lib/assignmentQuestions.test.js
//
// 🆕 أسئلة الواجب التفاعلية: التحقق من المدخلات + التصحيح التلقائي + مقياس الدرجة.

const mongoose = require("mongoose");
const {
  sanitizeAssignmentQuestions,
  serializeAssignmentQuestions,
  gradeAssignmentQuestions,
  scaleToMaxScore,
  applyEssayGrades,
  serializeQuizResult,
  serializeEssayReviews,
  MAX_ASSIGNMENT_QUESTIONS,
} = require("./assignmentQuestions");

const mc = (over = {}) => ({
  type: "multiple_choice",
  text: "ما عاصمة مصر؟",
  options: [
    { text: "القاهرة", isCorrect: true },
    { text: "الإسكندرية", isCorrect: false },
  ],
  points: 2,
  ...over,
});
const tf = (over = {}) => ({
  type: "true_false",
  text: "الشمس نجم",
  options: [
    { text: "صح", isCorrect: true },
    { text: "غلط", isCorrect: false },
  ],
  ...over,
});

describe("sanitizeAssignmentQuestions", () => {
  it("مفيش أسئلة → قايمة فاضية (المنطق القديم للواجب)", () => {
    expect(sanitizeAssignmentQuestions(undefined)).toEqual({ ok: true, questions: [] });
    expect(sanitizeAssignmentQuestions([])).toEqual({ ok: true, questions: [] });
  });

  it("سؤال صالح بيتنضّف والدرجة الافتراضية 1", () => {
    const r = sanitizeAssignmentQuestions([tf({ text: "  الشمس نجم  " })]);
    expect(r.ok).toBe(true);
    expect(r.questions[0]).toMatchObject({ type: "true_false", text: "الشمس نجم", points: 1 });
  });

  it("🆕 المقالي مدعوم: من غير خيارات، والدرجة الافتراضية 1", () => {
    const r = sanitizeAssignmentQuestions([
      { type: "essay", text: "  اشرح الفوتوسنثسيس  ", options: [{ text: "x", isCorrect: true }] },
    ]);
    expect(r.ok).toBe(true);
    expect(r.questions[0]).toMatchObject({ type: "essay", text: "اشرح الفوتوسنثسيس", options: [], points: 1 });
  });

  it("المقالي لازم له نص سؤال", () => {
    expect(sanitizeAssignmentQuestions([{ type: "essay", text: " " }]).error).toBe("missing_text");
  });

  it("نوع غير معروف لسه بيترفض", () => {
    expect(sanitizeAssignmentQuestions([{ type: "fill_blank", text: "س" }])).toEqual({
      ok: false,
      error: "invalid_type",
      index: 0,
    });
  });

  it("بيرفض: نص فاضي / مفيش إجابة صح / أكتر من إجابة صح في الاختيار من متعدد", () => {
    expect(sanitizeAssignmentQuestions([mc({ text: " " })]).error).toBe("missing_text");
    expect(
      sanitizeAssignmentQuestions([mc({ options: [{ text: "أ", isCorrect: false }, { text: "ب", isCorrect: false }] })]).error
    ).toBe("no_correct_option");
    expect(
      sanitizeAssignmentQuestions([mc({ options: [{ text: "أ", isCorrect: true }, { text: "ب", isCorrect: true }] })]).error
    ).toBe("multiple_correct_answers");
  });

  it("بيرجّع index السؤال اللي فيه المشكلة", () => {
    expect(sanitizeAssignmentQuestions([mc(), mc({ text: "" })])).toMatchObject({ ok: false, index: 1 });
  });

  it("بيحافظ على id السؤال الصالح فقط", () => {
    const id = new mongoose.Types.ObjectId().toString();
    const r = sanitizeAssignmentQuestions([mc({ id }), mc({ id: "not-an-id" })]);
    expect(r.questions[0]._id).toBe(id);
    expect(r.questions[1]._id).toBeUndefined();
  });

  it("حد أقصى لعدد الأسئلة", () => {
    const many = Array.from({ length: MAX_ASSIGNMENT_QUESTIONS + 1 }, () => tf());
    expect(sanitizeAssignmentQuestions(many).error).toBe("too_many_questions");
  });
});

describe("serializeAssignmentQuestions", () => {
  const stored = [{ _id: new mongoose.Types.ObjectId(), ...mc() }];

  it("🔒 للطالب قبل التسليم: من غير isCorrect", () => {
    const [q] = serializeAssignmentQuestions(stored);
    expect(q.options).toEqual([
      { index: 0, text: "القاهرة" },
      { index: 1, text: "الإسكندرية" },
    ]);
    expect(JSON.stringify(q)).not.toContain("isCorrect");
  });

  it("للمدرّس / بعد التسليم: مع isCorrect", () => {
    const [q] = serializeAssignmentQuestions(stored, { revealAnswers: true });
    expect(q.options[0].isCorrect).toBe(true);
    expect(q.options[1].isCorrect).toBe(false);
  });
});

describe("gradeAssignmentQuestions", () => {
  const q1 = { _id: new mongoose.Types.ObjectId(), ...mc({ points: 2 }) };
  const q2 = { _id: new mongoose.Types.ObjectId(), ...tf({ points: 1 }) };

  it("كله صح = 100%", () => {
    const r = gradeAssignmentQuestions(
      [q1, q2],
      [
        { question: q1._id.toString(), selectedOptionIndex: 0 },
        { question: q2._id.toString(), selectedOptionIndex: 0 },
      ]
    );
    expect(r).toMatchObject({ earnedPoints: 3, totalPoints: 3, scorePercent: 100 });
  });

  it("إجابة غلط + سؤال متسيّب فاضي + index خارج النطاق = صفر", () => {
    const r = gradeAssignmentQuestions([q1, q2], [{ question: q1._id.toString(), selectedOptionIndex: 99 }]);
    expect(r.earnedPoints).toBe(0);
    expect(r.answers.map((a) => a.selectedOptionIndex)).toEqual([null, null]);
    expect(r.scorePercent).toBe(0);
  });

  it("درجة جزئية بالنقاط", () => {
    const r = gradeAssignmentQuestions(
      [q1, q2],
      [
        { question: q1._id.toString(), selectedOptionIndex: 0 },
        { question: q2._id.toString(), selectedOptionIndex: 1 },
      ]
    );
    expect(r).toMatchObject({ earnedPoints: 2, totalPoints: 3, scorePercent: 67 });
  });

  it("الطالب مقدرش يفرض isCorrect/points من عنده", () => {
    const r = gradeAssignmentQuestions(
      [q1],
      [{ question: q1._id.toString(), selectedOptionIndex: 1, isCorrect: true, pointsEarned: 999 }]
    );
    expect(r.answers[0]).toMatchObject({ isCorrect: false, pointsEarned: 0 });
  });
});

describe("scaleToMaxScore", () => {
  it("بيحوّل لمقياس الدرجة الكاملة", () => {
    expect(scaleToMaxScore(2, 3, 100)).toBe(66.67);
    expect(scaleToMaxScore(3, 3, 20)).toBe(20);
    expect(scaleToMaxScore(0, 0, 100)).toBe(0);
  });
});

describe("🆕 المقالي في الواجب", () => {
  const mcq = { _id: new mongoose.Types.ObjectId(), ...mc({ points: 2 }) };
  const essay = { _id: new mongoose.Types.ObjectId(), type: "essay", text: "اشرح", options: [], points: 5 };
  const essay2 = { _id: new mongoose.Types.ObjectId(), type: "essay", text: "علّل", options: [], points: 3 };

  it("serialize: المقالي من غير خيارات (حتى مع revealAnswers)", () => {
    const [q] = serializeAssignmentQuestions([essay], { revealAnswers: true });
    expect(q).toMatchObject({ type: "essay", options: [] });
  });

  it("grade: النص بيتخزن، مفيش درجة تلقائية، والتصحيح اليدوي مطلوب", () => {
    const r = gradeAssignmentQuestions(
      [mcq, essay],
      [
        { question: mcq._id.toString(), selectedOptionIndex: 0 },
        { question: essay._id.toString(), textAnswer: "  إجابتي  " },
      ]
    );
    expect(r.pendingReview).toBe(true);
    expect(r.earnedPoints).toBe(2);
    expect(r.totalPoints).toBe(7);
    expect(r.answers[1]).toMatchObject({
      textAnswer: "إجابتي",
      needsManualGrading: true,
      manuallyGraded: false,
      pointsEarned: 0,
    });
  });

  it("🔒 الطالب مقدرش يفرض درجة المقالي من الـ body", () => {
    const r = gradeAssignmentQuestions(
      [essay],
      [{ question: essay._id.toString(), textAnswer: "س", pointsEarned: 5, isCorrect: true, manuallyGraded: true }]
    );
    expect(r.answers[0]).toMatchObject({ pointsEarned: 0, isCorrect: false, manuallyGraded: false });
  });

  it("مقالي فاضي = صفر ومفيش حاجة تستنى المراجعة", () => {
    const r = gradeAssignmentQuestions([essay], [{ question: essay._id.toString(), textAnswer: "   " }]);
    expect(r.pendingReview).toBe(false);
    expect(r.answers[0]).toMatchObject({ textAnswer: null, needsManualGrading: false });
  });

  it("النص الطويل جدًا بيتقص عند الحد الأقصى", () => {
    const r = gradeAssignmentQuestions([essay], [{ question: essay._id.toString(), textAnswer: "أ".repeat(25000) }]);
    expect(r.answers[0].textAnswer.length).toBe(20000);
  });

  describe("applyEssayGrades", () => {
    const makeQuiz = () =>
      gradeAssignmentQuestions(
        [mcq, essay, essay2],
        [
          { question: mcq._id.toString(), selectedOptionIndex: 0 },
          { question: essay._id.toString(), textAnswer: "إجابة 1" },
          { question: essay2._id.toString(), textAnswer: "إجابة 2" },
        ]
      );

    it("بيحط الدرجة ويعيد الحساب، وpendingReview بتفضل لحد ما كل المقالي يتصحح", () => {
      const quiz = makeQuiz();
      const r1 = applyEssayGrades([mcq, essay, essay2], quiz, [{ question: essay._id.toString(), points: 4, feedback: "جيد" }]);
      expect(r1.ok).toBe(true);
      expect(r1.quiz).toMatchObject({ earnedPoints: 6, totalPoints: 10, scorePercent: 60, pendingReview: true });
      expect(r1.quiz.answers[1]).toMatchObject({ pointsEarned: 4, manuallyGraded: true, needsManualGrading: false, feedback: "جيد" });

      const r2 = applyEssayGrades([mcq, essay, essay2], quiz, [{ question: essay2._id.toString(), points: 3 }]);
      expect(r2.quiz).toMatchObject({ earnedPoints: 9, scorePercent: 90, pendingReview: false });
    });

    it("بيرفض درجة أكبر من درجة السؤال أو سالبة أو مش رقم", () => {
      const quiz = makeQuiz();
      for (const points of [6, -1, "abc"]) {
        expect(applyEssayGrades([mcq, essay], quiz, [{ question: essay._id.toString(), points }])).toMatchObject({
          ok: false,
          error: "invalid_points",
          max: 5,
        });
      }
    });

    it("🔒 بيرفض تصحيح سؤال مش مقالي (اختيار من متعدد)", () => {
      const quiz = makeQuiz();
      expect(applyEssayGrades([mcq, essay], quiz, [{ question: mcq._id.toString(), points: 2 }]).error).toBe(
        "invalid_question"
      );
    });

    it("بيرفض قايمة فاضية / نتيجة مش موجودة", () => {
      expect(applyEssayGrades([essay], makeQuiz(), []).error).toBe("no_grades");
      expect(applyEssayGrades([essay], null, [{ question: "x", points: 1 }]).error).toBe("no_quiz");
    });
  });

  it("serializeQuizResult / serializeEssayReviews بيرجّعوا بيانات المقالي", () => {
    const quiz = gradeAssignmentQuestions([essay], [{ question: essay._id.toString(), textAnswer: "إجابة" }]);
    expect(serializeQuizResult(quiz).pendingReview).toBe(true);
    expect(serializeQuizResult(quiz).answers[0]).toMatchObject({ textAnswer: "إجابة", needsManualGrading: true });
    expect(serializeEssayReviews([mcq, essay], quiz)).toEqual([
      expect.objectContaining({
        question: essay._id.toString(),
        maxPoints: 5,
        textAnswer: "إجابة",
        needsManualGrading: true,
        pointsEarned: 0,
      }),
    ]);
  });
});
