import { monthEnd, monthStart } from '../../../shared/hr';
import { assertBranch } from '../../core/auth';
import { AppError, notFound } from '../../core/errors';
import type { Ctx } from '../../env';

export interface StaffLite {
  id: number;
  name: string;
  designation: string;
  branch_id: number;
  active: number;
}

/** A staff member the signed-in person may work with (their school is checked). */
export async function loadStaff(c: Ctx, id: number): Promise<StaffLite> {
  const row = await c.env.DB.prepare(
    'SELECT id, name, designation, branch_id, active FROM staff WHERE id = ?',
  )
    .bind(id)
    .first<StaffLite>();
  if (!row) throw notFound('Staff member');
  assertBranch(c.get('user'), row.branch_id);
  return row;
}

/** The holidays of one school in a range of dates. */
export async function holidaysOf(
  db: D1Database,
  branchId: number,
  from: string,
  to: string,
): Promise<Map<string, string>> {
  const { results } = await db
    .prepare('SELECT date, name FROM holidays WHERE branch_id = ? AND date BETWEEN ? AND ?')
    .bind(branchId, from, to)
    .all<{ date: string; name: string }>();
  return new Map(results.map((r) => [r.date, r.name]));
}

/** The academic session a date falls in (leave is counted per session, April to March). */
export async function sessionOf(
  db: D1Database,
  date: string,
): Promise<{ id: number; name: string } | null> {
  const { results } = await db
    .prepare('SELECT id, name, start_year, start_month FROM academic_sessions')
    .all<{ id: number; name: string; start_year: number; start_month: number }>();
  for (const s of results) {
    const start = `${s.start_year}-${String(s.start_month).padStart(2, '0')}-01`;
    const endYear = s.start_month === 1 ? s.start_year : s.start_year + 1;
    const endMonth = s.start_month === 1 ? 12 : s.start_month - 1;
    const end = monthEnd(`${endYear}-${String(endMonth).padStart(2, '0')}`);
    if (date >= start && date <= end) return { id: s.id, name: s.name };
  }
  return null;
}

/**
 * Once a month's salary is paid, that month's attendance and leave are closed for that person:
 * changing them would no longer match the payslip. Cancel the payslip first.
 */
export async function assertMonthsOpen(
  db: D1Database,
  staffIds: number[],
  from: string,
  to: string,
): Promise<void> {
  if (staffIds.length === 0) return;
  const { results } = await db
    .prepare(
      `SELECT s.name, p.month FROM salary_slips p JOIN staff s ON s.id = p.staff_id
        WHERE p.cancelled_at IS NULL AND p.month BETWEEN ?1 AND ?2
          AND p.staff_id IN (SELECT value FROM json_each(?3)) LIMIT 3`,
    )
    .bind(from.slice(0, 7), to.slice(0, 7), JSON.stringify(staffIds))
    .all<{ name: string; month: string }>();
  if (results.length > 0) {
    const who = results.map((r) => `${r.name} (${r.month})`).join(', ');
    throw new AppError(
      409,
      `Salary is already paid for ${who}, so that month's attendance and leave cannot change. Cancel the payslip first.`,
    );
  }
}

/**
 * Unpaid half-day units of a staff member (alias s) between ?from and ?to: the same rule as
 * unpaidUnits() in src/shared/hr.ts, written in SQL. A test checks the two agree.
 */
export const unpaidUnitsSql = (from: string, to: string) => `(
  SELECT COALESCE(SUM(CASE a.status
           WHEN 'absent' THEN 2 WHEN 'half' THEN 1
           WHEN 'leave' THEN CASE WHEN COALESCE(lt.paid, 1) = 1 THEN 0 ELSE 2 END
           WHEN 'half_leave' THEN CASE WHEN COALESCE(lt.paid, 1) = 1 THEN 0 ELSE 1 END
           ELSE 0 END), 0)
    FROM staff_attendance a
    LEFT JOIN leave_requests lr ON lr.id = a.leave_request_id
    LEFT JOIN leave_types lt ON lt.id = lr.leave_type_id
   WHERE a.staff_id = s.id AND a.date BETWEEN ${from} AND ${to})`;

/** Advances given and not yet taken back from salary, for a staff member (alias s). */
export const advanceDueSql = `(
  (SELECT COALESCE(SUM(amount), 0) FROM salary_advances WHERE staff_id = s.id AND cancelled_at IS NULL)
  - (SELECT COALESCE(SUM(advance_recovered), 0) FROM salary_slips WHERE staff_id = s.id AND cancelled_at IS NULL))`;

export const SLIP_COLUMNS = `p.id, p.staff_id, s.name AS staff_name, s.designation, p.branch_id, p.month, p.monthly_salary,
  p.days_in_month, p.unpaid_units, p.deduction, p.advance_recovered, p.other_deduction, p.bonus, p.net,
  p.paid_date, p.mode, p.reference, p.note, p.paid_by_name, p.cancelled_at, p.cancelled_by_name, p.cancel_reason`;

export const monthRange = (month: string) => ({ from: monthStart(month), to: monthEnd(month) });

// ── For other modules (the timetable uses these to know who is away) ────────

/** The name of the day off, if a date is a Sunday or a holiday of the school. */
export async function dayOffName(
  db: D1Database,
  branchId: number,
  date: string,
): Promise<string | null> {
  const holiday = await db
    .prepare('SELECT name FROM holidays WHERE branch_id = ? AND date = ?')
    .bind(branchId, date)
    .first<{ name: string }>();
  if (holiday) return holiday.name;
  return new Date(`${date}T00:00:00Z`).getUTCDay() === 0 ? 'Sunday' : null;
}

/** Staff of a school who are absent or on leave on a date, with the reason in words. */
export async function staffAwayOn(
  db: D1Database,
  branchId: number,
  date: string,
): Promise<{ staff_id: number; reason: string }[]> {
  const { results } = await db
    .prepare(
      `SELECT a.staff_id,
              CASE a.status WHEN 'absent' THEN 'Absent' WHEN 'half' THEN 'Half day'
                   WHEN 'half_leave' THEN 'Half day: ' || COALESCE(lt.name, 'leave')
                   ELSE COALESCE(lt.name, 'On leave') END AS reason
         FROM staff_attendance a JOIN staff s ON s.id = a.staff_id AND s.branch_id = ?1
         LEFT JOIN leave_requests lr ON lr.id = a.leave_request_id
         LEFT JOIN leave_types lt ON lt.id = lr.leave_type_id
        WHERE a.date = ?2 AND a.status <> 'present'`,
    )
    .bind(branchId, date)
    .all<{ staff_id: number; reason: string }>();
  return results;
}
