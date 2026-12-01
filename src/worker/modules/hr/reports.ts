import { isValidDate, todayIST } from '../../../shared/dates';
import {
  ATTENDANCE_LETTERS,
  daysInMonth,
  HR_REPORTS,
  isSunday,
  isValidMonth,
  type AttendanceStatus,
} from '../../../shared/hr';
import type { ReportColumn, ReportResult } from '../../../shared/reports';
import { assertBranch, assertCan, scopeSql } from '../../core/auth';
import { notFound } from '../../core/errors';
import type { Ctx } from '../../env';
import { advanceDueSql, monthRange } from './service';

const LIMIT = 3000;
const col = (key: string, label: string, kind: ReportColumn['kind'] = 'text'): ReportColumn => ({
  key,
  label,
  kind,
});
type Row = Record<string, string | number | null>;

/** Staff reports. Each is limited to the person's schools and checks its own permission. */
export async function runHrReport(
  c: Ctx,
  name: string,
  q: Record<string, string>,
): Promise<ReportResult> {
  const report = HR_REPORTS.find((r) => r.id === name);
  if (!report) throw notFound('Report');
  const user = c.get('user');
  assertCan(user, report.permission);
  const db = c.env.DB;
  const branchId = Number(q.branch_id) || null;
  if (branchId) assertBranch(user, branchId);
  const today = todayIST();
  const month = q.month && isValidMonth(q.month) ? q.month : today.slice(0, 7);
  const scope = scopeSql(user, 's.branch_id');
  const done = (title: string, columns: ReportColumn[], rows: Row[]): ReportResult => ({
    title: `${report.name} · ${title}`,
    columns,
    rows: rows.slice(0, LIMIT),
    truncated: rows.length > LIMIT,
  });

  switch (report.id) {
    case 'checkins': {
      const { from, to } = monthRange(month);
      // Times are stored in UTC; +330 minutes is India time.
      const { results } = await db
        .prepare(
          `SELECT ci.date, s.name, s.designation, strftime('%H:%M', ci.in_at, '+330 minutes') AS in_time,
                  strftime('%H:%M', ci.out_at, '+330 minutes') AS out_time,
                  CASE WHEN ci.out_at IS NULL THEN NULL
                       ELSE ROUND((julianday(ci.out_at) - julianday(ci.in_at)) * 24, 1) END AS hours
             FROM staff_checkins ci JOIN staff s ON s.id = ci.staff_id
            WHERE ci.date BETWEEN ?1 AND ?2 AND (?3 IS NULL OR s.branch_id = ?3) ${scope}
            ORDER BY ci.date DESC, ci.in_at LIMIT 3001`,
        )
        .bind(from, to, branchId)
        .all<Row>();
      return done(
        month,
        [
          col('date', 'Date', 'date'),
          col('name', 'Staff member'),
          col('designation', 'Post'),
          col('in_time', 'Checked in'),
          col('out_time', 'Checked out'),
          col('hours', 'Hours', 'number'),
        ],
        results,
      );
    }
    case 'register': {
      // The month as a grid, like the paper register: one row per person, one column per day.
      const { from, to } = monthRange(month);
      const [staff, marks, holidays] = await db.batch([
        db
          .prepare(
            `SELECT s.id, s.name, s.designation, s.branch_id FROM staff s
              WHERE (?1 IS NULL OR s.branch_id = ?1)
                AND (s.active = 1 OR EXISTS (SELECT 1 FROM staff_attendance a WHERE a.staff_id = s.id AND a.date BETWEEN ?2 AND ?3))
                ${scope} ORDER BY s.branch_id, s.name LIMIT 500`,
          )
          .bind(branchId, from, to),
        db
          .prepare('SELECT staff_id, date, status FROM staff_attendance WHERE date BETWEEN ? AND ?')
          .bind(from, to),
        db
          .prepare('SELECT branch_id, date FROM holidays WHERE date BETWEEN ? AND ?')
          .bind(from, to),
      ]);
      const markOf = new Map(
        (marks!.results as { staff_id: number; date: string; status: AttendanceStatus }[]).map(
          (m) => [`${m.staff_id}|${m.date}`, m.status],
        ),
      );
      const off = new Set(
        (holidays!.results as { branch_id: number; date: string }[]).map(
          (h) => `${h.branch_id}|${h.date}`,
        ),
      );
      const days = Array.from({ length: daysInMonth(month) }, (_, i) => i + 1);
      const rows = (
        staff!.results as { id: number; name: string; designation: string; branch_id: number }[]
      ).map((s) => {
        const row: Row = { name: s.name, designation: s.designation };
        const count = { present: 0, absent: 0, half: 0, leave: 0, half_leave: 0 };
        for (const d of days) {
          const date = `${month}-${String(d).padStart(2, '0')}`;
          const status = markOf.get(`${s.id}|${date}`);
          if (status) count[status]++;
          row[`d${d}`] = status
            ? ATTENDANCE_LETTERS[status]
            : isSunday(date)
              ? 'S'
              : off.has(`${s.branch_id}|${date}`)
                ? 'Hol'
                : '';
        }
        return {
          ...row,
          present: count.present,
          absent: count.absent,
          half: count.half + count.half_leave,
          leave: count.leave,
        };
      });
      return done(
        month,
        [
          col('name', 'Name'),
          col('designation', 'Post'),
          ...days.map((d) => col(`d${d}`, String(d))),
          col('present', 'Present', 'number'),
          col('absent', 'Absent', 'number'),
          col('half', 'Half days', 'number'),
          col('leave', 'Leave', 'number'),
        ],
        rows,
      );
    }
    case 'leave': {
      const from = q.from && isValidDate(q.from) ? q.from : '0001-01-01';
      const to = q.to && isValidDate(q.to) ? q.to : '9999-12-31';
      const { results } = await db
        .prepare(
          `SELECT s.name, s.designation, lt.name AS leave_type, r.from_date, r.to_date, r.units / 2.0 AS days,
                  r.status AS leave_status, r.reason, COALESCE(r.decided_by_name, '') AS decided_by
             FROM leave_requests r JOIN staff s ON s.id = r.staff_id JOIN leave_types lt ON lt.id = r.leave_type_id
            WHERE (?1 IS NULL OR s.branch_id = ?1) AND r.from_date <= ?3 AND r.to_date >= ?2 ${scope}
            ORDER BY r.from_date DESC, s.name LIMIT ${LIMIT + 1}`,
        )
        .bind(branchId, from, to)
        .all<Row>();
      return done(
        q.from || q.to ? `${q.from ?? ''} to ${q.to ?? ''}` : 'all dates',
        [
          col('name', 'Name'),
          col('designation', 'Post'),
          col('leave_type', 'Leave'),
          col('from_date', 'From', 'date'),
          col('to_date', 'To', 'date'),
          col('days', 'Days', 'number'),
          col('leave_status', 'Status'),
          col('reason', 'Reason'),
          col('decided_by', 'Decided by'),
        ],
        results,
      );
    }
    case 'balances': {
      const sessionId = Number(q.session_id) || 0;
      const session = await db
        .prepare('SELECT name FROM academic_sessions WHERE id = ?')
        .bind(sessionId)
        .first<{ name: string }>();
      if (!session) throw notFound('Session');
      const [types, rows] = await db.batch([
        db.prepare('SELECT id, code, yearly_days FROM leave_types WHERE active = 1 ORDER BY id'),
        db
          .prepare(
            `SELECT s.id, s.name, s.designation,
                    (SELECT json_group_object(leave_type_id, n) FROM (
                       SELECT leave_type_id, SUM(units) AS n FROM leave_requests
                        WHERE staff_id = s.id AND session_id = ?2 AND status = 'approved' GROUP BY leave_type_id)) AS used
               FROM staff s WHERE s.active = 1 AND (?1 IS NULL OR s.branch_id = ?1) ${scope}
              ORDER BY s.name LIMIT ${LIMIT + 1}`,
          )
          .bind(branchId, sessionId),
      ]);
      const typeRows = types!.results as { id: number; code: string; yearly_days: number }[];
      const columns = [col('name', 'Name'), col('designation', 'Post')];
      for (const t of typeRows) {
        columns.push(col(`used_${t.id}`, `${t.code} taken`, 'number'));
        if (t.yearly_days > 0) columns.push(col(`left_${t.id}`, `${t.code} left`, 'number'));
      }
      return done(
        session.name,
        columns,
        (rows!.results as { name: string; designation: string; used: string | null }[]).map((r) => {
          const used = JSON.parse(r.used ?? '{}') as Record<string, number>;
          const row: Row = { name: r.name, designation: r.designation };
          for (const t of typeRows) {
            const u = used[String(t.id)] ?? 0;
            row[`used_${t.id}`] = u / 2;
            if (t.yearly_days > 0) row[`left_${t.id}`] = Math.max(0, t.yearly_days * 2 - u) / 2;
          }
          return row;
        }),
      );
    }
    case 'salary': {
      const { results } = await db
        .prepare(
          `SELECT s.name, s.designation, b.name AS branch, p.monthly_salary, p.unpaid_units / 2.0 AS unpaid_days,
                  p.deduction, p.advance_recovered, p.other_deduction, p.bonus, p.net, p.paid_date, p.mode,
                  p.reference, p.paid_by_name AS paid_by
             FROM salary_slips p JOIN staff s ON s.id = p.staff_id JOIN branches b ON b.id = p.branch_id
            WHERE p.month = ?2 AND p.cancelled_at IS NULL AND (?1 IS NULL OR p.branch_id = ?1) ${scopeSql(user, 'p.branch_id')}
            ORDER BY b.id, s.name LIMIT ${LIMIT + 1}`,
        )
        .bind(branchId, month)
        .all<Row>();
      return done(
        month,
        [
          col('name', 'Name'),
          col('designation', 'Post'),
          col('branch', 'School'),
          col('monthly_salary', 'Salary', 'money'),
          col('unpaid_days', 'Unpaid days', 'number'),
          col('deduction', 'Cut for unpaid days', 'money'),
          col('advance_recovered', 'Advance taken back', 'money'),
          col('other_deduction', 'Other deduction', 'money'),
          col('bonus', 'Extra', 'money'),
          col('net', 'Paid', 'money'),
          col('paid_date', 'Paid on', 'date'),
          col('mode', 'Mode'),
          col('reference', 'Reference'),
          col('paid_by', 'Paid by'),
        ],
        results,
      );
    }
    case 'advances': {
      const { results } = await db
        .prepare(
          `SELECT s.name, s.designation,
                  (SELECT COALESCE(SUM(amount), 0) FROM salary_advances WHERE staff_id = s.id AND cancelled_at IS NULL) AS given,
                  ${advanceDueSql} AS due
             FROM staff s WHERE (?1 IS NULL OR s.branch_id = ?1) ${scope}
              AND EXISTS (SELECT 1 FROM salary_advances WHERE staff_id = s.id AND cancelled_at IS NULL)
            ORDER BY due DESC, s.name LIMIT ${LIMIT + 1}`,
        )
        .bind(branchId)
        .all<Row>();
      return done(
        'as of today',
        [
          col('name', 'Name'),
          col('designation', 'Post'),
          col('given', 'Advances given', 'money'),
          col('due', 'Still to take back', 'money'),
        ],
        results,
      );
    }
  }
}
