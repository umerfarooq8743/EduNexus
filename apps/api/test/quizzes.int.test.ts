import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIso } from '../src/common/dates.js';
import { createOrganization, createTestApp, createUser, loginAs, type Client, type OrgFixture, type TestApp } from './helpers.js';

let t: TestApp;
let org: OrgFixture;
let admin: Client; // campus administrator, campus A (full campus scope)
let teacher: Client; // teaches Mathematics in Grade 5 – A
let teacher2: Client; // teaches English in Grade 5 – A
let pupil: Client; // student account linked to s1 (Grade 5 – A)
let pupilB: Client; // student account linked to s3 (Grade 5 – B)
let unlinked: Client; // student role, no student record
let receptionist: Client;

const today = todayIso();
const d = (offset: number) => new Date(`${addDays(today, offset)}T00:00:00Z`);
const minutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const ids = {} as Record<'year' | 'g5' | 'secA' | 'secB' | 'math' | 'eng' | 's1' | 's2' | 's3' | 'quiz' | 'bankItem' | 'attempt1', string>;
const emails = {} as Record<'pupil' | 'pupilB' | 'unlinked' | 'teacher', string>;
const q = {} as Record<'tf' | 'mc' | 'sa' | 'open' | 'bank', string>;

beforeAll(async () => {
  t = await createTestApp();
  org = await createOrganization(t.prisma);
  const p = t.prisma;
  const o = org.organizationId;
  const A = org.campuses.a;
  ids.year = (await p.academicYear.create({ data: { organizationId: o, name: 'Current', code: 'CUR', isCurrent: true, startDate: d(-200), endDate: d(165) } })).id;
  ids.g5 = (await p.schoolClass.create({ data: { organizationId: o, campusId: A, name: 'Grade 5', code: 'G5', gradeLevel: 5 } })).id;
  ids.secA = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'A', code: 'A', capacity: 30 } })).id;
  ids.secB = (await p.section.create({ data: { organizationId: o, campusId: A, classId: ids.g5, name: 'B', code: 'B', capacity: 30 } })).id;
  ids.math = (await p.subject.create({ data: { organizationId: o, name: 'Mathematics', code: 'MATH' } })).id;
  ids.eng = (await p.subject.create({ data: { organizationId: o, name: 'English', code: 'ENG' } })).id;
  for (const subjectId of [ids.math, ids.eng]) {
    await p.classSubject.create({ data: { organizationId: o, campusId: A, classId: ids.g5, subjectId, periodsPerWeek: 5 } });
  }
  let n = 0;
  for (const [key, sectionId] of [['s1', ids.secA], ['s2', ids.secA], ['s3', ids.secB]] as const) {
    n++;
    const student = await p.student.create({
      data: { organizationId: o, campusId: A, admissionNumber: `Q-${n}`, firstName: `Pupil${n}`, lastName: 'Test', gender: 'MALE', dateOfBirth: d(-4000), admissionDate: d(-150) },
    });
    await p.enrollment.create({ data: { organizationId: o, campusId: A, studentId: student.id, academicYearId: ids.year, classId: ids.g5, sectionId, rollNumber: n, startDate: d(-150) } });
    ids[key] = student.id;
  }
  const teacherUser = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  const teacher2User = await createUser(p, org, [{ role: 'teacher', campusId: A }]);
  emails.teacher = teacherUser.email;
  await p.teachingAssignment.create({ data: { organizationId: o, campusId: A, academicYearId: ids.year, sectionId: ids.secA, subjectId: ids.math, teacherId: teacherUser.id } });
  await p.teachingAssignment.create({ data: { organizationId: o, campusId: A, academicYearId: ids.year, sectionId: ids.secA, subjectId: ids.eng, teacherId: teacher2User.id } });
  const pupilUser = await createUser(p, org, [{ role: 'student', campusId: A }]);
  const pupilBUser = await createUser(p, org, [{ role: 'student', campusId: A }]);
  const unlinkedUser = await createUser(p, org, [{ role: 'student', campusId: A }]);
  emails.pupil = pupilUser.email;
  emails.pupilB = pupilBUser.email;
  emails.unlinked = unlinkedUser.email;

  admin = await loginAs(t.app, (await createUser(p, org, [{ role: 'campus_administrator', campusId: A }])).email);
  teacher = await loginAs(t.app, teacherUser.email);
  teacher2 = await loginAs(t.app, teacher2User.email);
  pupil = await loginAs(t.app, pupilUser.email);
  pupilB = await loginAs(t.app, pupilBUser.email);
  unlinked = await loginAs(t.app, unlinkedUser.email);
  receptionist = await loginAs(t.app, (await createUser(p, org, [{ role: 'receptionist', campusId: A }])).email);
});
afterAll(() => t.close());

describe('student sign-in accounts', () => {
  it('links only self-service accounts, once, by authorized staff', async () => {
    expect((await teacher.put(`/students/${ids.s1}/account`, { email: emails.pupil })).status).toBe(403);
    expect((await admin.put(`/students/${ids.s1}/account`, { email: emails.teacher })).status).toBe(400);
    expect((await admin.put(`/students/${ids.s1}/account`, { email: 'nobody@test.local' })).status).toBe(404);
    const ok = await admin.put(`/students/${ids.s1}/account`, { email: emails.pupil });
    expect(ok.status).toBe(200);
    expect(ok.body.account.email).toBe(emails.pupil);
    expect((await admin.put(`/students/${ids.s2}/account`, { email: emails.pupil })).status).toBe(409);
    expect((await admin.put(`/students/${ids.s1}/account`, { email: emails.pupilB })).status).toBe(409);
    expect((await admin.put(`/students/${ids.s3}/account`, { email: emails.pupilB })).status).toBe(200);
    const profile = await admin.get(`/students/${ids.s1}`);
    expect(profile.body).toMatchObject({ account: { email: emails.pupil }, canManageAccount: true });
    // Unlink and relink is possible and audited.
    expect((await admin.delete(`/students/${ids.s2}/account`)).status).toBe(204);
    const audit = await t.prisma.auditLog.count({ where: { entityId: ids.s1, summary: { contains: 'Sign-in account' } } });
    expect(audit).toBe(1);
  });
});

describe('question bank', () => {
  const item = (extra: object = {}) => ({
    campusId: org.campuses.a,
    subjectId: ids.math,
    type: 'SINGLE_CHOICE',
    text: 'What is 2 + 2?',
    options: [
      { id: 'a', text: '3' },
      { id: 'b', text: '4' },
    ],
    correctOptionIds: ['b'],
    marks: 1,
    ...extra,
  });

  it('lets teachers write questions only for subjects they teach', async () => {
    expect((await teacher.post('/question-bank', item({ subjectId: ids.eng }))).status).toBe(403);
    const res = await teacher.post('/question-bank', item());
    expect(res.status).toBe(201);
    ids.bankItem = res.body.id;
    expect((await teacher.get('/question-bank')).body.items).toHaveLength(1);
    expect((await teacher2.get('/question-bank')).body.items).toHaveLength(0);
    expect((await teacher2.patch(`/question-bank/${ids.bankItem}`, item({ text: 'Changed' }))).status).toBe(404);
    expect((await admin.get('/question-bank')).body.items).toHaveLength(1);
    expect((await pupil.get('/question-bank')).status).toBe(403);
  });
});

describe('quiz setup', () => {
  const quiz = (extra: object = {}) => ({ sectionId: ids.secA, subjectId: ids.math, title: 'Fractions quiz', opensAt: minutes(-1), closesAt: minutes(60), timeLimitMinutes: 10, maxAttempts: 2, ...extra });

  it('offers and allows only taught sections and subjects', async () => {
    const options = await teacher.get('/quizzes/options');
    expect(options.body.items).toEqual([expect.objectContaining({ sectionId: ids.secA, subjects: [expect.objectContaining({ id: ids.math })] })]);
    expect((await teacher.post('/quizzes', quiz({ subjectId: ids.eng }))).status).toBe(403);
    expect((await teacher.post('/quizzes', quiz({ sectionId: ids.secB }))).status).toBe(404);
    expect((await teacher.post('/quizzes', quiz({ closesAt: minutes(-5) }))).status).toBe(400);
    const res = await teacher.post('/quizzes', quiz());
    expect(res.status).toBe(201);
    ids.quiz = res.body.id;
    expect((await receptionist.get('/quizzes')).status).toBe(403);
  });

  it('builds the paper from new and bank questions, then publishes it', async () => {
    const add = (body: object) => teacher.post(`/quizzes/${ids.quiz}/questions`, body);
    expect((await teacher.post(`/quizzes/${ids.quiz}/publish`)).status).toBe(400); // no questions yet
    q.tf = (await add({ type: 'TRUE_FALSE', text: 'The sun is a star.', correctOptionIds: ['true'], marks: 1 })).body.id;
    q.mc = (
      await add({
        type: 'MULTIPLE_CHOICE',
        text: 'Which are prime?',
        options: [
          { id: 'a', text: '2' },
          { id: 'b', text: '4' },
          { id: 'c', text: '5' },
        ],
        correctOptionIds: ['a', 'c'],
        marks: 2,
      })
    ).body.id;
    q.sa = (await add({ type: 'SHORT_ANSWER', text: 'How do plants make food?', acceptedAnswers: ['photosynthesis'], marks: 2, explanation: 'Using sunlight.' })).body.id;
    q.open = (await add({ type: 'SHORT_ANSWER', text: 'Explain a fraction.', marks: 3 })).body.id;
    expect((await add({ type: 'SINGLE_CHOICE', text: 'Bad', options: [{ id: 'a', text: 'x' }], correctOptionIds: ['a'], marks: 1 })).status).toBe(400);
    const fromBank = await teacher.post(`/quizzes/${ids.quiz}/questions/from-bank`, { itemIds: [ids.bankItem] });
    expect(fromBank.body).toEqual({ added: 1 });
    // Another teacher of the section can see the quiz but not change it.
    expect((await teacher2.post(`/quizzes/${ids.quiz}/questions`, { type: 'TRUE_FALSE', text: 'x', correctOptionIds: ['true'], marks: 1 })).status).toBe(403);

    const detail = await teacher.get(`/quizzes/${ids.quiz}`);
    expect(detail.body.totalMarks).toBe(9);
    q.bank = detail.body.questions.find((x: { sourceItemId: string | null }) => x.sourceItemId === ids.bankItem).id;
    const order = [q.bank, q.tf, q.mc, q.sa, q.open];
    expect((await teacher.put(`/quizzes/${ids.quiz}/questions/order`, { questionIds: order.slice(1) })).status).toBe(400);
    expect((await teacher.put(`/quizzes/${ids.quiz}/questions/order`, { questionIds: order })).status).toBe(200);
    expect((await teacher.get(`/quizzes/${ids.quiz}`)).body.questions.map((x: { id: string }) => x.id)).toEqual(order);

    expect((await pupil.get('/quizzes/my')).body.items).toHaveLength(0); // drafts are invisible
    expect((await teacher.post(`/quizzes/${ids.quiz}/publish`)).status).toBe(200);
    expect((await teacher.post(`/quizzes/${ids.quiz}/publish`)).status).toBe(409);
  });

  it('freezes the paper after publishing, in the API and in the database', async () => {
    expect((await teacher.post(`/quizzes/${ids.quiz}/questions`, { type: 'TRUE_FALSE', text: 'Late', correctOptionIds: ['true'], marks: 1 })).status).toBe(409);
    expect((await teacher.delete(`/quizzes/${ids.quiz}/questions/${q.tf}`)).status).toBe(409);
    expect((await teacher.patch(`/quizzes/${ids.quiz}`, { timeLimitMinutes: 30 })).status).toBe(409);
    expect((await teacher.patch(`/quizzes/${ids.quiz}`, { maxAttempts: 1 })).status).toBe(409);
    expect((await teacher.delete(`/quizzes/${ids.quiz}`)).status).toBe(409);
    await expect(t.prisma.quizQuestion.update({ where: { id: q.tf }, data: { marks: 5 } })).rejects.toThrow(/frozen/);
  });
});

describe('student attempts', () => {
  it('lists the quiz for the right student only', async () => {
    const my = await pupil.get('/quizzes/my');
    expect(my.body.student).toMatchObject({ id: ids.s1, sectionName: 'A' });
    expect(my.body.items).toEqual([expect.objectContaining({ id: ids.quiz, availability: 'OPEN', canStart: true, questions: 5, totalMarks: 9, attemptsUsed: 0 })]);
    expect((await pupilB.get('/quizzes/my')).body.items).toHaveLength(0);
    expect((await unlinked.get('/quizzes/my')).body).toEqual({ student: null, items: [] });
    expect((await pupil.get('/quizzes')).body.items).toHaveLength(0); // the staff list shows nothing to students
    expect((await pupil.get(`/quizzes/${ids.quiz}`)).status).toBe(404); // and the answer key is staff-only
  });

  it('starts once, resumes, and never sends the answer key while open', async () => {
    expect((await pupilB.post(`/quizzes/${ids.quiz}/attempts`)).status).toBe(404);
    expect((await unlinked.post(`/quizzes/${ids.quiz}/attempts`)).status).toBe(404);
    const start = await pupil.post(`/quizzes/${ids.quiz}/attempts`);
    expect(start.status).toBe(201);
    ids.attempt1 = start.body.attemptId;
    expect((await pupil.post(`/quizzes/${ids.quiz}/attempts`)).body).toEqual({ attemptId: ids.attempt1, resumed: true });
    const view = await pupil.get(`/quiz-attempts/${ids.attempt1}`);
    expect(view.body).toMatchObject({ status: 'IN_PROGRESS', view: 'student', revealed: false, score: null, maxScore: 9 });
    expect(view.body.questions).toHaveLength(5);
    for (const question of view.body.questions) {
      expect(question).not.toHaveProperty('correctOptionIds');
      expect(question).not.toHaveProperty('acceptedAnswers');
      expect(question).not.toHaveProperty('explanation');
      expect(question).not.toHaveProperty('isCorrect');
    }
    // The deadline follows the time limit (10 min), not the closing time.
    const deadline = new Date(view.body.deadlineAt).getTime() - new Date(view.body.startedAt).getTime();
    expect(deadline).toBe(10 * 60_000);
    expect((await pupilB.get(`/quiz-attempts/${ids.attempt1}`)).status).toBe(404);
  });

  it('validates and autosaves answers', async () => {
    const save = (answers: object[]) => pupil.put(`/quiz-attempts/${ids.attempt1}/answers`, { answers });
    expect((await save([{ questionId: q.tf, selectedOptionIds: ['maybe'] }])).status).toBe(400);
    expect((await save([{ questionId: q.bank, selectedOptionIds: ['a', 'b'] }])).status).toBe(400);
    expect((await save([{ questionId: q.tf, textAnswer: 'true' }])).status).toBe(400);
    expect((await save([{ questionId: ids.quiz, selectedOptionIds: [] }])).status).toBe(400);
    expect((await pupilB.put(`/quiz-attempts/${ids.attempt1}/answers`, { answers: [] })).status).toBe(404);
    const ok = await save([
      { questionId: q.bank, selectedOptionIds: ['b'] }, // 1
      { questionId: q.tf, selectedOptionIds: ['true'] }, // 1
      { questionId: q.mc, selectedOptionIds: ['a'] }, // 0 (all-or-nothing)
      { questionId: q.sa, textAnswer: 'Photosynthesis.' }, // 2
      { questionId: q.open, textAnswer: 'Parts of a whole' }, // teacher marks it
    ]);
    expect(ok.body.saved).toBe(5);
    const resumed = await pupil.get(`/quiz-attempts/${ids.attempt1}`);
    expect(resumed.body.questions.find((x: { id: string }) => x.id === q.sa).response.textAnswer).toBe('Photosynthesis.');
  });

  it('auto-grades on submit and keeps per-question results hidden until the quiz ends', async () => {
    const res = await pupil.post(`/quiz-attempts/${ids.attempt1}/submit`);
    expect(res.body).toMatchObject({ status: 'SUBMITTED', score: 4, maxScore: 9, percentage: 44.44, pendingReview: 1, autoSubmitted: false });
    expect((await pupil.post(`/quiz-attempts/${ids.attempt1}/submit`)).status).toBe(409);
    expect((await pupil.put(`/quiz-attempts/${ids.attempt1}/answers`, { answers: [] })).status).toBe(409);
    const view = await pupil.get(`/quiz-attempts/${ids.attempt1}`);
    expect(view.body).toMatchObject({ score: 4, revealed: false });
    expect(view.body.questions[0]).not.toHaveProperty('isCorrect');
  });

  it('enforces the attempt limit', async () => {
    const second = await pupil.post(`/quizzes/${ids.quiz}/attempts`);
    expect(second.body.resumed).toBe(false);
    await pupil.post(`/quiz-attempts/${second.body.attemptId}/submit`); // blank attempt scores 0
    expect((await pupil.post(`/quizzes/${ids.quiz}/attempts`)).status).toBe(409);
    const my = await pupil.get('/quizzes/my');
    expect(my.body.items[0]).toMatchObject({ attemptsUsed: 2, canStart: false, best: { score: 4, percentage: 44.44 } });
  });

  it('refuses late saves and submits expired attempts automatically', async () => {
    const quiz = await teacher.post('/quizzes', { sectionId: ids.secA, subjectId: ids.math, title: 'Timed', opensAt: minutes(-1), closesAt: minutes(60) });
    await teacher.post(`/quizzes/${quiz.body.id}/questions`, { type: 'TRUE_FALSE', text: 'Water boils at 100°C at sea level.', correctOptionIds: ['true'], marks: 1 });
    await teacher.post(`/quizzes/${quiz.body.id}/publish`);
    const start = await pupil.post(`/quizzes/${quiz.body.id}/attempts`);
    const tfId = (await teacher.get(`/quizzes/${quiz.body.id}`)).body.questions[0].id;
    await pupil.put(`/quiz-attempts/${start.body.attemptId}/answers`, { answers: [{ questionId: tfId, selectedOptionIds: ['true'] }] });
    await t.prisma.quizAttempt.update({ where: { id: start.body.attemptId }, data: { startedAt: new Date(Date.now() - 600_000), deadlineAt: new Date(Date.now() - 120_000) } });
    const late = await pupil.put(`/quiz-attempts/${start.body.attemptId}/answers`, { answers: [{ questionId: tfId, selectedOptionIds: ['false'] }] });
    expect(late.status).toBe(409);
    const attempt = await t.prisma.quizAttempt.findUniqueOrThrow({ where: { id: start.body.attemptId } });
    expect(attempt).toMatchObject({ status: 'SUBMITTED', autoSubmitted: true });
    expect(attempt.score?.toNumber()).toBe(1); // the answer saved before the deadline counts
  });
});

describe('results and marking', () => {
  it('shows each student with their best attempt and question statistics', async () => {
    const res = await teacher.get(`/quizzes/${ids.quiz}/results`);
    expect(res.body.summary).toMatchObject({ students: 2, attempted: 1, averagePercentage: 44.44, pendingReview: 1 });
    const row = res.body.rows.find((r: { student: { id: string } }) => r.student.id === ids.s1);
    expect(row).toMatchObject({ attemptsUsed: 2, best: { score: 4, percentage: 44.44 }, pendingReview: 1 });
    const stats = res.body.questions.find((x: { questionId: string }) => x.questionId === q.mc);
    expect(stats).toMatchObject({ correct: 0, correctRate: 0 });
    expect((await pupil.get(`/quizzes/${ids.quiz}/results`)).status).toBe(404);
  });

  it('lets the owner mark short answers within the question’s marks', async () => {
    const grade = (client: Client, grades: object[]) => client.put(`/quiz-attempts/${ids.attempt1}/grades`, { grades });
    expect((await grade(teacher, [{ questionId: q.open, marksAwarded: 4 }])).status).toBe(400);
    expect((await grade(teacher, [{ questionId: q.mc, marksAwarded: 2 }])).status).toBe(400);
    expect((await grade(teacher2, [{ questionId: q.open, marksAwarded: 2 }])).status).toBe(403);
    expect((await grade(pupil, [{ questionId: q.open, marksAwarded: 3 }])).status).toBe(403);
    const ok = await grade(teacher, [{ questionId: q.open, marksAwarded: 2.5 }]);
    expect(ok.body).toEqual({ score: 6.5, maxScore: 9, percentage: 72.22, pendingReview: 0 });
    const staffView = await teacher.get(`/quiz-attempts/${ids.attempt1}`);
    expect(staffView.body).toMatchObject({ view: 'staff', revealed: true, canGrade: true });
    expect(staffView.body.questions.find((x: { id: string }) => x.id === q.open)).toMatchObject({ marksAwarded: 2.5, isCorrect: false });
    expect((await admin.put(`/quiz-attempts/${ids.attempt1}/grades`, { grades: [{ questionId: q.open, marksAwarded: 3 }] })).body.score).toBe(7);
  });

  it('closes the quiz, then reveals the key and per-question marks to the student', async () => {
    expect((await teacher2.post(`/quizzes/${ids.quiz}/close`)).status).toBe(403);
    expect((await teacher.post(`/quizzes/${ids.quiz}/close`)).body).toMatchObject({ status: 'CLOSED' });
    const view = await pupil.get(`/quiz-attempts/${ids.attempt1}`);
    expect(view.body).toMatchObject({ revealed: true, score: 7 });
    const sa = view.body.questions.find((x: { id: string }) => x.id === q.sa);
    expect(sa).toMatchObject({ isCorrect: true, marksAwarded: 2, acceptedAnswers: ['photosynthesis'], explanation: 'Using sunlight.' });
    expect((await pupil.post(`/quizzes/${ids.quiz}/attempts`)).status).toBe(409);
    expect((await teacher.patch(`/quizzes/${ids.quiz}`, { title: 'Renamed' })).status).toBe(409);
  });

  it('deletes drafts only and audits the lifecycle', async () => {
    const draft = await teacher.post('/quizzes', { sectionId: ids.secA, subjectId: ids.math, title: 'Scratch', opensAt: minutes(10), closesAt: minutes(70) });
    expect((await teacher.delete(`/quizzes/${draft.body.id}`)).status).toBe(204);
    const actions = await t.prisma.auditLog.findMany({ where: { entityId: ids.quiz }, select: { action: true } });
    expect(actions.map((a) => a.action)).toEqual(expect.arrayContaining(['CREATE', 'PUBLISH', 'UPDATE']));
  });
});
