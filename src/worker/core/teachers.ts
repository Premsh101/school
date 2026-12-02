import { Hono } from 'hono';
import { z } from 'zod';
import { can, type Permission } from '../../shared/permissions';
import type {
  MyTeaching,
  SectionTeachers,
  TeacherClasses,
  TeacherLoad,
  TeacherOption,
} from '../../shared/teachers';
import type { AppEnv, Ctx } from '../env';
import { audit } from './audit';
import { assertBranch, branchScope, requirePermission } from './auth';
import { AppError, intParam, notFound, parse } from './errors';

// ── Who may see which class ─────────────────────────────────────────────────
// A teacher works only in their own classes. Everyone else (admin, management, an accountant)
// is limited by school as before. A teacher who also has another role keeps that role's reach
// for that role's permissions only: a teacher-accountant collects fees in the whole school but
// marks attendance only in their own class.

/** The active staff member linked to a login, if any. */
export async function staffOfUser(db: D1Database, userId: number) {
  return db
    .prepare('SELECT id, name, branch_id FROM staff WHERE user_id = ? AND active = 1')
    .bind(userId)
    .first<{ id: number; name: string; branch_id: number }>();
}

/**
 * The class-sections the person may use for a permission, or null for no limit (beyond their
 * schools). 'class' = classes they are class teacher of; 'teach' = those and the classes they
 * teach a subject in.
 */
export async function sectionLimit(
  c: Ctx,
  permission: Permission,
  sessionId: number,
  purpose: 'class' | 'teach' = 'class',
): Promise<number[] | null> {
  const user = c.get('user');
  if (user.roles.some((r) => r !== 'teacher' && can(r, permission))) return null;
  const staff = await staffOfUser(c.env.DB, user.id);
  if (!staff) return [];
  const { results } = await c.env.DB.prepare(
    // Only classes of the teacher's own school: someone moved to another school loses the old ones.
    `SELECT x.section_id FROM (
       SELECT section_id FROM class_teachers WHERE staff_id = ?1 AND session_id = ?2
       ${purpose === 'teach' ? 'UNION SELECT section_id FROM teacher_subjects WHERE staff_id = ?1 AND session_id = ?2' : ''}
     ) x JOIN sections sec ON sec.id = x.section_id WHERE sec.branch_id = ?3`,
  )
    .bind(staff.id, sessionId, staff.branch_id)
    .all<{ section_id: number }>();
  return results.map((r) => r.section_id);
}

export function assertSection(limit: number[] | null, sectionId: number): void {
  if (limit !== null && !limit.includes(sectionId))
    throw new AppError(
      403,
      'This is not one of your classes. Ask the admin to make you its class teacher or subject teacher.',
    );
}

/** SQL limiting a query to the sections allowed (IDs come from our own database). */
export function sectionSql(limit: number[] | null, column: string): string {
  if (limit === null) return '';
  if (limit.length === 0) return ' AND 0';
  return ` AND ${column} IN (${limit.map((n) => Number(n)).join(',')})`;
}

/** What the person teaches in a class-section: every subject (class teacher), some, or none. */
export async function subjectsTaught(
  c: Ctx,
  sessionId: number,
  sectionId: number,
): Promise<'all' | string[]> {
  const staff = await staffOfUser(c.env.DB, c.get('user').id);
  if (!staff) return [];
  const [ct, subjects] = await c.env.DB.batch([
    c.env.DB.prepare(
      'SELECT 1 FROM class_teachers WHERE staff_id = ? AND session_id = ? AND section_id = ?',
    ).bind(staff.id, sessionId, sectionId),
    c.env.DB.prepare(
      'SELECT subject FROM teacher_subjects WHERE staff_id = ? AND session_id = ? AND section_id = ?',
    ).bind(staff.id, sessionId, sectionId),
  ]);
  const own = await c.env.DB.prepare('SELECT 1 FROM sections WHERE id = ? AND branch_id = ?')
    .bind(sectionId, staff.branch_id)
    .first();
  if (!own) return [];
  if (ct!.results.length) return 'all';
  return (subjects!.results as { subject: string }[]).map((s) => s.subject.toLowerCase());
}

/** True when the person is class teacher of the section, or teaches the subject in it. */
export async function teachesSubject(
  c: Ctx,
  sessionId: number,
  sectionId: number,
  subject: string,
): Promise<boolean> {
  const staff = await staffOfUser(c.env.DB, c.get('user').id);
  if (!staff) return false;
  const row = await c.env.DB.prepare(
    `SELECT 1 FROM class_teachers WHERE staff_id = ?1 AND session_id = ?2 AND section_id = ?3
     UNION SELECT 1 FROM teacher_subjects WHERE staff_id = ?1 AND session_id = ?2 AND section_id = ?3 AND subject = ?4`,
  )
    .bind(staff.id, sessionId, sectionId, subject)
    .first();
  return !!row;
}

// ── Routes ──────────────────────────────────────────────────────────────────

export const teacherRoutes = new Hono<AppEnv>();

const id = z.number().int().positive();
const assignInput = z.object({
  session_id: id,
  class_teacher_id: z.union([id, z.null()]),
  subjects: z
    .array(
      z.object({ subject: z.string().trim().min(1, 'Enter the subject').max(40), staff_id: id }),
    )
    .max(30),
});

function branchOf(c: Ctx, value: string | undefined): number {
  const user = c.get('user');
  const scope = branchScope(user);
  const branch = Number(value) || (scope && scope.length === 1 ? scope[0]! : 0);
  if (!branch) throw new AppError(400, 'Choose a school first.', { branch_id: 'Choose a school' });
  assertBranch(user, branch);
  return branch;
}

/** Every class of a school with its class teacher and subject teachers. */
teacherRoutes.get('/teachers/classes', requirePermission('staff.view'), async (c) => {
  const db = c.env.DB;
  const branchId = branchOf(c, c.req.query('branch_id'));
  const sessionId = Number(c.req.query('session_id')) || 0;
  const [sections, classTeachers, subjects, teachers, names] = await db.batch([
    db
      .prepare(
        `SELECT sec.id AS section_id, sec.class_id, cl.name || ' ' || sec.name AS label,
                (SELECT COUNT(*) FROM enrolments e WHERE e.section_id = sec.id AND e.session_id = ?2 AND e.status = 'studying') AS students
           FROM sections sec JOIN classes cl ON cl.id = sec.class_id
          WHERE sec.branch_id = ?1 AND sec.active = 1 ORDER BY cl.sort_order, sec.name`,
      )
      .bind(branchId, sessionId),
    db
      .prepare(
        `SELECT ct.section_id, ct.staff_id, st.name FROM class_teachers ct JOIN staff st ON st.id = ct.staff_id
          JOIN sections sec ON sec.id = ct.section_id WHERE sec.branch_id = ? AND ct.session_id = ?`,
      )
      .bind(branchId, sessionId),
    db
      .prepare(
        `SELECT ts.section_id, ts.subject, ts.staff_id, st.name FROM teacher_subjects ts JOIN staff st ON st.id = ts.staff_id
          JOIN sections sec ON sec.id = ts.section_id WHERE sec.branch_id = ? AND ts.session_id = ?
          ORDER BY ts.id`,
      )
      .bind(branchId, sessionId),
    db
      .prepare(
        `SELECT id, name, designation, is_teaching, user_id IS NOT NULL AS has_login FROM staff
          WHERE branch_id = ? AND active = 1 ORDER BY is_teaching DESC, name LIMIT 300`,
      )
      .bind(branchId),
    db.prepare(
      `SELECT name FROM subjects WHERE active = 1
         UNION SELECT DISTINCT subject FROM teacher_subjects ORDER BY 1 LIMIT 200`,
    ),
  ]);
  const ct = new Map(
    (classTeachers!.results as { section_id: number; staff_id: number; name: string }[]).map(
      (r) => [r.section_id, { staff_id: r.staff_id, name: r.name }],
    ),
  );
  const subs = subjects!.results as ({
    section_id: number;
  } & SectionTeachers['subjects'][number])[];
  return c.json<TeacherClasses>({
    branch_id: branchId,
    session_id: sessionId,
    sections: (sections!.results as Omit<SectionTeachers, 'class_teacher' | 'subjects'>[]).map(
      (s) => ({
        ...s,
        class_teacher: ct.get(s.section_id) ?? null,
        subjects: subs
          .filter((x) => x.section_id === s.section_id)
          .map((x) => ({ subject: x.subject, staff_id: x.staff_id, name: x.name })),
      }),
    ),
    teachers: teachers!.results as TeacherOption[],
    suggestions: (names!.results as { name: string }[]).map((n) => n.name),
  });
});

/** Sets a class-section's class teacher and subject teachers for a session. */
teacherRoutes.put('/teachers/classes/:sectionId', requirePermission('staff.edit'), async (c) => {
  const db = c.env.DB;
  const sectionId = intParam(c.req.param('sectionId'), 'Class');
  const input = parse(assignInput, await c.req.json());
  const section = await db
    .prepare(
      `SELECT sec.id, sec.branch_id, cl.name || ' ' || sec.name AS label FROM sections sec
         JOIN classes cl ON cl.id = sec.class_id WHERE sec.id = ?`,
    )
    .bind(sectionId)
    .first<{ id: number; branch_id: number; label: string }>();
  if (!section) throw notFound('Class');
  assertBranch(c.get('user'), section.branch_id);
  const session = await db
    .prepare('SELECT id FROM academic_sessions WHERE id = ?')
    .bind(input.session_id)
    .first();
  if (!session) throw notFound('Session');
  const names = input.subjects.map((s) => s.subject.toLowerCase());
  const twice = names.findIndex((n, i) => names.indexOf(n) !== i);
  if (twice >= 0) throw new AppError(400, `${input.subjects[twice]!.subject} is listed twice.`);
  const wanted = [
    ...new Set([
      ...(input.class_teacher_id ? [input.class_teacher_id] : []),
      ...input.subjects.map((s) => s.staff_id),
    ]),
  ];
  if (wanted.length) {
    const { results } = await db
      .prepare(
        `SELECT id FROM staff WHERE active = 1 AND branch_id = ? AND id IN (SELECT value FROM json_each(?))`,
      )
      .bind(section.branch_id, JSON.stringify(wanted))
      .all<{ id: number }>();
    if (results.length !== wanted.length)
      throw new AppError(
        400,
        'Choose teachers who work in this school and are still on the staff.',
      );
  }
  await db.batch([
    db
      .prepare('DELETE FROM class_teachers WHERE session_id = ? AND section_id = ?')
      .bind(input.session_id, section.id),
    db
      .prepare(
        `INSERT INTO class_teachers (session_id, section_id, staff_id) SELECT ?1, ?2, ?3 WHERE ?3 IS NOT NULL`,
      )
      .bind(input.session_id, section.id, input.class_teacher_id),
    db
      .prepare('DELETE FROM teacher_subjects WHERE session_id = ? AND section_id = ?')
      .bind(input.session_id, section.id),
    db
      .prepare(
        `INSERT INTO teacher_subjects (session_id, section_id, subject, staff_id)
         SELECT ?1, ?2, j.value->>'subject', j.value->>'staff_id' FROM json_each(?3) j`,
      )
      .bind(input.session_id, section.id, JSON.stringify(input.subjects)),
    audit(c, {
      action: 'update',
      entity: 'class_teachers',
      entity_id: section.id,
      branch_id: section.branch_id,
      summary: `Set the teachers of ${section.label}`,
      details: input,
    }),
  ]);
  return c.json({ ok: true });
});

const loadInput = z.object({
  session_id: id,
  subjects: z
    .array(
      z.object({
        section_id: id,
        subject: z.string().trim().min(1, 'Enter the subject').max(40),
      }),
    )
    .max(60),
});

async function staffFor(c: Ctx, staffId: number) {
  const staff = await c.env.DB.prepare('SELECT id, name, branch_id, active FROM staff WHERE id = ?')
    .bind(staffId)
    .first<{ id: number; name: string; branch_id: number; active: number }>();
  if (!staff) throw notFound('Staff member');
  assertBranch(c.get('user'), staff.branch_id);
  return staff;
}

/**
 * One teacher's classes: where they are class teacher, and the subjects they teach where. Only
 * classes of the staff member's current school (a teacher moved elsewhere starts afresh there).
 */
teacherRoutes.get('/teachers/staff/:id', requirePermission('staff.view'), async (c) => {
  const db = c.env.DB;
  const staff = await staffFor(c, intParam(c.req.param('id'), 'Staff member'));
  const sessionId = Number(c.req.query('session_id')) || 0;
  const label = `cl.name || ' ' || sec.name`;
  const [ct, subjects] = await db.batch([
    db
      .prepare(
        `SELECT ct.section_id, ${label} AS label FROM class_teachers ct
           JOIN sections sec ON sec.id = ct.section_id JOIN classes cl ON cl.id = sec.class_id
          WHERE ct.staff_id = ? AND ct.session_id = ? AND sec.branch_id = ? ORDER BY cl.sort_order, sec.name`,
      )
      .bind(staff.id, sessionId, staff.branch_id),
    db
      .prepare(
        `SELECT ts.section_id, ${label} AS label, ts.subject FROM teacher_subjects ts
           JOIN sections sec ON sec.id = ts.section_id JOIN classes cl ON cl.id = sec.class_id
          WHERE ts.staff_id = ? AND ts.session_id = ? AND sec.branch_id = ?
          ORDER BY cl.sort_order, sec.name, ts.id`,
      )
      .bind(staff.id, sessionId, staff.branch_id),
  ]);
  return c.json<TeacherLoad>({
    staff: { id: staff.id, name: staff.name, branch_id: staff.branch_id },
    class_teacher_of: ct!.results as TeacherLoad['class_teacher_of'],
    subjects: subjects!.results as TeacherLoad['subjects'],
  });
});

/**
 * Sets the subjects one teacher teaches, class by class. A subject someone else had in that
 * class moves to this teacher (one teacher per subject per class).
 */
teacherRoutes.put('/teachers/staff/:id/subjects', requirePermission('staff.edit'), async (c) => {
  const db = c.env.DB;
  const staff = await staffFor(c, intParam(c.req.param('id'), 'Staff member'));
  if (!staff.active)
    throw new AppError(
      400,
      `${staff.name} is no longer on the staff. Switch them on under Staff first.`,
    );
  const input = parse(loadInput, await c.req.json());
  const session = await db
    .prepare('SELECT id FROM academic_sessions WHERE id = ?')
    .bind(input.session_id)
    .first();
  if (!session) throw notFound('Session');
  const keys = input.subjects.map((s) => `${s.section_id}|${s.subject.toLowerCase()}`);
  const twice = keys.findIndex((k, i) => keys.indexOf(k) !== i);
  if (twice >= 0)
    throw new AppError(
      400,
      `${input.subjects[twice]!.subject} is listed twice for the same class.`,
    );
  const sectionIds = [...new Set(input.subjects.map((s) => s.section_id))];
  if (sectionIds.length) {
    const { results } = await db
      .prepare(
        'SELECT id FROM sections WHERE active = 1 AND branch_id = ? AND id IN (SELECT value FROM json_each(?))',
      )
      .bind(staff.branch_id, JSON.stringify(sectionIds))
      .all<{ id: number }>();
    if (results.length !== sectionIds.length)
      throw new AppError(400, `Choose classes of ${staff.name}'s own school.`);
  }
  await db.batch([
    db
      .prepare('DELETE FROM teacher_subjects WHERE staff_id = ? AND session_id = ?')
      .bind(staff.id, input.session_id),
    db
      .prepare(
        `INSERT INTO teacher_subjects (session_id, section_id, subject, staff_id)
         SELECT ?1, j.value->>'section_id', j.value->>'subject', ?2 FROM json_each(?3) j WHERE true
         ON CONFLICT (session_id, section_id, subject) DO UPDATE SET staff_id = excluded.staff_id`,
      )
      .bind(input.session_id, staff.id, JSON.stringify(input.subjects)),
    audit(c, {
      action: 'update',
      entity: 'teacher_subjects',
      entity_id: staff.id,
      branch_id: staff.branch_id,
      summary: `Set the subjects of ${staff.name}: ${input.subjects.length} classes`,
      details: input,
    }),
  ]);
  return c.json({ ok: true });
});

/** The signed-in teacher's own classes and subjects. */
teacherRoutes.get('/teachers/mine', requirePermission('teaching.mine'), async (c) => {
  const db = c.env.DB;
  const sessionId = Number(c.req.query('session_id')) || 0;
  const staff = await staffOfUser(db, c.get('user').id);
  if (!staff) return c.json<MyTeaching>({ staff: null, classes: [], subjects: [] });
  const label = `cl.name || ' ' || sec.name`;
  const [classes, subjects] = await db.batch([
    db
      .prepare(
        `SELECT sec.id AS section_id, sec.class_id, ${label} AS label, sec.branch_id,
                (SELECT COUNT(*) FROM enrolments e WHERE e.section_id = sec.id AND e.session_id = ?2 AND e.status = 'studying') AS students
           FROM class_teachers ct JOIN sections sec ON sec.id = ct.section_id JOIN classes cl ON cl.id = sec.class_id
          WHERE ct.staff_id = ?1 AND ct.session_id = ?2 AND sec.branch_id = ?3 ORDER BY cl.sort_order, sec.name`,
      )
      .bind(staff.id, sessionId, staff.branch_id),
    db
      .prepare(
        `SELECT ts.section_id, ${label} AS label, ts.subject
           FROM teacher_subjects ts JOIN sections sec ON sec.id = ts.section_id JOIN classes cl ON cl.id = sec.class_id
          WHERE ts.staff_id = ?1 AND ts.session_id = ?2 AND sec.branch_id = ?3 ORDER BY cl.sort_order, sec.name, ts.subject`,
      )
      .bind(staff.id, sessionId, staff.branch_id),
  ]);
  return c.json<MyTeaching>({
    staff,
    classes: classes!.results as MyTeaching['classes'],
    subjects: subjects!.results as MyTeaching['subjects'],
  });
});
