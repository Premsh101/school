import { Hono } from 'hono';
import { z } from 'zod';
import {
  ATTENDANCE_REPORTS,
  attendancePercent,
  EXCEPTION_STATUSES,
  LOW_ATTENDANCE,
  STUDENT_STATUS_LETTERS,
  type AttendanceOverview,
  type AttendanceToday,
  type ClassDay,
  type ExceptionStatus,
  type SectionDay,
} from '../../../shared/attendance';
import { isValidDate, todayIST } from '../../../shared/dates';
import { daysInMonth, isSunday, isValidMonth, monthEnd, monthStart } from '../../../shared/hr';
import type { ReportColumn, ReportResult } from '../../../shared/reports';
import { audit } from '../../core/audit';
import { assertBranch, assertCan, branchScope, requirePermission, scopeSql } from '../../core/auth';
import { AppError, notFound, parse } from '../../core/errors';
import type { AppEnv, Ctx } from '../../env';
import { assertSection, sectionLimit, sectionSql } from '../../core/teachers';
import { dayOffName } from '../hr/service';

export const routes = new Hono<AppEnv>();

const id = z.number().int().positive();
const dayInput = z.object({
  session_id: id,
  section_id: id,
  date: z.string().refine(isValidDate, 'Enter a real date'),
  /** Only the students who are not present; everyone else in the class is present. */
  marks: z.array(z.object({ enrolment_id: id, status: z.enum(EXCEPTION_STATUSES) })).max(300),
});

/** Students of a class-section who were on the roll on a date. */
const ON_ROLL = `e.session_id = ?1 AND e.section_id = ?2
  AND (e.status = 'studying' OR (e.left_date IS NOT NULL AND e.left_date > ?3))`;

const sectionLabel = `cl.name || ' ' || sec.name`;

async function loadSection(c: Ctx, sectionId: number) {
  const row = await c.env.DB.prepare(
    `SELECT sec.id, sec.branch_id, sec.class_id, ${sectionLabel} AS label
       FROM sections sec JOIN classes cl ON cl.id = sec.class_id WHERE sec.id = ?`,
  )
    .bind(sectionId)
    .first<{ id: number; branch_id: number; class_id: number; label: string }>();
  if (!row) throw notFound('Class');
  assertBranch(c.get('user'), row.branch_id);
  return row;
}

function branchOf(c: Ctx, value: string | undefined): number {
  const user = c.get('user');
  const scope = branchScope(user);
  const branch = Number(value) || (scope && scope.length === 1 ? scope[0]! : 0);
  if (!branch) throw new AppError(400, 'Choose a school first.', { branch_id: 'Choose a school' });
  assertBranch(user, branch);
  return branch;
}

const COUNTS = EXCEPTION_STATUSES.map(
  (s) => `(SELECT COUNT(*) FROM att_marks m WHERE m.day_id = d.id AND m.status = '${s}') AS ${s}`,
).join(', ');

/** Every class of a school for one day: marked or not, and how many are away. */
routes.get('/overview', requirePermission('attendance.view'), async (c) => {
  const db = c.env.DB;
  const q = c.req.query();
  const branchId = branchOf(c, q.branch_id);
  const date = q.date && isValidDate(q.date) ? q.date : todayIST();
  const sessionId = Number(q.session_id) || 0;
  const limit = await sectionLimit(c, 'attendance.view', sessionId, 'teach');
  const { results } = await db
    .prepare(
      `SELECT sec.id AS section_id, sec.class_id, ${sectionLabel} AS label,
              (SELECT COUNT(*) FROM enrolments e WHERE e.session_id = ?2 AND e.section_id = sec.id
                 AND (e.status = 'studying' OR (e.left_date IS NOT NULL AND e.left_date > ?3))) AS students,
              d.id IS NOT NULL AS marked, ${COUNTS}
         FROM sections sec JOIN classes cl ON cl.id = sec.class_id
         LEFT JOIN att_days d ON d.section_id = sec.id AND d.date = ?3
        WHERE sec.branch_id = ?1 AND sec.active = 1 ${sectionSql(limit, 'sec.id')}
        ORDER BY cl.sort_order, sec.name`,
    )
    .bind(branchId, sessionId, date)
    .all<SectionDay>();
  return c.json<AttendanceOverview>({
    date,
    branch_id: branchId,
    day_off: await dayOffName(db, branchId, date),
    // Classes with no students are left out unless someone marked them.
    sections: results.filter((s) => s.students > 0 || s.marked),
  });
});

routes.get('/day', requirePermission('attendance.view'), async (c) => {
  const db = c.env.DB;
  const q = c.req.query();
  const section = await loadSection(c, Number(q.section_id) || 0);
  const date = q.date && isValidDate(q.date) ? q.date : todayIST();
  const sessionId = Number(q.session_id) || 0;
  assertSection(await sectionLimit(c, 'attendance.view', sessionId, 'teach'), section.id);
  const [day, students] = await db.batch([
    db
      .prepare('SELECT id, marked_by_name FROM att_days WHERE section_id = ? AND date = ?')
      .bind(section.id, date),
    db
      .prepare(
        `SELECT e.id AS enrolment_id, s.name, s.father_name, e.roll_no, s.phone,
                COALESCE((SELECT m.status FROM att_marks m JOIN att_days d ON d.id = m.day_id
                           WHERE m.enrolment_id = e.id AND d.section_id = ?2 AND d.date = ?3), 'present') AS status
           FROM enrolments e JOIN students s ON s.id = e.student_id
          WHERE ${ON_ROLL}
          ORDER BY e.roll_no IS NULL, e.roll_no, s.name LIMIT 300`,
      )
      .bind(sessionId, section.id, date),
  ]);
  const marked = day!.results[0] as { id: number; marked_by_name: string } | undefined;
  return c.json<ClassDay>({
    date,
    section_id: section.id,
    label: section.label,
    day_off: await dayOffName(db, section.branch_id, date),
    marked: !!marked,
    marked_by: marked?.marked_by_name ?? null,
    students: students!.results as ClassDay['students'],
  });
});

/** Saves a class for a day: the students listed are away, everyone else is present. */
routes.put('/day', requirePermission('attendance.mark'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const input = parse(dayInput, await c.req.json());
  const section = await loadSection(c, input.section_id);
  const limit = await sectionLimit(c, 'attendance.mark', input.session_id, 'teach');
  assertSection(limit, section.id);
  // A teacher marks the day itself; an earlier day is corrected by management or the admin.
  if (limit !== null && input.date !== todayIST())
    throw new AppError(
      403,
      'Teachers can mark attendance only for today. Ask the office to correct an earlier day.',
      { date: 'Today only' },
    );
  if (input.date > todayIST())
    throw new AppError(400, 'Attendance cannot be marked for a day that has not come yet.', {
      date: 'In the future',
    });
  const off = await dayOffName(db, section.branch_id, input.date);
  if (off) throw new AppError(400, `${off} is a day off, so there is no attendance to mark.`);
  const session = await db
    .prepare('SELECT id, is_current FROM academic_sessions WHERE id = ?')
    .bind(input.session_id)
    .first<{ id: number; is_current: number }>();
  if (!session) throw notFound('Session');
  // A teacher's classes are those of the current session (an old session's class may be someone
  // else's now).
  if (limit !== null && !session.is_current)
    throw new AppError(403, 'Teachers mark attendance in the current session only.');
  const now = new Date().toISOString();
  const dayId = `(SELECT id FROM att_days WHERE section_id = ?1 AND date = ?2)`;
  await db.batch([
    db
      .prepare(
        `INSERT INTO att_days (branch_id, session_id, class_id, section_id, date, marked_by_name, updated_at)
         VALUES (?3, ?4, ?5, ?1, ?2, ?6, ?7)
         ON CONFLICT (section_id, date) DO UPDATE SET marked_by_name = excluded.marked_by_name, updated_at = excluded.updated_at`,
      )
      .bind(
        section.id,
        input.date,
        section.branch_id,
        input.session_id,
        section.class_id,
        user.name,
        now,
      ),
    db.prepare(`DELETE FROM att_marks WHERE day_id = ${dayId}`).bind(section.id, input.date),
    // Only students who are on this class's roll that day are saved.
    db
      .prepare(
        `INSERT INTO att_marks (day_id, enrolment_id, status)
         SELECT ${dayId}, e.id, j.value->>'status'
           FROM json_each(?3) j JOIN enrolments e ON e.id = j.value->>'enrolment_id'
          WHERE e.session_id = ?4 AND e.section_id = ?1
            AND (e.status = 'studying' OR (e.left_date IS NOT NULL AND e.left_date > ?2))`,
      )
      .bind(section.id, input.date, JSON.stringify(input.marks), input.session_id),
    audit(c, {
      action: 'update',
      entity: 'student_attendance',
      branch_id: section.branch_id,
      summary: `Marked attendance of ${section.label} for ${input.date}: ${input.marks.length} not present`,
    }),
  ]);
  return c.json({ ok: true });
});

/** Today's attendance in the person's schools, for the home page. */
routes.get('/today', requirePermission('attendance.view'), async (c) => {
  const user = c.get('user');
  const today = todayIST();
  const sessionId = Number(c.req.query('session_id')) || 0;
  const limit = await sectionLimit(c, 'attendance.view', sessionId, 'teach');
  const row = await c.env.DB.prepare(
    `SELECT COUNT(*) AS sections, SUM(marked) AS marked, SUM(CASE WHEN marked THEN students ELSE 0 END) AS students,
            SUM(absent) AS absent, SUM(half) AS half, SUM(leave_) AS leave
       FROM (SELECT d.id IS NOT NULL AS marked,
                    (SELECT COUNT(*) FROM enrolments e WHERE e.session_id = ?1 AND e.section_id = sec.id AND e.status = 'studying') AS students,
                    (SELECT COUNT(*) FROM att_marks m WHERE m.day_id = d.id AND m.status = 'absent') AS absent,
                    (SELECT COUNT(*) FROM att_marks m WHERE m.day_id = d.id AND m.status = 'half') AS half,
                    (SELECT COUNT(*) FROM att_marks m WHERE m.day_id = d.id AND m.status = 'leave') AS leave_
               FROM sections sec LEFT JOIN att_days d ON d.section_id = sec.id AND d.date = ?2
              WHERE sec.active = 1 ${scopeSql(user, 'sec.branch_id')} ${sectionSql(limit, 'sec.id')})
      WHERE students > 0`,
  )
    .bind(sessionId, today)
    .first<{
      sections: number;
      marked: number | null;
      students: number | null;
      absent: number | null;
      half: number | null;
      leave: number | null;
    }>();
  const students = row?.students ?? 0;
  return c.json<AttendanceToday>({
    date: today,
    sections: row?.sections ?? 0,
    marked: row?.marked ?? 0,
    students,
    absent: (row?.absent ?? 0) + (row?.leave ?? 0),
    // Over the classes marked so far: one "day" each.
    percent: students
      ? Math.round(
          ((students * 2 - ((row?.absent ?? 0) + (row?.leave ?? 0)) * 2 - (row?.half ?? 0)) * 100) /
            (students * 2),
        )
      : null,
  });
});

// ── Reports ─────────────────────────────────────────────────────────────────

const col = (key: string, label: string, kind: ReportColumn['kind'] = 'text'): ReportColumn => ({
  key,
  label,
  kind,
});
type Row = Record<string, string | number | null>;

routes.get('/reports/:name', async (c) => {
  const report = ATTENDANCE_REPORTS.find((r) => r.id === c.req.param('name'));
  if (!report) throw notFound('Report');
  const user = c.get('user');
  assertCan(user, report.permission);
  const db = c.env.DB;
  const q = c.req.query();
  const today = todayIST();
  const sessionId = Number(q.session_id) || 0;
  const branchId = Number(q.branch_id) || null;
  if (branchId) assertBranch(user, branchId);
  // A teacher's reports cover their own classes only.
  const limit = await sectionLimit(c, report.permission, sessionId, 'teach');
  const classId = Number(q.class_id) || null;
  const sectionId = Number(q.section_id) || null;
  const from = q.from && isValidDate(q.from) ? q.from : null;
  const to = q.to && isValidDate(q.to) ? q.to : null;
  const done = (title: string, columns: ReportColumn[], rows: Row[]) =>
    c.json<ReportResult>({
      title: `${report.name} · ${title}`,
      columns,
      rows: rows.slice(0, 3000),
      truncated: rows.length > 3000,
    });
  const dayWhere = `d.session_id = ?1 AND (?2 IS NULL OR d.branch_id = ?2) AND (?3 IS NULL OR d.class_id = ?3)
    AND (?4 IS NULL OR d.section_id = ?4) ${scopeSql(user, 'd.branch_id')} ${sectionSql(limit, 'd.section_id')}`;
  const base = [sessionId, branchId, classId, sectionId];

  switch (report.id) {
    case 'absentees': {
      // With no dates chosen, today.
      const f = from ?? to ?? today;
      const t = to ?? from ?? today;
      const { results } = await db
        .prepare(
          `SELECT d.date, ${sectionLabel} AS class, e.roll_no, s.name, s.father_name, s.phone, s.phone2, m.status AS att_status
             FROM att_marks m JOIN att_days d ON d.id = m.day_id
             JOIN enrolments e ON e.id = m.enrolment_id JOIN students s ON s.id = e.student_id
             JOIN classes cl ON cl.id = d.class_id JOIN sections sec ON sec.id = d.section_id
            WHERE ${dayWhere} AND d.date BETWEEN ?5 AND ?6
            ORDER BY d.date DESC, cl.sort_order, sec.name, e.roll_no IS NULL, e.roll_no, s.name LIMIT 3001`,
        )
        .bind(...base, f, t)
        .all<Row>();
      return done(
        f === t ? f : `${f} to ${t}`,
        [
          col('date', 'Date', 'date'),
          col('class', 'Class'),
          col('roll_no', 'Roll', 'number'),
          col('name', 'Student'),
          col('father_name', 'Father'),
          col('phone', 'Phone'),
          col('phone2', 'Phone 2'),
          col('att_status', 'Marked'),
        ],
        results,
      );
    }
    case 'register': {
      const month = q.month && isValidMonth(q.month) ? q.month : today.slice(0, 7);
      if (!classId)
        throw new AppError(400, 'Choose a class to see its register.', {
          class_id: 'Choose a class',
        });
      const [students, days, marks] = await db.batch([
        db
          .prepare(
            `SELECT e.id, e.roll_no, s.name, e.section_id, sec.branch_id, ${sectionLabel} AS class
               FROM enrolments e JOIN students s ON s.id = e.student_id
               JOIN sections sec ON sec.id = e.section_id JOIN classes cl ON cl.id = e.class_id
              WHERE e.session_id = ?1 AND e.class_id = ?3 AND (?2 IS NULL OR e.branch_id = ?2)
                AND (?4 IS NULL OR e.section_id = ?4) AND (e.status = 'studying' OR e.left_date >= ?5)
                ${scopeSql(user, 'e.branch_id')} ${sectionSql(limit, 'e.section_id')}
              ORDER BY sec.branch_id, sec.name, e.roll_no IS NULL, e.roll_no, s.name LIMIT 500`,
          )
          .bind(...base, monthStart(month)),
        db
          .prepare(
            `SELECT d.id, d.section_id, d.date FROM att_days d WHERE ${dayWhere} AND d.date BETWEEN ?5 AND ?6`,
          )
          .bind(...base, monthStart(month), monthEnd(month)),
        db
          .prepare(
            `SELECT m.enrolment_id, d.date, m.status FROM att_marks m JOIN att_days d ON d.id = m.day_id
              WHERE ${dayWhere} AND d.date BETWEEN ?5 AND ?6`,
          )
          .bind(...base, monthStart(month), monthEnd(month)),
      ]);
      const marked = new Set(
        (days!.results as { section_id: number; date: string }[]).map(
          (d) => `${d.section_id}|${d.date}`,
        ),
      );
      const markOf = new Map(
        (marks!.results as { enrolment_id: number; date: string; status: ExceptionStatus }[]).map(
          (m) => [`${m.enrolment_id}|${m.date}`, m.status],
        ),
      );
      const numbers = Array.from({ length: daysInMonth(month) }, (_, i) => i + 1);
      const rows = (
        students!.results as {
          id: number;
          roll_no: number | null;
          name: string;
          section_id: number;
          class: string;
        }[]
      ).map((s) => {
        const row: Row = { class: s.class, roll_no: s.roll_no, name: s.name };
        const n = { days: 0, absent: 0, late: 0, half: 0, leave: 0 };
        for (const dnum of numbers) {
          const date = `${month}-${String(dnum).padStart(2, '0')}`;
          if (!marked.has(`${s.section_id}|${date}`)) {
            row[`d${dnum}`] = isSunday(date) ? 'S' : '';
            continue;
          }
          const status = markOf.get(`${s.id}|${date}`) ?? 'present';
          n.days++;
          if (status !== 'present') n[status]++;
          row[`d${dnum}`] = STUDENT_STATUS_LETTERS[status];
        }
        return {
          ...row,
          present: n.days - n.absent - n.leave,
          absent: n.absent + n.leave,
          percent: attendancePercent(n),
        };
      });
      return done(
        month,
        [
          col('class', 'Class'),
          col('roll_no', 'Roll', 'number'),
          col('name', 'Student'),
          ...numbers.map((dnum) => col(`d${dnum}`, String(dnum))),
          col('present', 'Present', 'number'),
          col('absent', 'Absent', 'number'),
          col('percent', '%', 'number'),
        ],
        rows,
      );
    }
    case 'percent': {
      const f = from ?? '0001-01-01';
      const t = to ?? '9999-12-31';
      const count = (status: string) =>
        `(SELECT COUNT(*) FROM att_marks m JOIN att_days d ON d.id = m.day_id
           WHERE m.enrolment_id = e.id AND m.status = '${status}' AND d.date BETWEEN ?5 AND ?6)`;
      const { results } = await db
        .prepare(
          `SELECT ${sectionLabel} AS class, e.roll_no, s.name, s.father_name, s.phone,
                  (SELECT COUNT(*) FROM att_days d WHERE d.section_id = e.section_id AND d.session_id = e.session_id
                      AND d.date BETWEEN ?5 AND ?6 AND (e.left_date IS NULL OR d.date < e.left_date)) AS days,
                  ${count('absent')} AS absent, ${count('late')} AS late, ${count('half')} AS half, ${count('leave')} AS leave
             FROM enrolments e JOIN students s ON s.id = e.student_id
             JOIN classes cl ON cl.id = e.class_id JOIN sections sec ON sec.id = e.section_id
            WHERE e.session_id = ?1 AND (?2 IS NULL OR e.branch_id = ?2) AND (?3 IS NULL OR e.class_id = ?3)
              AND (?4 IS NULL OR e.section_id = ?4) AND e.status = 'studying' ${scopeSql(user, 'e.branch_id')} ${sectionSql(limit, 'e.section_id')}
            ORDER BY cl.sort_order, sec.name, e.roll_no IS NULL, e.roll_no, s.name LIMIT 3001`,
        )
        .bind(...base, f, t)
        .all<Row & { days: number; absent: number; late: number; half: number; leave: number }>();
      return done(
        from || to ? `${from ?? ''} to ${to ?? ''}` : 'whole session',
        [
          col('class', 'Class'),
          col('roll_no', 'Roll', 'number'),
          col('name', 'Student'),
          col('father_name', 'Father'),
          col('phone', 'Phone'),
          col('days', 'Days marked', 'number'),
          col('absent', 'Absent', 'number'),
          col('leave', 'Leave', 'number'),
          col('half', 'Half days', 'number'),
          col('late', 'Late', 'number'),
          col('percent', '%', 'number'),
          col('low', `Below ${LOW_ATTENDANCE}%`),
        ],
        results.map((r) => {
          const percent = attendancePercent(r);
          return { ...r, percent, low: percent !== null && percent < LOW_ATTENDANCE ? 'Yes' : '' };
        }),
      );
    }
    case 'classes': {
      const f = from ?? '0001-01-01';
      const t = to ?? '9999-12-31';
      const sum = (status: string) =>
        `SUM((SELECT COUNT(*) FROM att_marks m WHERE m.day_id = d.id AND m.status = '${status}'))`;
      const { results } = await db
        .prepare(
          `SELECT ${sectionLabel} AS class, COUNT(*) AS days,
                  SUM((SELECT COUNT(*) FROM enrolments e WHERE e.session_id = d.session_id AND e.section_id = d.section_id
                         AND (e.status = 'studying' OR (e.left_date IS NOT NULL AND e.left_date > d.date)))) AS student_days,
                  ${sum('absent')} AS absent, ${sum('leave')} AS leave, ${sum('half')} AS half, ${sum('late')} AS late
             FROM att_days d JOIN classes cl ON cl.id = d.class_id JOIN sections sec ON sec.id = d.section_id
            WHERE ${dayWhere} AND d.date BETWEEN ?5 AND ?6
            GROUP BY d.section_id ORDER BY cl.sort_order, sec.name`,
        )
        .bind(...base, f, t)
        .all<
          Row & { student_days: number; absent: number; leave: number; half: number; late: number }
        >();
      return done(
        from || to ? `${from ?? ''} to ${to ?? ''}` : 'whole session',
        [
          col('class', 'Class'),
          col('days', 'Days marked', 'number'),
          col('absent', 'Absences', 'number'),
          col('leave', 'Leave', 'number'),
          col('half', 'Half days', 'number'),
          col('late', 'Late', 'number'),
          col('percent', 'Average %', 'number'),
        ],
        results.map((r) => ({
          ...r,
          percent: attendancePercent({
            days: r.student_days,
            absent: r.absent,
            leave: r.leave,
            half: r.half,
            late: r.late,
          }),
        })),
      );
    }
  }
});
