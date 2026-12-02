import { Hono } from 'hono';
import { todayIST } from '../../shared/dates';
import {
  enrolmentCreateInput,
  cancelRegistrationInput,
  enrolmentUpdateInput,
  studentCreateInput,
  studentPersonInput,
} from '../../shared/schemas';
import type { Enrolment, Paged, Student, StudentDetail, StudentListRow } from '../../shared/types';
import type { AppEnv, AuthUser, Ctx } from '../env';
import { enrolmentHooks, placeChangeHooks } from '../modules';
import { audit } from './audit';
import { assertBranch, branchScope, requirePermission, scopeSql } from './auth';
import { AppError, intParam, notFound, parse } from './errors';

export const studentRoutes = new Hono<AppEnv>();
const PAGE_SIZE = 30;

studentRoutes.get('/students', requirePermission('students.view'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const q = c.req.query();
  const page = Math.max(1, Number(q.page) || 1);
  const where: string[] = ['e.session_id = ?'];
  const params: unknown[] = [Number(q.session_id) || 0];
  for (const key of ['branch_id', 'class_id', 'section_id'] as const) {
    if (Number(q[key])) {
      where.push(`e.${key} = ?`);
      params.push(Number(q[key]));
    }
  }
  if (q.status === 'studying' || q.status === 'left') {
    where.push('e.status = ?');
    params.push(q.status);
  }
  const search = (q.q ?? '').trim().slice(0, 50);
  if (search) {
    const like = `%${search.replace(/[%_\\]/g, '\\$&')}%`;
    where.push(
      `(s.name LIKE ? ESCAPE '\\' OR s.father_name LIKE ? ESCAPE '\\' OR s.phone LIKE ? ESCAPE '\\'
        OR s.phone2 LIKE ? ESCAPE '\\' OR s.admission_no LIKE ? ESCAPE '\\' OR e.roll_no = ?)`,
    );
    params.push(like, like, like, like, like, /^\d+$/.test(search) ? Number(search) : -1);
  }
  const from = `FROM enrolments e JOIN students s ON s.id = e.student_id
    JOIN sections sec ON sec.id = e.section_id JOIN classes cl ON cl.id = e.class_id
    WHERE ${where.join(' AND ')} ${scopeSql(user, 'e.branch_id')}`;
  const [rows, count] = await db.batch([
    db
      .prepare(
        `SELECT e.id AS enrolment_id, s.id AS student_id, s.admission_no, s.name, s.father_name, s.phone,
                e.branch_id, e.class_id, e.section_id, sec.name AS section_name, e.roll_no,
                e.admission_type, e.status, e.result
         ${from} ORDER BY cl.sort_order, sec.name, e.roll_no IS NULL, e.roll_no, s.name LIMIT ? OFFSET ?`,
      )
      .bind(...params, PAGE_SIZE, (page - 1) * PAGE_SIZE),
    db.prepare(`SELECT COUNT(*) AS n ${from}`).bind(...params),
  ]);
  return c.json<Paged<StudentListRow>>({
    rows: rows!.results as StudentListRow[],
    page,
    page_size: PAGE_SIZE,
    total: (count!.results[0] as { n: number }).n,
  });
});

async function loadStudent(c: Ctx, id: number): Promise<StudentDetail> {
  const db = c.env.DB;
  const [student, enrolments] = await db.batch([
    db
      .prepare(
        'SELECT id, admission_no, name, father_name, mother_name, phone, phone2, address, dob, gender FROM students WHERE id = ?',
      )
      .bind(id),
    db
      .prepare(
        `SELECT e.id, e.student_id, e.session_id, ses.name AS session_name, e.branch_id, e.class_id,
                e.section_id, sec.name AS section_name, e.roll_no, e.admission_type, e.status,
                e.left_date, e.result, e.cancel_reason
           FROM enrolments e JOIN academic_sessions ses ON ses.id = e.session_id
           JOIN sections sec ON sec.id = e.section_id
          WHERE e.student_id = ? ORDER BY ses.start_year DESC`,
      )
      .bind(id),
  ]);
  const row = student!.results[0] as Student | undefined;
  if (!row) throw notFound('Student');
  const detail = { student: row, enrolments: enrolments!.results as Enrolment[] };
  assertStudentInScope(c.get('user'), detail);
  return detail;
}

/** Non-admins can open a student only if the student has studied in one of their branches. */
function assertStudentInScope(user: AuthUser, detail: StudentDetail): void {
  const scope = branchScope(user);
  if (scope && !detail.enrolments.some((e) => scope.includes(e.branch_id))) {
    throw new AppError(403, 'This student is in a branch you do not have access to.');
  }
}

studentRoutes.get('/students/:id', requirePermission('students.view'), async (c) => {
  return c.json(await loadStudent(c, intParam(c.req.param('id'), 'Student')));
});

/** Two people giving the same roll number at the same moment: say so, instead of a server error. */
function rollError(e: unknown): unknown {
  if (e instanceof Error && /UNIQUE constraint failed: enrolments\./i.test(e.message)) {
    return new AppError(
      409,
      'That roll number was just given to another student, or the student already has a class for this session. Reload the page and try again.',
      { roll_no: 'Already used' },
    );
  }
  return e;
}

/** Checks the section belongs to the branch and class, and the roll number is free. */
async function checkPlace(
  c: Ctx,
  place: { branch_id: number; class_id: number; section_id: number; roll_no: number | null },
  sessionId: number,
  ignoreEnrolmentId = 0,
): Promise<void> {
  const db = c.env.DB;
  const [section, roll, session] = await db.batch([
    db
      .prepare('SELECT id FROM sections WHERE id = ? AND branch_id = ? AND class_id = ?')
      .bind(place.section_id, place.branch_id, place.class_id),
    db
      .prepare(
        `SELECT s.name FROM enrolments e JOIN students s ON s.id = e.student_id
          WHERE e.session_id = ? AND e.section_id = ? AND e.roll_no = ? AND e.id <> ?`,
      )
      .bind(sessionId, place.section_id, place.roll_no, ignoreEnrolmentId),
    db.prepare('SELECT id FROM academic_sessions WHERE id = ?').bind(sessionId),
  ]);
  if (!session!.results.length) throw notFound('Session');
  if (!section!.results.length) {
    throw new AppError(
      400,
      'That section does not belong to this branch and class. Choose the section again.',
      { section_id: 'Choose again' },
    );
  }
  const taken = roll!.results[0] as { name: string } | undefined;
  if (place.roll_no !== null && taken) {
    throw new AppError(
      409,
      `Roll number ${place.roll_no} is already given to ${taken.name} in this section. Use a different number.`,
      { roll_no: 'Already used' },
    );
  }
}

studentRoutes.post('/students', requirePermission('students.edit'), async (c) => {
  const db = c.env.DB;
  const input = parse(studentCreateInput, await c.req.json());
  const place = input.enrolment;
  assertBranch(c.get('user'), place.branch_id);
  await checkPlace(c, place, input.session_id);
  let admissionNo = input.admission_no;
  if (!admissionNo) {
    const next = await db
      .prepare(
        "SELECT COALESCE(MAX(CAST(admission_no AS INTEGER)), 0) + 1 AS n FROM students WHERE admission_no GLOB '[0-9]*'",
      )
      .first<{ n: number }>();
    admissionNo = String(next!.n);
  }
  const now = new Date().toISOString();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO students (admission_no, name, father_name, mother_name, phone, phone2, address, dob, gender, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          admissionNo,
          input.name,
          input.father_name,
          input.mother_name,
          input.phone,
          input.phone2,
          input.address,
          input.dob,
          input.gender,
          now,
          now,
        ),
      audit(c, {
        action: 'create',
        entity: 'student',
        entity_id: 'last',
        branch_id: place.branch_id,
        summary: `Added student ${input.name} (${admissionNo})`,
      }),
      db
        .prepare(
          // With no roll number given, the next one in the section (it can be changed later).
          `INSERT INTO enrolments (student_id, session_id, branch_id, class_id, section_id, roll_no, admission_type, status, created_at, updated_at)
           VALUES ((SELECT id FROM students WHERE admission_no = ?1), ?2, ?3, ?4, ?5,
                   COALESCE(?6, (SELECT COALESCE(MAX(roll_no), 0) + 1 FROM enrolments WHERE session_id = ?2 AND section_id = ?5)),
                   ?7, 'studying', ?8, ?9)`,
        )
        .bind(
          admissionNo,
          input.session_id,
          place.branch_id,
          place.class_id,
          place.section_id,
          place.roll_no,
          place.admission_type,
          now,
          now,
        ),
      ...enrolmentHooks(c, input.session_id),
    ]);
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: students.admission_no/i.test(e.message)) {
      throw new AppError(
        409,
        input.admission_no
          ? `Admission number ${admissionNo} is already used by another student. Enter a different one.`
          : 'Another student was added at the same moment and took that admission number. Tap Add student again.',
        { admission_no: 'Already used' },
      );
    }
    throw rollError(e);
  }
  const created = await db
    .prepare('SELECT id FROM students WHERE admission_no = ?')
    .bind(admissionNo)
    .first<{ id: number }>();
  return c.json({ ok: true, id: created!.id });
});

studentRoutes.put('/students/:id', requirePermission('students.edit'), async (c) => {
  const db = c.env.DB;
  const id = intParam(c.req.param('id'), 'Student');
  const input = parse(studentPersonInput, await c.req.json());
  const detail = await loadStudent(c, id);
  const admissionNo = input.admission_no || detail.student.admission_no;
  try {
    await db.batch([
      db
        .prepare(
          `UPDATE students SET admission_no = ?, name = ?, father_name = ?, mother_name = ?, phone = ?, phone2 = ?,
                  address = ?, dob = ?, gender = ?, updated_at = ? WHERE id = ?`,
        )
        .bind(
          admissionNo,
          input.name,
          input.father_name,
          input.mother_name,
          input.phone,
          input.phone2,
          input.address,
          input.dob,
          input.gender,
          new Date().toISOString(),
          id,
        ),
      audit(c, {
        action: 'update',
        entity: 'student',
        entity_id: id,
        branch_id: detail.enrolments[0]?.branch_id,
        summary: `Edited student ${input.name}`,
        details: { before: detail.student, after: input },
      }),
    ]);
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint/i.test(e.message)) {
      throw new AppError(
        409,
        `Admission number ${admissionNo} is already used by another student. Enter a different one.`,
        { admission_no: 'Already used' },
      );
    }
    throw e;
  }
  return c.json({ ok: true });
});

/** Puts an existing student into a session they have no record for (for example, rejoining). */
studentRoutes.post('/students/:id/enrolments', requirePermission('students.edit'), async (c) => {
  const db = c.env.DB;
  const id = intParam(c.req.param('id'), 'Student');
  const input = parse(enrolmentCreateInput, await c.req.json());
  assertBranch(c.get('user'), input.branch_id);
  const detail = await loadStudent(c, id);
  if (detail.enrolments.some((e) => e.session_id === input.session_id)) {
    throw new AppError(409, 'This student already has a class for that session. Edit it instead.');
  }
  await checkPlace(c, input, input.session_id);
  const now = new Date().toISOString();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO enrolments (student_id, session_id, branch_id, class_id, section_id, roll_no, admission_type, status, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5,
                 COALESCE(?6, (SELECT COALESCE(MAX(roll_no), 0) + 1 FROM enrolments WHERE session_id = ?2 AND section_id = ?5)),
                 ?7, 'studying', ?8, ?9)`,
        )
        .bind(
          id,
          input.session_id,
          input.branch_id,
          input.class_id,
          input.section_id,
          input.roll_no,
          input.admission_type,
          now,
          now,
        ),
      audit(c, {
        action: 'create',
        entity: 'enrolment',
        entity_id: 'last',
        branch_id: input.branch_id,
        summary: `Enrolled ${detail.student.name} in a session`,
        details: input,
      }),
      ...enrolmentHooks(c, input.session_id),
    ]);
  } catch (e) {
    throw rollError(e);
  }
  return c.json({ ok: true });
});

studentRoutes.put('/enrolments/:id', requirePermission('students.edit'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const id = intParam(c.req.param('id'), 'Class record');
  const input = parse(enrolmentUpdateInput, await c.req.json());
  const existing = await db
    .prepare(
      `SELECT e.*, s.name AS student_name FROM enrolments e JOIN students s ON s.id = e.student_id WHERE e.id = ?`,
    )
    .bind(id)
    .first<Enrolment & { student_name: string }>();
  if (!existing) throw notFound('Class record');
  assertBranch(user, existing.branch_id);
  assertBranch(user, input.branch_id);
  await checkPlace(c, input, existing.session_id, id);
  const leftDate = input.status === 'left' ? (input.left_date ?? todayIST()) : null;
  if (leftDate && leftDate > todayIST()) {
    throw new AppError(400, 'The leaving date cannot be in the future.', {
      left_date: 'In the future',
    });
  }
  const result = input.result === undefined ? existing.result : input.result;
  const leaving = input.status === 'left' && existing.status !== 'left';
  // A different class, school or new/old means different fees: the fees module sets them up again
  // (or refuses if money has already been taken).
  const placeChanged =
    existing.branch_id !== input.branch_id ||
    existing.class_id !== input.class_id ||
    existing.admission_type !== input.admission_type;
  const placeStatements = placeChanged ? await placeChangeHooks(c, id, existing.session_id) : [];
  try {
    await db.batch([
      db
        .prepare(
          `UPDATE enrolments SET branch_id = ?, class_id = ?, section_id = ?, roll_no = ?, admission_type = ?,
                status = ?, left_date = ?, result = ?, updated_at = ? WHERE id = ?`,
        )
        .bind(
          input.branch_id,
          input.class_id,
          input.section_id,
          input.roll_no,
          input.admission_type,
          input.status,
          leftDate,
          result,
          new Date().toISOString(),
          id,
        ),
      // Putting a student back as studying also takes back a cancelled registration.
      db
        .prepare(
          `UPDATE enrolments SET cancelled_at = NULL, cancel_reason = NULL, cancelled_by_name = NULL
          WHERE id = ? AND status = 'studying' AND cancelled_at IS NOT NULL`,
        )
        .bind(id),
      audit(c, {
        action: 'update',
        entity: 'enrolment',
        entity_id: id,
        branch_id: input.branch_id,
        summary: leaving
          ? `Marked ${existing.student_name} as left`
          : `Edited class details of ${existing.student_name}`,
        details: { before: existing, after: { ...input, left_date: leftDate, result } },
      }),
      ...placeStatements,
    ]);
  } catch (e) {
    throw rollError(e);
  }
  return c.json({ ok: true });
});

/**
 * Cancels a student's registration for a session, with a reason. The student is marked as left
 * (so they owe nothing further and what they paid stays in collections), and the record keeps
 * the reason, who cancelled it and when, so it shows as a cancelled registration, not a leaver.
 */
studentRoutes.post(
  '/enrolments/:id/cancel-registration',
  requirePermission('students.edit'),
  async (c) => {
    const db = c.env.DB;
    const user = c.get('user');
    const id = intParam(c.req.param('id'), 'Class record');
    const input = parse(cancelRegistrationInput, await c.req.json());
    const existing = await db
      .prepare(
        `SELECT e.branch_id, e.status, s.name AS student_name FROM enrolments e
           JOIN students s ON s.id = e.student_id WHERE e.id = ?`,
      )
      .bind(id)
      .first<{ branch_id: number; status: string; student_name: string }>();
    if (!existing) throw notFound('Class record');
    assertBranch(user, existing.branch_id);
    if (existing.status === 'left')
      throw new AppError(
        409,
        'This student has already left, so there is no registration to cancel.',
      );
    const date = input.date ?? todayIST();
    if (date > todayIST())
      throw new AppError(400, 'The date cannot be in the future.', { date: 'In the future' });
    await db.batch([
      db
        .prepare(
          `UPDATE enrolments SET status = 'left', left_date = ?, cancelled_at = ?, cancel_reason = ?,
                  cancelled_by_name = ?, updated_at = ? WHERE id = ? AND status <> 'left'`,
        )
        .bind(
          date,
          new Date().toISOString(),
          input.reason,
          user.name,
          new Date().toISOString(),
          id,
        ),
      audit(c, {
        action: 'cancel',
        entity: 'enrolment',
        entity_id: id,
        branch_id: existing.branch_id,
        summary: `Cancelled the registration of ${existing.student_name}: ${input.reason}`,
      }),
    ]);
    return c.json({ ok: true });
  },
);
