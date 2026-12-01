import { Hono } from 'hono';
import { z } from 'zod';
import { isValidDate } from '../../../shared/dates';
import {
  rankOf,
  resultFor,
  type Exam,
  type ExamDetail,
  type ExamPaper,
  type ExamSheet,
  type MarkCell,
  type PaperMark,
  type ReportCard,
} from '../../../shared/marks';
import { audit } from '../../core/audit';
import { assertBranch, branchScope, requirePermission } from '../../core/auth';
import { AppError, intParam, notFound, parse } from '../../core/errors';
import type { AppEnv, Ctx } from '../../env';
import { assertSection, sectionLimit, sectionSql, subjectsTaught } from '../../core/teachers';

export const routes = new Hono<AppEnv>();

const id = z.number().int().positive();
const examInput = z.object({
  name: z.string().trim().min(2, 'Enter the exam name').max(60),
  start_date: z
    .string()
    .refine((v) => v === '' || isValidDate(v), 'Enter a real date')
    .nullish()
    .transform((v) => v || null),
});
const newExamInput = examInput.extend({ branch_id: id, session_id: id });
const papersInput = z.object({
  class_id: id,
  papers: z
    .array(
      z
        .object({
          id: id.optional(),
          subject: z.string().trim().min(1, 'Enter the subject').max(40),
          max_marks: z.number().int().min(1, 'Full marks must be 1 or more').max(1000),
          pass_marks: z.number().int().min(0).max(1000),
        })
        .refine((p) => p.pass_marks <= p.max_marks, {
          message: 'Pass marks cannot be more than full marks',
          path: ['pass_marks'],
        }),
    )
    .max(30),
});
const marksInput = z.object({
  section_id: id,
  paper_id: id,
  marks: z
    .array(
      z.object({
        enrolment_id: id,
        /** Null with absent false clears the entry. */
        marks: z.number().min(0).max(1000).multipleOf(0.5, 'Use whole or half marks').nullable(),
        absent: z.boolean().default(false),
      }),
    )
    .max(300),
});

const EXAM_COLUMNS = `x.id, x.branch_id, x.session_id, x.name, x.start_date,
  (SELECT COUNT(DISTINCT p.class_id) FROM exam_papers p WHERE p.exam_id = x.id) AS classes,
  (SELECT COUNT(*) FROM exam_marks m JOIN exam_papers p ON p.id = m.paper_id WHERE p.exam_id = x.id) AS marks`;

async function loadExam(c: Ctx, examId: number): Promise<Exam> {
  const exam = await c.env.DB.prepare(`SELECT ${EXAM_COLUMNS} FROM exams x WHERE x.id = ?`)
    .bind(examId)
    .first<Exam>();
  if (!exam) throw notFound('Exam');
  assertBranch(c.get('user'), exam.branch_id);
  return exam;
}

async function loadSection(c: Ctx, sectionId: number, branchId: number) {
  const row = await c.env.DB.prepare(
    `SELECT sec.id, sec.branch_id, sec.class_id, cl.name || ' ' || sec.name AS label
       FROM sections sec JOIN classes cl ON cl.id = sec.class_id WHERE sec.id = ?`,
  )
    .bind(sectionId)
    .first<{ id: number; branch_id: number; class_id: number; label: string }>();
  if (!row || row.branch_id !== branchId) throw notFound('Class');
  return row;
}

const sameName = (e: unknown) => e instanceof Error && /UNIQUE/i.test(e.message);

// ── Exams ───────────────────────────────────────────────────────────────────

routes.get('/exams', requirePermission('marks.view'), async (c) => {
  const user = c.get('user');
  const scope = branchScope(user);
  const branchId =
    Number(c.req.query('branch_id')) || (scope && scope.length === 1 ? scope[0]! : 0);
  if (!branchId)
    throw new AppError(400, 'Choose a school first.', { branch_id: 'Choose a school' });
  assertBranch(user, branchId);
  const { results } = await c.env.DB.prepare(
    `SELECT ${EXAM_COLUMNS} FROM exams x WHERE x.branch_id = ? AND x.session_id = ?
      ORDER BY x.start_date IS NULL, x.start_date, x.id LIMIT 100`,
  )
    .bind(branchId, Number(c.req.query('session_id')) || 0)
    .all<Exam>();
  return c.json({ exams: results });
});

routes.post('/exams', requirePermission('marks.setup'), async (c) => {
  const db = c.env.DB;
  const input = parse(newExamInput, await c.req.json());
  assertBranch(c.get('user'), input.branch_id);
  const session = await db
    .prepare('SELECT id FROM academic_sessions WHERE id = ?')
    .bind(input.session_id)
    .first();
  if (!session) throw notFound('Session');
  try {
    const [made] = await db.batch([
      db
        .prepare(
          'INSERT INTO exams (branch_id, session_id, name, start_date, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind(
          input.branch_id,
          input.session_id,
          input.name,
          input.start_date,
          new Date().toISOString(),
        ),
      audit(c, {
        action: 'create',
        entity: 'exam',
        branch_id: input.branch_id,
        summary: `Added exam ${input.name}`,
      }),
    ]);
    return c.json({ id: made!.meta.last_row_id });
  } catch (e) {
    if (sameName(e))
      throw new AppError(
        409,
        `This school already has an exam called ${input.name} this session.`,
        {
          name: 'Already used',
        },
      );
    throw e;
  }
});

routes.put('/exams/:id', requirePermission('marks.setup'), async (c) => {
  const db = c.env.DB;
  const exam = await loadExam(c, intParam(c.req.param('id'), 'Exam'));
  const input = parse(examInput, await c.req.json());
  try {
    await db.batch([
      db
        .prepare('UPDATE exams SET name = ?, start_date = ? WHERE id = ?')
        .bind(input.name, input.start_date, exam.id),
      audit(c, {
        action: 'update',
        entity: 'exam',
        entity_id: exam.id,
        branch_id: exam.branch_id,
        summary: `Changed exam ${exam.name}${input.name === exam.name ? '' : ` to ${input.name}`}`,
      }),
    ]);
  } catch (e) {
    if (sameName(e))
      throw new AppError(
        409,
        `This school already has an exam called ${input.name} this session.`,
        {
          name: 'Already used',
        },
      );
    throw e;
  }
  return c.json({ ok: true });
});

/** An exam can be removed only while it has no marks. */
routes.delete('/exams/:id', requirePermission('marks.setup'), async (c) => {
  const db = c.env.DB;
  const exam = await loadExam(c, intParam(c.req.param('id'), 'Exam'));
  if (exam.marks > 0)
    throw new AppError(
      409,
      `${exam.name} has marks entered, so it cannot be removed. Clear the marks first.`,
    );
  // The guards repeat the check, in case marks arrive between the read and the delete.
  const noMarks = `NOT EXISTS (SELECT 1 FROM exam_marks m JOIN exam_papers p ON p.id = m.paper_id WHERE p.exam_id = ?1)`;
  await db.batch([
    db.prepare(`DELETE FROM exam_papers WHERE exam_id = ?1 AND ${noMarks}`).bind(exam.id),
    db
      .prepare(
        `DELETE FROM exams WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM exam_papers WHERE exam_id = ?1)`,
      )
      .bind(exam.id),
    audit(c, {
      action: 'delete',
      entity: 'exam',
      entity_id: exam.id,
      branch_id: exam.branch_id,
      summary: `Removed exam ${exam.name}`,
    }),
  ]);
  return c.json({ ok: true });
});

/** One exam with every class of the school: papers set, and how far marks entry has got. */
routes.get('/exams/:id', requirePermission('marks.view'), async (c) => {
  const exam = await loadExam(c, intParam(c.req.param('id'), 'Exam'));
  const limit = await sectionLimit(c, 'marks.view', exam.session_id, 'teach');
  const { results } = await c.env.DB.prepare(
    `SELECT sec.id AS section_id, sec.class_id, cl.name || ' ' || sec.name AS label,
            (SELECT COUNT(*) FROM enrolments e WHERE e.session_id = ?2 AND e.section_id = sec.id AND e.status = 'studying') AS students,
            (SELECT COUNT(*) FROM exam_papers p WHERE p.exam_id = ?1 AND p.class_id = sec.class_id) AS papers,
            (SELECT COUNT(*) FROM exam_marks m JOIN exam_papers p ON p.id = m.paper_id
               JOIN enrolments e ON e.id = m.enrolment_id
              WHERE p.exam_id = ?1 AND p.class_id = sec.class_id AND e.section_id = sec.id
                AND e.session_id = ?2 AND e.status = 'studying') AS entered
       FROM sections sec JOIN classes cl ON cl.id = sec.class_id
      WHERE sec.branch_id = ?3 AND sec.active = 1 ${sectionSql(limit, 'sec.id')}
      ORDER BY cl.sort_order, sec.name`,
  )
    .bind(exam.id, exam.session_id, exam.branch_id)
    .all<ExamDetail['sections'][number]>();
  return c.json<ExamDetail>({
    exam,
    sections: results.filter((s) => s.students > 0 || s.entered > 0),
  });
});

// ── Papers ──────────────────────────────────────────────────────────────────

/** Sets a class's papers in an exam. A paper that has marks can be changed but not removed. */
routes.put('/exams/:id/papers', requirePermission('marks.setup'), async (c) => {
  const db = c.env.DB;
  const exam = await loadExam(c, intParam(c.req.param('id'), 'Exam'));
  const input = parse(papersInput, await c.req.json());
  const cls = await db
    .prepare('SELECT id, name FROM classes WHERE id = ?')
    .bind(input.class_id)
    .first<{ id: number; name: string }>();
  if (!cls) throw notFound('Class');
  const names = input.papers.map((p) => p.subject.toLowerCase());
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice !== undefined)
    throw new AppError(400, `${input.papers[names.indexOf(twice)]!.subject} is listed twice.`);
  const { results: existing } = await db
    .prepare(
      `SELECT p.id, p.subject, (SELECT COUNT(*) FROM exam_marks m WHERE m.paper_id = p.id) AS marks,
              (SELECT MAX(m.marks) FROM exam_marks m WHERE m.paper_id = p.id) AS highest
         FROM exam_papers p WHERE p.exam_id = ? AND p.class_id = ?`,
    )
    .bind(exam.id, input.class_id)
    .all<{ id: number; subject: string; marks: number; highest: number | null }>();
  const byId = new Map(existing.map((p) => [p.id, p]));
  for (const p of input.papers) {
    if (p.id === undefined) continue;
    const old = byId.get(p.id);
    if (!old) throw notFound('Paper');
    if (old.highest !== null && old.highest > p.max_marks)
      throw new AppError(
        409,
        `${old.subject} already has a student with ${old.highest} marks, so full marks cannot be ${p.max_marks}.`,
      );
  }
  const kept = new Set(input.papers.map((p) => p.id).filter((v) => v !== undefined));
  const gone = existing.filter((p) => !kept.has(p.id));
  const blocked = gone.find((p) => p.marks > 0);
  if (blocked)
    throw new AppError(
      409,
      `${blocked.subject} has marks entered, so it cannot be removed. Clear its marks first.`,
    );
  const statements: D1PreparedStatement[] = [
    ...gone.map((p) =>
      db
        .prepare(
          'DELETE FROM exam_papers WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM exam_marks WHERE paper_id = ?1)',
        )
        .bind(p.id),
    ),
    ...input.papers.map((p, i) =>
      p.id === undefined
        ? db
            .prepare(
              'INSERT INTO exam_papers (exam_id, class_id, subject, max_marks, pass_marks, sort_order) VALUES (?, ?, ?, ?, ?, ?)',
            )
            .bind(exam.id, input.class_id, p.subject, p.max_marks, p.pass_marks, i)
        : db
            .prepare(
              'UPDATE exam_papers SET subject = ?, max_marks = ?, pass_marks = ?, sort_order = ? WHERE id = ? AND exam_id = ? AND class_id = ?',
            )
            .bind(p.subject, p.max_marks, p.pass_marks, i, p.id, exam.id, input.class_id),
    ),
    audit(c, {
      action: 'update',
      entity: 'exam_papers',
      entity_id: exam.id,
      branch_id: exam.branch_id,
      summary: `Set the papers of ${cls.name} in ${exam.name}: ${input.papers.map((p) => `${p.subject} (${p.max_marks})`).join(', ') || 'none'}`,
    }),
  ];
  try {
    await db.batch(statements);
  } catch (e) {
    if (sameName(e))
      throw new AppError(
        409,
        'Two papers would have the same subject. Rename one at a time and save again.',
      );
    throw e;
  }
  return c.json({ ok: true });
});

// ── Marks ───────────────────────────────────────────────────────────────────

interface MarkRow {
  paper_id: number;
  enrolment_id: number;
  marks: number | null;
  absent: number;
}

/** One class-section in an exam: papers, students, their marks and the result so far. */
routes.get('/exams/:id/sheet', requirePermission('marks.view'), async (c) => {
  const db = c.env.DB;
  const exam = await loadExam(c, intParam(c.req.param('id'), 'Exam'));
  const section = await loadSection(c, Number(c.req.query('section_id')) || 0, exam.branch_id);
  assertSection(await sectionLimit(c, 'marks.view', exam.session_id, 'teach'), section.id);
  // Which papers this person may enter: all of them, or a teacher's own subjects.
  const enterLimit = await sectionLimit(c, 'marks.enter', exam.session_id, 'teach');
  const taught = enterLimit === null ? 'all' : await subjectsTaught(c, exam.session_id, section.id);
  const [papers, students, marks, subjects, previous] = await db.batch([
    db
      .prepare(
        `SELECT id, class_id, subject, max_marks, pass_marks FROM exam_papers
          WHERE exam_id = ? AND class_id = ? ORDER BY sort_order, id`,
      )
      .bind(exam.id, section.class_id),
    // Students of the class now, and anyone who has left but has marks in this exam.
    db
      .prepare(
        `SELECT e.id AS enrolment_id, e.roll_no, s.name, s.father_name
           FROM enrolments e JOIN students s ON s.id = e.student_id
          WHERE e.session_id = ?1 AND e.section_id = ?2
            AND (e.status = 'studying' OR EXISTS (
                  SELECT 1 FROM exam_marks m JOIN exam_papers p ON p.id = m.paper_id
                   WHERE m.enrolment_id = e.id AND p.exam_id = ?3 AND p.class_id = ?4))
          ORDER BY e.roll_no IS NULL, e.roll_no, s.name LIMIT 300`,
      )
      .bind(exam.session_id, section.id, exam.id, section.class_id),
    db
      .prepare(
        `SELECT m.paper_id, m.enrolment_id, m.marks, m.absent
           FROM exam_marks m JOIN exam_papers p ON p.id = m.paper_id
           JOIN enrolments e ON e.id = m.enrolment_id
          WHERE p.exam_id = ?1 AND p.class_id = ?2 AND e.section_id = ?3 AND e.session_id = ?4`,
      )
      .bind(exam.id, section.class_id, section.id, exam.session_id),
    db
      .prepare(
        `SELECT name FROM subjects WHERE active = 1
         UNION SELECT DISTINCT p.subject FROM exam_papers p JOIN exams x ON x.id = p.exam_id
                WHERE x.branch_id = ? ORDER BY 1 LIMIT 200`,
      )
      .bind(exam.branch_id),
    db
      .prepare(
        `SELECT p.subject, p.max_marks, p.pass_marks FROM exam_papers p
          WHERE p.class_id = ?1 AND p.exam_id = (
                SELECT x.id FROM exams x WHERE x.branch_id = ?2 AND x.id <> ?3
                   AND EXISTS (SELECT 1 FROM exam_papers q WHERE q.exam_id = x.id AND q.class_id = ?1)
                 ORDER BY x.id DESC LIMIT 1)
          ORDER BY p.sort_order, p.id`,
      )
      .bind(section.class_id, exam.branch_id, exam.id),
  ]);
  const paperList = papers!.results as ExamPaper[];
  const cells = new Map<number, Record<number, MarkCell>>();
  for (const m of marks!.results as MarkRow[]) {
    const mine = cells.get(m.enrolment_id) ?? {};
    mine[m.paper_id] = { marks: m.marks, absent: !!m.absent };
    cells.set(m.enrolment_id, mine);
  }
  const rows = (
    students!.results as {
      enrolment_id: number;
      roll_no: number | null;
      name: string;
      father_name: string;
    }[]
  ).map((s) => {
    const mine = cells.get(s.enrolment_id) ?? {};
    return {
      ...s,
      marks: mine,
      ...resultFor(
        paperList.map((p) => ({
          max_marks: p.max_marks,
          pass_marks: p.pass_marks,
          marks: mine[p.id]?.marks ?? null,
          absent: mine[p.id]?.absent ?? false,
        })),
      ),
    };
  });
  const ranks = rankOf(
    rows.map((r) => ({ key: r.enrolment_id, total: r.total, result: r.result })),
  );
  return c.json<ExamSheet>({
    exam,
    section_id: section.id,
    class_id: section.class_id,
    label: section.label,
    papers: paperList,
    my_papers:
      taught === 'all'
        ? null
        : paperList.filter((p) => taught.includes(p.subject.toLowerCase())).map((p) => p.id),
    suggestions: (subjects!.results as { name: string }[]).map((s) => s.name),
    previous: paperList.length ? [] : (previous!.results as ExamSheet['previous']),
    students: rows.map((r) => ({ ...r, rank: ranks.get(r.enrolment_id) ?? null })),
  });
});

/** Saves one paper's marks for a class-section. Only the students sent are changed. */
routes.put('/exams/:id/marks', requirePermission('marks.enter'), async (c) => {
  const db = c.env.DB;
  const exam = await loadExam(c, intParam(c.req.param('id'), 'Exam'));
  const input = parse(marksInput, await c.req.json());
  const section = await loadSection(c, input.section_id, exam.branch_id);
  const paper = await db
    .prepare(
      'SELECT id, subject, max_marks FROM exam_papers WHERE id = ? AND exam_id = ? AND class_id = ?',
    )
    .bind(input.paper_id, exam.id, section.class_id)
    .first<{ id: number; subject: string; max_marks: number }>();
  if (!paper) throw notFound('Paper');
  if ((await sectionLimit(c, 'marks.enter', exam.session_id, 'teach')) !== null) {
    const taught = await subjectsTaught(c, exam.session_id, section.id);
    if (taught !== 'all' && !taught.includes(paper.subject.toLowerCase()))
      throw new AppError(
        403,
        `You can enter marks only for the subjects you teach in ${section.label}. Ask the admin to add ${paper.subject} for you.`,
      );
  }
  const over = input.marks.find((m) => !m.absent && m.marks !== null && m.marks > paper.max_marks);
  if (over)
    throw new AppError(
      400,
      `${over.marks} is more than the full marks of ${paper.subject} (${paper.max_marks}).`,
      { [`marks.${over.enrolment_id}`]: `At most ${paper.max_marks}` },
    );
  const set = input.marks
    .filter((m) => m.absent || m.marks !== null)
    .map((m) => ({ e: m.enrolment_id, m: m.absent ? null : m.marks, a: m.absent ? 1 : 0 }));
  const cleared = input.marks
    .filter((m) => !m.absent && m.marks === null)
    .map((m) => m.enrolment_id);
  // Only students of this class-section in the exam's session are touched.
  const inSection = `SELECT e.id FROM enrolments e WHERE e.session_id = ?2 AND e.section_id = ?3`;
  await db.batch([
    db
      .prepare(
        `INSERT INTO exam_marks (paper_id, enrolment_id, marks, absent, updated_at)
         SELECT ?1, j.value->>'e', j.value->>'m', j.value->>'a', ?5
           FROM json_each(?4) j WHERE j.value->>'e' IN (${inSection})
         ON CONFLICT (paper_id, enrolment_id) DO UPDATE
           SET marks = excluded.marks, absent = excluded.absent, updated_at = excluded.updated_at`,
      )
      .bind(paper.id, exam.session_id, section.id, JSON.stringify(set), new Date().toISOString()),
    db
      .prepare(
        `DELETE FROM exam_marks WHERE paper_id = ?1
            AND enrolment_id IN (SELECT value FROM json_each(?4)) AND enrolment_id IN (${inSection})`,
      )
      .bind(paper.id, exam.session_id, section.id, JSON.stringify(cleared)),
    audit(c, {
      action: 'update',
      entity: 'exam_marks',
      entity_id: paper.id,
      branch_id: exam.branch_id,
      summary: `Entered ${paper.subject} marks of ${section.label} in ${exam.name}: ${set.length} students${cleared.length ? `, ${cleared.length} cleared` : ''}`,
    }),
  ]);
  return c.json({ ok: true });
});

// ── Report card ─────────────────────────────────────────────────────────────

/** Every exam of the session for one student, with the rank in their class-section. */
routes.get('/card/:enrolmentId', requirePermission('marks.view'), async (c) => {
  const db = c.env.DB;
  const student = await db
    .prepare(
      `SELECT e.id AS enrolment_id, s.name, s.father_name, s.mother_name, s.admission_no, s.dob,
              e.roll_no, cl.name || ' ' || sec.name AS label, e.branch_id, ses.name AS session,
              e.session_id, e.class_id, e.section_id
         FROM enrolments e JOIN students s ON s.id = e.student_id
         JOIN classes cl ON cl.id = e.class_id JOIN sections sec ON sec.id = e.section_id
         JOIN academic_sessions ses ON ses.id = e.session_id
        WHERE e.id = ?`,
    )
    .bind(intParam(c.req.param('enrolmentId'), 'Student'))
    .first<ReportCard['student'] & { session_id: number; class_id: number; section_id: number }>();
  if (!student) throw notFound('Student');
  assertBranch(c.get('user'), student.branch_id);
  assertSection(
    await sectionLimit(c, 'marks.view', student.session_id, 'teach'),
    student.section_id,
  );
  const { session_id, class_id, section_id, ...shown } = student;
  const [papers, marks] = await db.batch([
    db
      .prepare(
        `SELECT p.id, p.exam_id, p.subject, p.max_marks, p.pass_marks, x.name, x.start_date
           FROM exam_papers p JOIN exams x ON x.id = p.exam_id
          WHERE x.branch_id = ? AND x.session_id = ? AND p.class_id = ?
          ORDER BY x.start_date IS NULL, x.start_date, x.id, p.sort_order, p.id`,
      )
      .bind(student.branch_id, session_id, class_id),
    // The whole class-section's marks, to place the student in it.
    db
      .prepare(
        `SELECT m.paper_id, m.enrolment_id, m.marks, m.absent
           FROM exam_marks m JOIN exam_papers p ON p.id = m.paper_id
           JOIN exams x ON x.id = p.exam_id JOIN enrolments e ON e.id = m.enrolment_id
          WHERE x.branch_id = ?1 AND x.session_id = ?2 AND p.class_id = ?3 AND e.section_id = ?4
            AND e.session_id = ?2`,
      )
      .bind(student.branch_id, session_id, class_id, section_id),
  ]);
  type PaperRow = ExamPaper & { exam_id: number; name: string; start_date: string | null };
  const byExam = new Map<number, PaperRow[]>();
  for (const p of papers!.results as PaperRow[])
    byExam.set(p.exam_id, [...(byExam.get(p.exam_id) ?? []), p]);
  const cell = new Map<string, MarkRow>();
  const classmates = new Set<number>([student.enrolment_id]);
  for (const m of marks!.results as MarkRow[]) {
    cell.set(`${m.paper_id}|${m.enrolment_id}`, m);
    classmates.add(m.enrolment_id);
  }
  const marksOf = (list: PaperRow[], enrolmentId: number): (PaperMark & { subject: string })[] =>
    list.map((p) => {
      const m = cell.get(`${p.id}|${enrolmentId}`);
      return {
        subject: p.subject,
        max_marks: p.max_marks,
        pass_marks: p.pass_marks,
        marks: m?.marks ?? null,
        absent: !!m?.absent,
      };
    });
  const exams: ReportCard['exams'] = [];
  for (const [examId, list] of byExam) {
    const mine = marksOf(list, student.enrolment_id);
    // An exam the student has no entry in at all is left off the card.
    if (!mine.some((p) => p.absent || p.marks !== null)) continue;
    const ranks = rankOf(
      [...classmates].map((e) => {
        const r = resultFor(marksOf(list, e));
        return { key: e, total: r.total, result: r.result };
      }),
    );
    exams.push({
      id: examId,
      name: list[0]!.name,
      start_date: list[0]!.start_date,
      papers: mine,
      rank: ranks.get(student.enrolment_id) ?? null,
      ...resultFor(mine),
    });
  }
  return c.json<ReportCard>({ student: shown, exams });
});
