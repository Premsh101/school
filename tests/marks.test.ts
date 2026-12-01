import { beforeAll, describe, expect, it } from 'vitest';
import { gradeFor, rankOf, resultFor } from '../src/shared/marks';
import { addLogin, Client, sectionId, setupSchool, signIn } from './helpers';

describe('result rules (pure)', () => {
  const paper = (marks: number | null, absent = false, max = 100, pass = 33) => ({
    max_marks: max,
    pass_marks: pass,
    marks,
    absent,
  });
  it('grades by percent', () => {
    expect([95, 91, 90.9, 81, 71, 61, 51, 41, 33, 32.9, 0].map(gradeFor)).toEqual([
      'A1',
      'A1',
      'A2',
      'A2',
      'B1',
      'B2',
      'C1',
      'C2',
      'D',
      'E',
      'E',
    ]);
  });
  it('adds up the papers and passes only when every paper is passed', () => {
    expect(resultFor([paper(80), paper(70.5), paper(40, false, 50, 17)])).toEqual({
      total: 190.5,
      max: 250,
      percent: 76.2,
      grade: 'B1',
      result: 'pass',
      failed: 0,
    });
    expect(resultFor([paper(90), paper(20)])).toMatchObject({ result: 'fail', failed: 1 });
    // Exactly the pass marks is a pass.
    expect(resultFor([paper(33)]).result).toBe('pass');
  });
  it('counts absent as zero and failed, and waits for missing marks', () => {
    expect(resultFor([paper(90), paper(null, true)])).toMatchObject({
      total: 90,
      percent: 45,
      result: 'fail',
      failed: 1,
    });
    expect(resultFor([paper(90), paper(null)])).toMatchObject({ result: 'pending', total: 90 });
    expect(resultFor([])).toMatchObject({ result: 'pending', percent: null, grade: '' });
  });
  it('ranks those who passed, sharing a rank on equal totals', () => {
    const ranks = rankOf([
      { key: 'a', total: 80, result: 'pass' },
      { key: 'b', total: 95, result: 'pass' },
      { key: 'c', total: 80, result: 'pass' },
      { key: 'd', total: 99, result: 'fail' },
      { key: 'e', total: 60, result: 'pass' },
      { key: 'f', total: 70, result: 'pending' },
    ]);
    expect([...ranks].sort()).toEqual([
      ['a', 2],
      ['b', 1],
      ['c', 2],
      ['e', 4],
    ]);
  });
});

let owner: Client;
let manager: Client;
let counter: Client;
let sec: number;
let exam: number;
const ids: Record<string, number> = {};
const papers: Record<string, number> = {};

async function add(name: string, classId: number, roll: number) {
  const res = await owner.post('/students', {
    name,
    phone: '9876500000',
    session_id: 1,
    enrolment: {
      branch_id: 1,
      class_id: classId,
      section_id: await sectionId(1, classId),
      roll_no: roll,
    },
  });
  expect(res.status, JSON.stringify(res.data)).toBe(200);
  ids[name] = (await owner.get(`/students/${res.data.id}`)).data.enrolments[0].id;
}
const sheet = async (section = sec, e = exam) =>
  (await manager.get(`/marks/exams/${e}/sheet?section_id=${section}`)).data;
const enter = (
  client: Client,
  subject: string,
  marks: { enrolment_id: number; marks: number | null; absent?: boolean }[],
) =>
  client.put(`/marks/exams/${exam}/marks`, { section_id: sec, paper_id: papers[subject], marks });

beforeAll(async () => {
  owner = await setupSchool();
  await addLogin(owner, {
    username: 'manager',
    name: 'Manager',
    role: 'management',
    password: 'manager-pass-1',
  });
  await addLogin(owner, {
    username: 'counter',
    name: 'Counter',
    role: 'accountant',
    password: 'counter-pass-1',
    branch_ids: [1],
  });
  manager = await signIn('manager', 'manager-pass-1', null);
  counter = await signIn('counter', 'counter-pass-1', 1);
  sec = await sectionId(1, 4);
  await add('Asha', 4, 1);
  await add('Bala', 4, 2);
  await add('Chand', 4, 3);
  await add('Dev', 5, 1);
});

describe('exams', () => {
  it('are added per school and session, with a name used once', async () => {
    const res = await manager.post('/marks/exams', {
      branch_id: 1,
      session_id: 1,
      name: 'Half yearly',
      start_date: '2026-10-12',
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    exam = res.data.id;
    const again = await manager.post('/marks/exams', {
      branch_id: 1,
      session_id: 1,
      name: 'half yearly',
    });
    expect(again.status).toBe(409);
    expect((await manager.put(`/marks/exams/${exam}`, { name: 'Half-yearly exam' })).status).toBe(
      200,
    );
    const list = (await manager.get('/marks/exams?branch_id=1&session_id=1')).data.exams;
    expect(list).toMatchObject([
      { name: 'Half-yearly exam', start_date: null, classes: 0, marks: 0 },
    ]);
  });

  it('are for admin and management, in their own schools', async () => {
    expect((await counter.get('/marks/exams?branch_id=1&session_id=1')).status).toBe(403);
    expect((await owner.post('/branches', { name: 'Kannauj', code: 'KNJ' })).status).toBe(200);
    const inKnj = await signIn('manager', 'manager-pass-1', 2);
    expect((await inKnj.get(`/marks/exams/${exam}`)).status).toBe(403);
    expect((await inKnj.get(`/marks/exams/${exam}/sheet?section_id=${sec}`)).status).toBe(403);
    expect(
      (await inKnj.post('/marks/exams', { branch_id: 1, session_id: 1, name: 'Sneaky' })).status,
    ).toBe(403);
    // A class of another school is not part of this exam.
    const knj = await sectionId(2, 4);
    expect((await manager.get(`/marks/exams/${exam}/sheet?section_id=${knj}`)).status).toBe(404);
  });
});

describe('papers', () => {
  it('are set for a class, with full and pass marks', async () => {
    const res = await manager.put(`/marks/exams/${exam}/papers`, {
      class_id: 4,
      papers: [
        { subject: 'Hindi', max_marks: 100, pass_marks: 33 },
        { subject: 'Maths', max_marks: 100, pass_marks: 33 },
        { subject: 'Drawing', max_marks: 50, pass_marks: 17 },
      ],
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    const s = await sheet();
    expect(s.label).toBe('Class 1 A');
    expect(s.papers.map((p: any) => [p.subject, p.max_marks, p.pass_marks])).toEqual([
      ['Hindi', 100, 33],
      ['Maths', 100, 33],
      ['Drawing', 50, 17],
    ]);
    for (const p of s.papers) papers[p.subject] = p.id;
    expect(s.students.map((x: any) => [x.roll_no, x.name, x.result])).toEqual([
      [1, 'Asha', 'pending'],
      [2, 'Bala', 'pending'],
      [3, 'Chand', 'pending'],
    ]);
  });

  it('refuse a subject twice and pass marks above full marks', async () => {
    const put = (list: unknown[]) =>
      manager.put(`/marks/exams/${exam}/papers`, { class_id: 4, papers: list });
    expect(
      (
        await put([
          { subject: 'Hindi', max_marks: 100, pass_marks: 33 },
          { subject: 'hindi', max_marks: 50, pass_marks: 17 },
        ])
      ).status,
    ).toBe(400);
    expect((await put([{ subject: 'Hindi', max_marks: 50, pass_marks: 60 }])).status).toBe(400);
    expect((await sheet()).papers).toHaveLength(3);
  });
});

describe('marks entry', () => {
  it('saves one paper for a class, with half marks and absent', async () => {
    const res = await enter(manager, 'Hindi', [
      { enrolment_id: ids.Asha!, marks: 80 },
      { enrolment_id: ids.Bala!, marks: 45.5 },
      { enrolment_id: ids.Chand!, marks: null, absent: true },
      // A student of another class is ignored.
      { enrolment_id: ids.Dev!, marks: 99 },
    ]);
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    const s = await sheet();
    const hindi = (name: string) =>
      s.students.find((x: any) => x.name === name).marks[papers.Hindi!];
    expect(hindi('Asha')).toEqual({ marks: 80, absent: false });
    expect(hindi('Bala')).toEqual({ marks: 45.5, absent: false });
    expect(hindi('Chand')).toEqual({ marks: null, absent: true });
    expect((await manager.get(`/marks/exams/${exam}`)).data.sections[0]).toMatchObject({
      label: 'Class 1 A',
      students: 3,
      papers: 3,
      entered: 3,
    });
  });

  it('refuses marks above full marks, odd fractions, and the accountant', async () => {
    const over = await enter(manager, 'Drawing', [{ enrolment_id: ids.Asha!, marks: 51 }]);
    expect(over.status).toBe(400);
    expect(over.data.error).toMatch(/more than the full marks of Drawing \(50\)/);
    expect(
      (await enter(manager, 'Drawing', [{ enrolment_id: ids.Asha!, marks: 20.3 }])).status,
    ).toBe(400);
    expect((await enter(counter, 'Drawing', [{ enrolment_id: ids.Asha!, marks: 20 }])).status).toBe(
      403,
    );
    // A paper of another class is not found for this class.
    const other = await manager.put(`/marks/exams/${exam}/marks`, {
      section_id: await sectionId(1, 5),
      paper_id: papers.Hindi,
      marks: [],
    });
    expect(other.status).toBe(404);
  });

  it('works out total, percent, grade, result and rank', async () => {
    await enter(manager, 'Maths', [
      { enrolment_id: ids.Asha!, marks: 90 },
      { enrolment_id: ids.Bala!, marks: 30 },
      { enrolment_id: ids.Chand!, marks: 70 },
    ]);
    await enter(manager, 'Drawing', [
      { enrolment_id: ids.Asha!, marks: 40 },
      { enrolment_id: ids.Bala!, marks: 45 },
    ]);
    const s = await sheet();
    expect(
      s.students.map((x: any) => [x.name, x.total, x.percent, x.grade, x.result, x.rank]),
    ).toEqual([
      ['Asha', 210, 84, 'A2', 'pass', 1],
      ['Bala', 120.5, 48.2, 'C2', 'fail', null],
      ['Chand', 70, 28, 'E', 'pending', null],
    ]);
  });

  it('clears a mark, and changes one without touching the others', async () => {
    expect(
      (await enter(manager, 'Drawing', [{ enrolment_id: ids.Bala!, marks: null }])).status,
    ).toBe(200);
    expect((await enter(manager, 'Maths', [{ enrolment_id: ids.Bala!, marks: 35 }])).status).toBe(
      200,
    );
    const s = await sheet();
    const bala = s.students.find((x: any) => x.name === 'Bala');
    expect(bala.marks[papers.Drawing!]).toBeUndefined();
    expect(bala.marks[papers.Maths!]).toEqual({ marks: 35, absent: false });
    expect(s.students.find((x: any) => x.name === 'Asha').marks[papers.Maths!].marks).toBe(90);
    await enter(manager, 'Drawing', [
      { enrolment_id: ids.Bala!, marks: 45 },
      { enrolment_id: ids.Chand!, marks: 20 },
    ]);
  });
});

describe('papers with marks', () => {
  const put = (list: unknown[]) =>
    manager.put(`/marks/exams/${exam}/papers`, { class_id: 4, papers: list });
  const all = () => [
    { id: papers.Hindi, subject: 'Hindi', max_marks: 100, pass_marks: 33 },
    { id: papers.Maths, subject: 'Maths', max_marks: 100, pass_marks: 33 },
    { id: papers.Drawing, subject: 'Drawing', max_marks: 50, pass_marks: 17 },
  ];
  it('cannot be removed or made smaller than a mark already given', async () => {
    const removed = await put(all().slice(0, 2));
    expect(removed.status).toBe(409);
    expect(removed.data.error).toMatch(/Drawing has marks entered/);
    const smaller = all();
    smaller[1]!.max_marks = 80;
    const res = await put(smaller);
    expect(res.status).toBe(409);
    expect(res.data.error).toMatch(/already has a student with 90 marks/);
  });
  it('can be renamed, reordered and added to', async () => {
    const list = all();
    list[2]!.subject = 'Art';
    const res = await put([
      list[2],
      list[0],
      list[1],
      { subject: 'English', max_marks: 100, pass_marks: 33 },
    ]);
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    const s = await sheet();
    expect(s.papers.map((p: any) => p.subject)).toEqual(['Art', 'Hindi', 'Maths', 'English']);
    expect(s.students.find((x: any) => x.name === 'Asha')).toMatchObject({
      total: 210,
      max: 350,
      result: 'pending',
    });
    // Without marks the new paper can be taken away again.
    expect((await put([list[2], list[0], list[1]])).status).toBe(200);
  });
  it('are offered to the next exam of the same class', async () => {
    const res = await manager.post('/marks/exams', { branch_id: 1, session_id: 1, name: 'Annual' });
    const next = await sheet(sec, res.data.id);
    expect(next.papers).toEqual([]);
    expect(next.previous.map((p: any) => [p.subject, p.max_marks])).toEqual([
      ['Art', 50],
      ['Hindi', 100],
      ['Maths', 100],
    ]);
    expect(next.suggestions).toEqual(expect.arrayContaining(['Art', 'Hindi', 'Maths']));
    // An exam with no marks can be removed; one with marks cannot.
    expect((await manager.delete(`/marks/exams/${res.data.id}`)).status).toBe(200);
    expect((await manager.delete(`/marks/exams/${exam}`)).status).toBe(409);
    expect((await manager.get('/marks/exams?branch_id=1&session_id=1')).data.exams).toHaveLength(1);
  });
});

describe('report card', () => {
  it('shows every exam of the session with the rank in the class', async () => {
    const card = (await manager.get(`/marks/card/${ids.Asha}`)).data;
    expect(card.student).toMatchObject({ name: 'Asha', label: 'Class 1 A', roll_no: 1 });
    expect(card.exams).toHaveLength(1);
    expect(card.exams[0]).toMatchObject({
      name: 'Half-yearly exam',
      total: 210,
      max: 250,
      percent: 84,
      grade: 'A2',
      result: 'pass',
      rank: 1,
    });
    expect(card.exams[0].papers.map((p: any) => [p.subject, p.marks])).toEqual([
      ['Art', 40],
      ['Hindi', 80],
      ['Maths', 90],
    ]);
    const chand = (await manager.get(`/marks/card/${ids.Chand}`)).data.exams[0];
    expect(chand).toMatchObject({ result: 'fail', rank: null, failed: 1 });
    expect(chand.papers[1]).toMatchObject({ subject: 'Hindi', absent: true, marks: null });
    // No exam with an entry: an empty card. Not for the accountant.
    expect((await manager.get(`/marks/card/${ids.Dev}`)).data.exams).toEqual([]);
    expect((await counter.get(`/marks/card/${ids.Asha}`)).status).toBe(403);
  });

  it('keeps a student who left in the exam they sat', async () => {
    expect(
      (
        await owner.put(`/enrolments/${ids.Chand}`, {
          branch_id: 1,
          class_id: 4,
          section_id: sec,
          roll_no: 3,
          admission_type: 'new',
          status: 'left',
          left_date: '2026-11-01',
        })
      ).status,
    ).toBe(200);
    expect((await sheet()).students.map((x: any) => x.name)).toContain('Chand');
  });

  it('is part of the backup', async () => {
    const manifest = (await owner.get('/backup')).data;
    const rows = Object.fromEntries(manifest.tables.map((t: any) => [t.name, t.rows]));
    expect(rows).toMatchObject({ exams: 1, exam_papers: 3 });
    expect(rows.exam_marks).toBeGreaterThan(6);
    const page = (await owner.get('/backup/exam_marks?after=0')).data;
    expect(page.rows).toHaveLength(rows.exam_marks);
  });
});
