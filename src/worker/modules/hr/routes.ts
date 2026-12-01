import { Hono } from 'hono';
import { isValidDate, todayIST } from '../../../shared/dates';
import { formatINR } from '../../../shared/format';
import { MODE_LABELS } from '../../../shared/fees';
import {
  datesBetween,
  daysInMonth,
  istTime,
  isSunday,
  isValidMonth,
  leaveUnits,
  salaryFor,
  unitsAsDays,
  unitsBeforeJoining,
  monthEnd,
  monthStart,
  workingDays,
  type AttendanceDay,
  type AttendanceStatus,
  type MyAttendance,
  type MyDay,
  type MySlipRow,
  type Holiday,
  type LeaveBalance,
  type LeaveRequest,
  type LeaveType,
  type SalaryAdvance,
  type SalarySheetRow,
  type SalarySlip,
} from '../../../shared/hr';
import { audit } from '../../core/audit';
import { assertBranch, branchScope, requirePermission, scopeSql } from '../../core/auth';
import { AppError, intParam, notFound, parse } from '../../core/errors';
import type { AppEnv, Ctx } from '../../env';
import { staffOfUser } from '../../core/teachers';
import type { z } from 'zod';
import { runHrReport } from './reports';
import {
  advanceInput,
  attendanceInput,
  cancelInput,
  holidayInput,
  leaveDecisionInput,
  leaveRequestInput,
  leaveTypeInput,
  payInput,
  slipInput,
} from './schema';
import {
  advanceDueSql,
  assertMonthsOpen,
  holidaysOf,
  loadStaff,
  monthRange,
  dayOffName,
  sessionOf,
  SLIP_COLUMNS,
  unpaidUnitsSql,
} from './service';

export const routes = new Hono<AppEnv>();

/** The school a request is about: the one given, or the only one the person works in. */
function branchOf(c: Ctx, value: string | undefined): number {
  const user = c.get('user');
  const scope = branchScope(user);
  const id = Number(value) || (scope && scope.length === 1 ? scope[0]! : 0);
  if (!id) throw new AppError(400, 'Choose a school first.', { branch_id: 'Choose a school' });
  assertBranch(user, id);
  return id;
}

// ── Attendance ──────────────────────────────────────────────────────────────

routes.get('/attendance', requirePermission('hr.attendance'), async (c) => {
  const db = c.env.DB;
  const q = c.req.query();
  const branchId = branchOf(c, q.branch_id);
  const date = q.date && isValidDate(q.date) ? q.date : todayIST();
  const [holiday, rows] = await db.batch([
    db.prepare('SELECT name FROM holidays WHERE branch_id = ? AND date = ?').bind(branchId, date),
    db
      .prepare(
        `SELECT s.id AS staff_id, s.name, s.designation, a.status, lt.name AS leave, ci.in_at, ci.out_at
           FROM staff s
           LEFT JOIN staff_attendance a ON a.staff_id = s.id AND a.date = ?2
           LEFT JOIN staff_checkins ci ON ci.staff_id = s.id AND ci.date = ?2
           LEFT JOIN leave_requests lr ON lr.id = a.leave_request_id
           LEFT JOIN leave_types lt ON lt.id = lr.leave_type_id
          WHERE s.branch_id = ?1 AND (s.active = 1 OR a.id IS NOT NULL)
            AND (s.joining_date IS NULL OR s.joining_date <= ?2)
          ORDER BY s.name`,
      )
      .bind(branchId, date),
  ]);
  const holidayName = (holiday!.results[0] as { name: string } | undefined)?.name;
  return c.json<AttendanceDay>({
    date,
    branch_id: branchId,
    day_off: holidayName ?? (isSunday(date) ? 'Sunday' : null),
    rows: rows!.results as AttendanceDay['rows'],
  });
});

/** Marks a day for many people at once. Days covered by approved leave are left as they are. */
routes.put('/attendance', requirePermission('hr.attendance'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const input = parse(attendanceInput, await c.req.json());
  assertBranch(user, input.branch_id);
  if (input.date > todayIST())
    throw new AppError(400, 'Attendance cannot be marked for a day that has not come yet.', {
      date: 'In the future',
    });
  const holiday = await db
    .prepare('SELECT name FROM holidays WHERE branch_id = ? AND date = ?')
    .bind(input.branch_id, input.date)
    .first<{ name: string }>();
  if (holiday || isSunday(input.date))
    throw new AppError(
      400,
      `${holiday ? holiday.name : 'Sunday'} is a day off, so there is no attendance to mark.`,
    );
  // A paid month is closed only for marks that would change that person's pay: saving the day
  // again with the same marks, or marking someone present who had no mark, is always fine.
  const { results: saved_ } = await db
    .prepare(
      'SELECT staff_id, status FROM staff_attendance WHERE date = ?1 AND staff_id IN (SELECT value FROM json_each(?2))',
    )
    .bind(input.date, JSON.stringify(input.marks.map((m) => m.staff_id)))
    .all<{ staff_id: number; status: string }>();
  const before = new Map(saved_.map((r) => [r.staff_id, r.status]));
  await assertMonthsOpen(
    db,
    input.marks
      .filter((m) => (before.get(m.staff_id) ?? 'present') !== m.status)
      .map((m) => m.staff_id),
    input.date,
    input.date,
  );
  const now = new Date().toISOString();
  const [saved] = await db.batch([
    db
      .prepare(
        // Only staff of this school; a day on approved leave is never overwritten by hand.
        `INSERT INTO staff_attendance (staff_id, date, status, marked_by_name, updated_at)
         SELECT s.id, ?1, j.value->>'status', ?2, ?3
           FROM json_each(?4) j JOIN staff s ON s.id = j.value->>'staff_id' AND s.branch_id = ?5
            AND (s.joining_date IS NULL OR s.joining_date <= ?1)
          WHERE true
         ON CONFLICT (staff_id, date) DO UPDATE
            SET status = excluded.status, marked_by_name = excluded.marked_by_name, updated_at = excluded.updated_at
          WHERE staff_attendance.leave_request_id IS NULL`,
      )
      .bind(input.date, user.name, now, JSON.stringify(input.marks), input.branch_id),
    audit(c, {
      action: 'update',
      entity: 'staff_attendance',
      branch_id: input.branch_id,
      summary: `Marked staff attendance for ${input.date} (${input.marks.length} people)`,
    }),
  ]);
  return c.json({ ok: true, saved: saved!.meta.changes });
});

// ── Holidays ────────────────────────────────────────────────────────────────

routes.get('/holidays', requirePermission('hr.attendance'), async (c) => {
  const user = c.get('user');
  const year = /^\d{4}$/.test(c.req.query('year') ?? '') ? c.req.query('year')! : null;
  const { results } = await c.env.DB.prepare(
    `SELECT h.id, h.branch_id, h.date, h.name FROM holidays h
      WHERE (?1 IS NULL OR substr(h.date, 1, 4) = ?1) ${scopeSql(user, 'h.branch_id')}
      ORDER BY h.date DESC, h.branch_id LIMIT 500`,
  )
    .bind(year)
    .all<Holiday>();
  return c.json(results);
});

routes.post('/holidays', requirePermission('hr.attendance'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const input = parse(holidayInput, await c.req.json());
  for (const b of input.branch_ids) assertBranch(user, b);
  if (isSunday(input.date))
    throw new AppError(400, 'That date is a Sunday, which is already a day off.', {
      date: 'A Sunday',
    });
  const branches = JSON.stringify(input.branch_ids);
  await db.batch([
    db
      .prepare(
        `INSERT INTO holidays (branch_id, date, name, created_at)
         SELECT value, ?2, ?3, ?4 FROM json_each(?1) WHERE true
         ON CONFLICT (branch_id, date) DO UPDATE SET name = excluded.name`,
      )
      .bind(branches, input.date, input.name, new Date().toISOString()),
    // Leave that covers the new holiday no longer uses a day of leave on it (in months not yet
    // paid): a one-day leave on that date is cancelled, longer leave gets the day back.
    ...holidayLeaveStatements(db, branches, input.date),
    // Marks made by hand on that day no longer mean anything (nobody is absent on a holiday),
    // except where that month's salary is already paid.
    db
      .prepare(
        `DELETE FROM staff_attendance
          WHERE date = ?2 AND leave_request_id IS NULL
            AND staff_id IN (SELECT id FROM staff WHERE branch_id IN (SELECT value FROM json_each(?1)))
            AND NOT EXISTS (SELECT 1 FROM salary_slips p WHERE p.staff_id = staff_attendance.staff_id
                             AND p.month = substr(?2, 1, 7) AND p.cancelled_at IS NULL)`,
      )
      .bind(branches, input.date),
    audit(c, {
      action: 'create',
      entity: 'holiday',
      summary: `Added holiday ${input.name} on ${input.date}`,
      details: input,
    }),
  ]);
  return c.json({ ok: true });
});

function holidayLeaveStatements(
  db: D1Database,
  branches: string,
  date: string,
): D1PreparedStatement[] {
  const rows = `SELECT a.leave_request_id FROM staff_attendance a JOIN staff s ON s.id = a.staff_id
      WHERE a.date = ?2 AND a.leave_request_id IS NOT NULL
        AND s.branch_id IN (SELECT value FROM json_each(?1))
        AND NOT EXISTS (SELECT 1 FROM salary_slips p WHERE p.staff_id = a.staff_id
                         AND p.month = substr(?2, 1, 7) AND p.cancelled_at IS NULL)`;
  const cost = `(CASE WHEN half_day = 1 THEN 1 ELSE 2 END)`;
  return [
    db
      .prepare(
        `UPDATE leave_requests SET status = 'cancelled', decision_note = 'The day became a holiday'
          WHERE id IN (${rows}) AND units <= ${cost}`,
      )
      .bind(branches, date),
    db
      .prepare(
        `UPDATE leave_requests SET units = units - ${cost} WHERE id IN (${rows}) AND units > ${cost}`,
      )
      .bind(branches, date),
    db
      .prepare(`DELETE FROM staff_attendance WHERE date = ?2 AND leave_request_id IN (${rows})`)
      .bind(branches, date),
  ];
}

routes.delete('/holidays/:id', requirePermission('hr.attendance'), async (c) => {
  const db = c.env.DB;
  const id = intParam(c.req.param('id'), 'Holiday');
  const row = await db.prepare('SELECT * FROM holidays WHERE id = ?').bind(id).first<Holiday>();
  if (!row) throw notFound('Holiday');
  assertBranch(c.get('user'), row.branch_id);
  await db.batch([
    db.prepare('DELETE FROM holidays WHERE id = ?').bind(id),
    audit(c, {
      action: 'delete',
      entity: 'holiday',
      entity_id: id,
      branch_id: row.branch_id,
      summary: `Removed holiday ${row.name} on ${row.date}`,
    }),
  ]);
  return c.json({ ok: true });
});

// ── Leave ───────────────────────────────────────────────────────────────────

routes.get('/leave/types', requirePermission('hr.leave'), async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, code, name, yearly_days, paid, active FROM leave_types ORDER BY id',
  ).all<LeaveType>();
  return c.json(results);
});

async function saveLeaveType(c: Ctx, id: number | null) {
  const db = c.env.DB;
  const input = parse(leaveTypeInput, await c.req.json());
  if (id !== null && !(await db.prepare('SELECT 1 FROM leave_types WHERE id = ?').bind(id).first()))
    throw notFound('Leave type');
  const values = [
    input.code,
    input.name,
    input.yearly_days,
    input.paid ? 1 : 0,
    input.active ? 1 : 0,
  ];
  try {
    const [res] = await db.batch([
      id === null
        ? db
            .prepare(
              'INSERT INTO leave_types (code, name, yearly_days, paid, active) VALUES (?, ?, ?, ?, ?)',
            )
            .bind(...values)
        : db
            .prepare(
              'UPDATE leave_types SET code = ?, name = ?, yearly_days = ?, paid = ?, active = ? WHERE id = ?',
            )
            .bind(...values, id),
      audit(c, {
        action: id === null ? 'create' : 'update',
        entity: 'leave_type',
        entity_id: id ?? 'last',
        summary: `${id === null ? 'Added' : 'Changed'} leave type ${input.name} (${input.code}): ${input.yearly_days || 'no limit of'} days a year, ${input.paid ? 'paid' : 'unpaid'}`,
      }),
    ]);
    if (!res!.meta.changes) throw notFound('Leave type');
  } catch (e) {
    if (e instanceof Error && /UNIQUE/i.test(e.message))
      throw new AppError(409, `Short code ${input.code} is already used by another leave type.`, {
        code: 'Already used',
      });
    throw e;
  }
  return c.json({ ok: true });
}
routes.post('/leave/types', requirePermission('hr.settings'), (c) => saveLeaveType(c, null));
routes.put('/leave/types/:id', requirePermission('hr.settings'), (c) =>
  saveLeaveType(c, intParam(c.req.param('id'), 'Leave type')),
);

const REQUEST_SELECT = `SELECT r.id, r.staff_id, s.name AS staff_name, s.branch_id, r.leave_type_id, lt.name AS leave_type,
  r.paid, r.from_date, r.to_date, r.half_day, r.units, r.reason, r.status, r.created_by_name, r.created_at,
  r.decided_by_name, r.decision_note
  FROM leave_requests r JOIN staff s ON s.id = r.staff_id JOIN leave_types lt ON lt.id = r.leave_type_id`;

routes.get('/leave/requests', requirePermission('hr.leave'), async (c) => {
  const user = c.get('user');
  const q = c.req.query();
  const status = ['pending', 'approved', 'rejected', 'cancelled'].includes(q.status ?? '')
    ? q.status!
    : null;
  const { results } = await c.env.DB.prepare(
    `${REQUEST_SELECT}
      WHERE (?1 IS NULL OR r.status = ?1) AND (?2 IS NULL OR r.session_id = ?2)
        AND (?3 IS NULL OR s.branch_id = ?3) AND (?4 IS NULL OR r.staff_id = ?4)
        ${scopeSql(user, 's.branch_id')}
      ORDER BY r.status = 'pending' DESC, r.from_date DESC, r.id DESC LIMIT 300`,
  )
    .bind(
      status,
      Number(q.session_id) || null,
      Number(q.branch_id) || null,
      Number(q.staff_id) || null,
    )
    .all<LeaveRequest>();
  return c.json(results);
});

/** Statements that approve a request and write its days into the attendance register. */
function approveStatements(
  c: Ctx,
  request: { id: number; staff_id: number; half_day: number },
  days: string[],
  note: string,
): D1PreparedStatement[] {
  const db = c.env.DB;
  const user = c.get('user');
  const now = new Date().toISOString();
  const approved = `(SELECT status FROM leave_requests WHERE id = ?1) = 'approved'`;
  return [
    db
      .prepare(
        `UPDATE leave_requests SET status = 'approved', decided_by_name = ?2, decided_at = ?3, decision_note = ?4,
                units = MAX(1, ?5)
          WHERE id = ?1 AND status = 'pending'`,
      )
      // Holidays may have been added since the leave was entered: count the days again.
      .bind(request.id, user.name, now, note, request.half_day ? 1 : days.length * 2),
    // The leave replaces whatever was marked by hand on those days.
    db
      .prepare(
        `DELETE FROM staff_attendance WHERE staff_id = ?2 AND date IN (SELECT value FROM json_each(?3)) AND ${approved}`,
      )
      .bind(request.id, request.staff_id, JSON.stringify(days)),
    db
      .prepare(
        `INSERT INTO staff_attendance (staff_id, date, status, leave_request_id, marked_by_name, updated_at)
         SELECT ?2, value, ?4, ?1, ?5, ?6 FROM json_each(?3) WHERE ${approved}`,
      )
      .bind(
        request.id,
        request.staff_id,
        JSON.stringify(days),
        request.half_day ? 'half_leave' : 'leave',
        user.name,
        now,
      ),
  ];
}

routes.post('/leave/requests', requirePermission('hr.leave'), async (c) =>
  addLeave(c, parse(leaveRequestInput, await c.req.json())),
);

async function addLeave(c: Ctx, input: z.output<typeof leaveRequestInput>) {
  const db = c.env.DB;
  const user = c.get('user');
  const staff = await loadStaff(c, input.staff_id);
  if (input.from_date > input.to_date)
    throw new AppError(400, 'The "from" date is after the "to" date. Swap them.', {
      to_date: 'Before the start',
    });
  if (input.half_day && input.from_date !== input.to_date)
    throw new AppError(400, 'A half day of leave is for one date only.', {
      half_day: 'One date only',
    });
  const [session, endSession, type] = await Promise.all([
    sessionOf(db, input.from_date),
    sessionOf(db, input.to_date),
    db
      .prepare('SELECT id, code, name, yearly_days, paid, active FROM leave_types WHERE id = ?')
      .bind(input.leave_type_id)
      .first<LeaveType>(),
  ]);
  if (!type || !type.active)
    throw new AppError(400, 'Choose a leave type.', { leave_type_id: 'Choose' });
  if (!session || !endSession || session.id !== endSession.id)
    throw new AppError(
      400,
      'The leave must fall inside one session (April to March). Enter leave that crosses 31 March as two entries.',
      { to_date: 'Crosses sessions' },
    );
  const holidays = await holidaysOf(db, staff.branch_id, input.from_date, input.to_date);
  const days = workingDays(input.from_date, input.to_date, new Set(holidays.keys()));
  const units = leaveUnits(
    input.from_date,
    input.to_date,
    input.half_day,
    new Set(holidays.keys()),
  );
  if (units === 0)
    throw new AppError(
      400,
      'There is no working day in these dates (only Sundays or holidays), so no leave is needed.',
      { from_date: 'No working day' },
    );
  const [overlap, used] = await db.batch([
    db
      .prepare(
        `SELECT from_date, to_date FROM leave_requests
          WHERE staff_id = ? AND status IN ('pending', 'approved') AND from_date <= ? AND to_date >= ? LIMIT 1`,
      )
      .bind(staff.id, input.to_date, input.from_date),
    db
      .prepare(
        `SELECT COALESCE(SUM(units), 0) AS n FROM leave_requests
          WHERE staff_id = ? AND leave_type_id = ? AND session_id = ? AND status IN ('pending', 'approved')`,
      )
      .bind(staff.id, type.id, session.id),
  ]);
  const clash = overlap!.results[0] as { from_date: string; to_date: string } | undefined;
  if (clash)
    throw new AppError(
      409,
      `${staff.name} already has leave from ${clash.from_date} to ${clash.to_date}. Cancel that one first, or choose other dates.`,
      { from_date: 'Already on leave' },
    );
  const usedUnits = (used!.results[0] as { n: number }).n;
  if (type.yearly_days > 0 && usedUnits + units > type.yearly_days * 2) {
    const left = Math.max(0, type.yearly_days * 2 - usedUnits);
    throw new AppError(
      400,
      `${staff.name} has ${unitsAsDays(left)} days of ${type.name} left in ${session.name}, and this needs ${unitsAsDays(units)}. Use another leave type for the rest, such as leave without pay.`,
      { leave_type_id: 'Not enough left' },
    );
  }
  if (input.approve) await assertMonthsOpen(db, [staff.id], input.from_date, input.to_date);
  const now = new Date().toISOString();
  const insert = db
    .prepare(
      `INSERT INTO leave_requests (staff_id, leave_type_id, session_id, from_date, to_date, half_day, units, reason, status, created_by_name, created_at, paid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    )
    .bind(
      staff.id,
      type.id,
      session.id,
      input.from_date,
      input.to_date,
      input.half_day ? 1 : 0,
      units,
      input.reason,
      user.name,
      now,
      type.paid,
    );
  const log = audit(c, {
    action: 'create',
    entity: 'leave_request',
    entity_id: 'last',
    branch_id: staff.branch_id,
    summary: `${input.approve ? 'Approved' : 'Entered'} ${unitsAsDays(units)} days of ${type.name} for ${staff.name}, ${input.from_date} to ${input.to_date}`,
  });
  const [res] = await db.batch([insert, log]);
  const id = res!.meta.last_row_id;
  if (input.approve)
    await db.batch(
      approveStatements(c, { id, staff_id: staff.id, half_day: input.half_day ? 1 : 0 }, days, ''),
    );
  return c.json({ ok: true, id });
}

// ── My leave (a teacher's own) ──────────────────────────────────────────────

async function myStaff(c: Ctx) {
  const staff = await staffOfUser(c.env.DB, c.get('user').id);
  if (!staff)
    throw new AppError(
      403,
      'Your login is not linked to a staff member. Ask the admin to link it under Logins.',
    );
  return staff;
}

/** The person's own leave: types, balance for the session, and every request. */
routes.get('/leave/mine', requirePermission('hr.leave.own'), async (c) => {
  const db = c.env.DB;
  const staff = await myStaff(c);
  const sessionId = Number(c.req.query('session_id')) || 0;
  const [types, requests, used] = await db.batch([
    db.prepare(
      'SELECT id, code, name, yearly_days, paid, active FROM leave_types WHERE active = 1 ORDER BY id',
    ),
    db
      .prepare(
        `${REQUEST_SELECT} WHERE r.staff_id = ? ORDER BY r.from_date DESC, r.id DESC LIMIT 100`,
      )
      .bind(staff.id),
    db
      .prepare(
        `SELECT leave_type_id, SUM(CASE WHEN status = 'approved' THEN units ELSE 0 END) AS n,
                SUM(CASE WHEN status = 'pending' THEN units ELSE 0 END) AS waiting
           FROM leave_requests
          WHERE staff_id = ? AND session_id = ? AND status IN ('approved', 'pending') GROUP BY leave_type_id`,
      )
      .bind(staff.id, sessionId),
  ]);
  const usedMap = new Map(
    (used!.results as { leave_type_id: number; n: number; waiting: number }[]).map((r) => [
      r.leave_type_id,
      r,
    ]),
  );
  const typeRows = types!.results as LeaveType[];
  return c.json({
    staff,
    types: typeRows,
    requests: requests!.results as LeaveRequest[],
    balance: typeRows.map((t) => ({
      leave_type_id: t.id,
      code: t.code,
      quota_units: t.yearly_days * 2,
      used_units: usedMap.get(t.id)?.n ?? 0,
      // Asked for and not answered yet: already counted against what is left.
      waiting_units: usedMap.get(t.id)?.waiting ?? 0,
    })),
  });
});

/** Asks for leave. It waits for the office (management or the admin) to approve it. */
routes.post('/leave/mine', requirePermission('hr.leave.own'), async (c) => {
  const staff = await myStaff(c);
  const body = (await c.req.json()) as Record<string, unknown>;
  return addLeave(c, parse(leaveRequestInput, { ...body, staff_id: staff.id, approve: false }));
});

/** Takes back one's own request while it is still waiting. */
routes.post('/leave/mine/:id/cancel', requirePermission('hr.leave.own'), async (c) => {
  const db = c.env.DB;
  const staff = await myStaff(c);
  const request = await loadRequest(c, intParam(c.req.param('id'), 'Leave request'));
  if (request.staff_id !== staff.id) throw notFound('Leave request');
  if (request.status !== 'pending')
    throw new AppError(
      409,
      `This leave is already ${request.status}. Ask the office to cancel approved leave.`,
    );
  await db.batch([
    db
      .prepare(
        `UPDATE leave_requests SET status = 'cancelled', decided_by_name = ?, decided_at = ?, decision_note = ?
          WHERE id = ? AND status = 'pending'`,
      )
      .bind(
        c.get('user').name,
        new Date().toISOString(),
        'Taken back by the staff member',
        request.id,
      ),
    audit(c, {
      action: 'cancel',
      entity: 'leave_request',
      entity_id: request.id,
      branch_id: request.branch_id,
      summary: `${staff.name} took back their leave request, ${request.from_date} to ${request.to_date}`,
    }),
  ]);
  return c.json({ ok: true });
});

async function loadRequest(c: Ctx, id: number): Promise<LeaveRequest> {
  const row = await c.env.DB.prepare(`${REQUEST_SELECT} WHERE r.id = ?`)
    .bind(id)
    .first<LeaveRequest>();
  if (!row) throw notFound('Leave request');
  assertBranch(c.get('user'), row.branch_id);
  return row;
}

routes.post('/leave/requests/:id/decide', requirePermission('hr.leave'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const input = parse(leaveDecisionInput, await c.req.json());
  const request = await loadRequest(c, intParam(c.req.param('id'), 'Leave request'));
  if (request.status !== 'pending')
    throw new AppError(409, `This leave is already ${request.status}.`);
  const log = audit(c, {
    action: 'update',
    entity: 'leave_request',
    entity_id: request.id,
    branch_id: request.branch_id,
    summary: `${input.approve ? 'Approved' : 'Rejected'} leave of ${request.staff_name}, ${request.from_date} to ${request.to_date}${input.note ? `: ${input.note}` : ''}`,
  });
  if (!input.approve) {
    await db.batch([
      db
        .prepare(
          `UPDATE leave_requests SET status = 'rejected', decided_by_name = ?, decided_at = ?, decision_note = ?
            WHERE id = ? AND status = 'pending'`,
        )
        .bind(user.name, new Date().toISOString(), input.note, request.id),
      log,
    ]);
    return c.json({ ok: true });
  }
  await assertMonthsOpen(db, [request.staff_id], request.from_date, request.to_date);
  const holidays = await holidaysOf(db, request.branch_id, request.from_date, request.to_date);
  const days = workingDays(request.from_date, request.to_date, new Set(holidays.keys()));
  await db.batch([...approveStatements(c, request, days, input.note), log]);
  return c.json({ ok: true });
});

/** Cancels pending or approved leave; an approved one gives its days back and clears the register. */
routes.post('/leave/requests/:id/cancel', requirePermission('hr.leave'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const input = parse(cancelInput, await c.req.json());
  const request = await loadRequest(c, intParam(c.req.param('id'), 'Leave request'));
  if (request.status !== 'pending' && request.status !== 'approved')
    throw new AppError(409, `This leave is already ${request.status}.`);
  if (request.status === 'approved')
    await assertMonthsOpen(db, [request.staff_id], request.from_date, request.to_date);
  await db.batch([
    db
      .prepare(
        `UPDATE leave_requests SET status = 'cancelled', decided_by_name = ?, decided_at = ?, decision_note = ?
          WHERE id = ? AND status IN ('pending', 'approved')`,
      )
      .bind(user.name, new Date().toISOString(), input.reason, request.id),
    db.prepare('DELETE FROM staff_attendance WHERE leave_request_id = ?').bind(request.id),
    audit(c, {
      action: 'cancel',
      entity: 'leave_request',
      entity_id: request.id,
      branch_id: request.branch_id,
      summary: `Cancelled leave of ${request.staff_name}, ${request.from_date} to ${request.to_date}: ${input.reason}`,
    }),
  ]);
  return c.json({ ok: true });
});

routes.get('/leave/balances', requirePermission('hr.leave'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const q = c.req.query();
  const sessionId = Number(q.session_id) || 0;
  const [staff, types, used] = await db.batch([
    db
      .prepare(
        `SELECT s.id AS staff_id, s.name, s.branch_id FROM staff s
          WHERE s.active = 1 AND (?1 IS NULL OR s.branch_id = ?1) ${scopeSql(user, 's.branch_id')} ORDER BY s.name LIMIT 500`,
      )
      .bind(Number(q.branch_id) || null),
    db.prepare('SELECT id, code, yearly_days FROM leave_types WHERE active = 1 ORDER BY id'),
    db
      .prepare(
        `SELECT staff_id, leave_type_id, SUM(units) AS n FROM leave_requests
          WHERE session_id = ? AND status = 'approved' GROUP BY staff_id, leave_type_id`,
      )
      .bind(sessionId),
  ]);
  const usedMap = new Map(
    (used!.results as { staff_id: number; leave_type_id: number; n: number }[]).map((r) => [
      `${r.staff_id}|${r.leave_type_id}`,
      r.n,
    ]),
  );
  const typeRows = types!.results as { id: number; code: string; yearly_days: number }[];
  return c.json<LeaveBalance[]>(
    (staff!.results as { staff_id: number; name: string; branch_id: number }[]).map((s) => ({
      ...s,
      types: typeRows.map((t) => ({
        leave_type_id: t.id,
        code: t.code,
        quota_units: t.yearly_days * 2,
        used_units: usedMap.get(`${s.staff_id}|${t.id}`) ?? 0,
      })),
    })),
  );
});

// ── Salary ──────────────────────────────────────────────────────────────────

routes.put('/salary/staff/:id', requirePermission('hr.salary'), async (c) => {
  const db = c.env.DB;
  const input = parse(payInput, await c.req.json());
  const staff = await loadStaff(c, intParam(c.req.param('id'), 'Staff member'));
  await db.batch([
    db
      .prepare(
        `INSERT INTO staff_pay (staff_id, monthly_salary, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (staff_id) DO UPDATE SET monthly_salary = excluded.monthly_salary, updated_at = excluded.updated_at`,
      )
      .bind(staff.id, input.monthly_salary, new Date().toISOString()),
    audit(c, {
      action: 'update',
      entity: 'staff_pay',
      entity_id: staff.id,
      branch_id: staff.branch_id,
      summary: `Set the monthly salary of ${staff.name} to ${formatINR(input.monthly_salary)}`,
    }),
  ]);
  return c.json({ ok: true });
});

interface SheetQueryRow {
  staff_id: number;
  name: string;
  designation: string;
  branch_id: number;
  monthly: number;
  unpaid_units: number;
  marked: number;
  advance_due: number;
  joining_date: string | null;
}

/** The salary position of staff for one month (one query). */
async function sheetRows(
  c: Ctx,
  month: string,
  filter: { branchId?: number | null; staffId?: number | null },
): Promise<SheetQueryRow[]> {
  const { from, to } = monthRange(month);
  const { results } = await c.env.DB.prepare(
    `SELECT s.id AS staff_id, s.name, s.designation, s.branch_id, s.joining_date,
            COALESCE(p.monthly_salary, 0) AS monthly,
            ${unpaidUnitsSql('?1', '?2')} AS unpaid_units,
            (SELECT COUNT(*) FROM staff_attendance a WHERE a.staff_id = s.id AND a.date BETWEEN ?1 AND MIN(?2, ?6)) AS marked,
            ${advanceDueSql} AS advance_due
       FROM staff s LEFT JOIN staff_pay p ON p.staff_id = s.id
      WHERE (?3 IS NULL OR s.branch_id = ?3) AND (?4 IS NULL OR s.id = ?4)
        AND (s.active = 1 OR ?4 IS NOT NULL OR EXISTS (SELECT 1 FROM salary_slips x WHERE x.staff_id = s.id AND x.month = ?5))
        ${scopeSql(c.get('user'), 's.branch_id')}
      ORDER BY s.name LIMIT 500`,
  )
    .bind(from, to, filter.branchId ?? null, filter.staffId ?? null, month, todayIST())
    .all<SheetQueryRow>();
  // The days of the month before the person joined are not paid.
  return results.map((r) => ({
    ...r,
    unpaid_units: r.unpaid_units + unitsBeforeJoining(r.joining_date, month),
  }));
}

routes.get('/salary/sheet', requirePermission('hr.salary'), async (c) => {
  const db = c.env.DB;
  const q = c.req.query();
  const today = todayIST();
  const month = q.month && isValidMonth(q.month) ? q.month : today.slice(0, 7);
  const branchId = Number(q.branch_id) || null;
  if (branchId) assertBranch(c.get('user'), branchId);
  const { from, to } = monthRange(month);
  const [rows, slips, holidays] = await Promise.all([
    sheetRows(c, month, { branchId }),
    db
      .prepare(
        `SELECT ${SLIP_COLUMNS} FROM salary_slips p JOIN staff s ON s.id = p.staff_id
          WHERE p.month = ? AND p.cancelled_at IS NULL`,
      )
      .bind(month)
      .all<SalarySlip>(),
    db
      .prepare('SELECT branch_id, date FROM holidays WHERE date BETWEEN ? AND ?')
      .bind(from, to)
      .all<{ branch_id: number; date: string }>(),
  ]);
  const slipOf = new Map(slips.results.map((s) => [s.staff_id, s]));
  const until = to < today ? to : today;
  const days = daysInMonth(month);
  return c.json<{ month: string; days: number; rows: SalarySheetRow[] }>({
    month,
    days,
    rows: rows.map((r) => {
      const off = new Set(
        holidays.results.filter((h) => h.branch_id === r.branch_id).map((h) => h.date),
      );
      const start = r.joining_date && r.joining_date > from ? r.joining_date : from;
      const expected = start <= until ? workingDays(start, until, off).length : 0;
      const slip = slipOf.get(r.staff_id) ?? null;
      return {
        staff_id: r.staff_id,
        name: r.name,
        designation: r.designation,
        branch_id: r.branch_id,
        monthly: r.monthly,
        unpaid_units: r.unpaid_units,
        unmarked_days: Math.max(0, expected - r.marked),
        deduction: salaryFor({
          monthly: r.monthly,
          days,
          unpaid_units: r.unpaid_units,
          advance_recovered: 0,
          other_deduction: 0,
          bonus: 0,
        }).deduction,
        advance_due: r.advance_due,
        slip,
      };
    }),
  });
});

/** Pays a month's salary. The server works the amounts out again from the register. */
routes.post('/salary/slips', requirePermission('hr.salary'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const input = parse(slipInput, await c.req.json());
  const staff = await loadStaff(c, input.staff_id);
  const today = todayIST();
  if (input.month > today.slice(0, 7))
    throw new AppError(400, 'Salary cannot be paid for a month that has not started.', {
      month: 'In the future',
    });
  if (input.paid_date > today)
    throw new AppError(400, 'The payment date cannot be in the future.', {
      paid_date: 'In the future',
    });
  const [row] = await sheetRows(c, input.month, { staffId: staff.id });
  if (row && row.joining_date && row.joining_date > monthRange(input.month).to)
    throw new AppError(
      400,
      `${staff.name} joined on ${row.joining_date}, after ${input.month}, so there is no salary for that month.`,
      { month: 'Before joining' },
    );
  if (!row || row.monthly <= 0)
    throw new AppError(
      400,
      `Set the monthly salary of ${staff.name} first (Salary → tap the name → Set salary).`,
    );
  if (input.advance_recovered > row.advance_due)
    throw new AppError(
      400,
      `${staff.name} owes ${formatINR(row.advance_due)} in advances. Enter ${formatINR(row.advance_due)} or less.`,
      { advance_recovered: 'More than owed' },
    );
  const days = daysInMonth(input.month);
  const pay = salaryFor({
    monthly: row.monthly,
    days,
    unpaid_units: row.unpaid_units,
    advance_recovered: input.advance_recovered,
    other_deduction: input.other_deduction,
    bonus: input.bonus,
  });
  if (pay.net < 0)
    throw new AppError(
      400,
      `The deductions are ${formatINR(-pay.net)} more than the salary. Reduce the advance taken back or the other deduction.`,
      { advance_recovered: 'Too much' },
    );
  if (input.mode !== 'cash' && pay.net > 0 && !input.reference)
    throw new AppError(
      400,
      `Enter the reference number for the ${MODE_LABELS[input.mode]} payment.`,
      { reference: 'Required' },
    );
  let res;
  try {
    [res] = await db.batch([
      db
        .prepare(
          `INSERT INTO salary_slips (staff_id, branch_id, month, monthly_salary, days_in_month, unpaid_units, deduction,
                  advance_recovered, other_deduction, bonus, net, paid_date, mode, reference, note, paid_by_name, created_at)
           -- The advance is checked again inside the insert, so two payslips saved at the same
           -- moment cannot both take back the same advance.
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17
            WHERE ?8 <= (SELECT COALESCE(SUM(amount), 0) FROM salary_advances WHERE staff_id = ?1 AND cancelled_at IS NULL)
                      - (SELECT COALESCE(SUM(advance_recovered), 0) FROM salary_slips WHERE staff_id = ?1 AND cancelled_at IS NULL)`,
        )
        .bind(
          staff.id,
          staff.branch_id,
          input.month,
          row.monthly,
          days,
          row.unpaid_units,
          pay.deduction,
          input.advance_recovered,
          input.other_deduction,
          input.bonus,
          pay.net,
          input.paid_date,
          input.mode,
          input.reference,
          input.note,
          user.name,
          new Date().toISOString(),
        ),
      audit(c, {
        action: 'create',
        entity: 'salary_slip',
        entity_id: 'last',
        branch_id: staff.branch_id,
        summary: `Paid salary of ${staff.name} for ${input.month}: ${formatINR(pay.net)}`,
      }),
    ]);
  } catch (e) {
    if (e instanceof Error && /UNIQUE/i.test(e.message))
      throw new AppError(
        409,
        `Salary for ${input.month} is already paid to ${staff.name}. Cancel that payslip first to pay it again.`,
      );
    throw e;
  }
  if (!res!.meta.changes)
    throw new AppError(
      409,
      'The advance owed changed just now, maybe from another screen. Reload the page and check before paying again.',
    );
  return c.json({ ok: true, id: res!.meta.last_row_id });
});

async function loadSlip(c: Ctx, id: number): Promise<SalarySlip> {
  const row = await c.env.DB.prepare(
    `SELECT ${SLIP_COLUMNS} FROM salary_slips p JOIN staff s ON s.id = p.staff_id WHERE p.id = ?`,
  )
    .bind(id)
    .first<SalarySlip>();
  if (!row) throw notFound('Payslip');
  assertBranch(c.get('user'), row.branch_id);
  return row;
}

// ── Me: check in and out, my attendance, holidays and payslips ──────────────

async function meStaff(c: Ctx) {
  const staff = await c.env.DB.prepare(
    'SELECT id, name, branch_id, joining_date FROM staff WHERE user_id = ? AND active = 1',
  )
    .bind(c.get('user').id)
    .first<{ id: number; name: string; branch_id: number; joining_date: string | null }>();
  if (!staff)
    throw new AppError(
      403,
      'Your login is not linked to a staff member. Ask the admin to link it under Logins.',
    );
  return staff;
}

/** Today, the month day by day (with check-in times) and the session's holidays. */
routes.get('/me', requirePermission('hr.me'), async (c) => {
  const db = c.env.DB;
  const staff = await meStaff(c);
  const today = todayIST();
  const month = isValidMonth(c.req.query('month') ?? '')
    ? c.req.query('month')!
    : today.slice(0, 7);
  const from = monthStart(month);
  const to = monthEnd(month) < today ? monthEnd(month) : today;
  // Holidays of the current session (April to March by default).
  const session = await db
    .prepare('SELECT start_year, start_month FROM academic_sessions WHERE is_current = 1')
    .first<{ start_year: number; start_month: number }>();
  const sy = session?.start_year ?? Number(today.slice(0, 4));
  const sm = session?.start_month ?? 1;
  const sessionFrom = `${sy}-${String(sm).padStart(2, '0')}-01`;
  const sessionTo = `${sm === 1 ? sy : sy + 1}-${String(sm === 1 ? 12 : sm - 1).padStart(2, '0')}-31`;
  const [marks, checkins, holidays] = await db.batch([
    db
      .prepare(
        `SELECT a.date, a.status, lt.name AS leave FROM staff_attendance a
           LEFT JOIN leave_requests lr ON lr.id = a.leave_request_id LEFT JOIN leave_types lt ON lt.id = lr.leave_type_id
          WHERE a.staff_id = ? AND a.date BETWEEN ? AND ?`,
      )
      .bind(staff.id, from, today),
    db
      .prepare(
        'SELECT date, in_at, out_at FROM staff_checkins WHERE staff_id = ? AND date BETWEEN ? AND ?',
      )
      .bind(staff.id, from, today),
    db
      .prepare(
        'SELECT date, name FROM holidays WHERE branch_id = ? AND date BETWEEN ? AND ? ORDER BY date',
      )
      .bind(staff.branch_id, sessionFrom, sessionTo),
  ]);
  const markOf = new Map(
    (marks!.results as { date: string; status: AttendanceStatus; leave: string | null }[]).map(
      (m) => [m.date, m],
    ),
  );
  const inOf = new Map(
    (checkins!.results as { date: string; in_at: string; out_at: string | null }[]).map((m) => [
      m.date,
      m,
    ]),
  );
  const holidayOf = new Map(
    (holidays!.results as { date: string; name: string }[]).map((h) => [h.date, h.name]),
  );
  const dayOf = (date: string): MyDay => ({
    date,
    day_off: holidayOf.get(date) ?? (isSunday(date) ? 'Sunday' : null),
    status: markOf.get(date)?.status ?? null,
    leave: markOf.get(date)?.leave ?? null,
    in_at: inOf.get(date)?.in_at ?? null,
    out_at: inOf.get(date)?.out_at ?? null,
  });
  return c.json<MyAttendance>({
    staff,
    today: dayOf(today),
    month,
    days: from <= to ? datesBetween(from, to).reverse().map(dayOf) : [],
    holidays: holidays!.results as MyAttendance['holidays'],
  });
});

/** Checks in for today. Also marks the day present if nobody has marked it yet. */
routes.post('/me/check-in', requirePermission('hr.me'), async (c) => {
  const db = c.env.DB;
  const staff = await meStaff(c);
  const today = todayIST();
  const off = await dayOffName(db, staff.branch_id, today);
  if (off) throw new AppError(400, `Today is a day off (${off}), so there is no need to check in.`);
  const [mark, already] = await db.batch([
    db
      .prepare('SELECT status FROM staff_attendance WHERE staff_id = ? AND date = ?')
      .bind(staff.id, today),
    db
      .prepare('SELECT in_at FROM staff_checkins WHERE staff_id = ? AND date = ?')
      .bind(staff.id, today),
  ]);
  const before = already!.results[0] as { in_at: string } | undefined;
  if (before) throw new AppError(409, `You already checked in today at ${istTime(before.in_at)}.`);
  const marked = (mark!.results[0] as { status: string } | undefined)?.status;
  if (marked === 'leave')
    throw new AppError(
      400,
      'You are on leave today. Ask the office if you have come in after all.',
    );
  if (marked === 'absent')
    throw new AppError(
      409,
      'The office has marked you absent today. Ask them to change it, then check in.',
    );
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        'INSERT INTO staff_checkins (staff_id, date, in_at) VALUES (?, ?, ?) ON CONFLICT (staff_id, date) DO NOTHING',
      )
      .bind(staff.id, today, now),
    // Present, unless the office or a leave already marked the day.
    db
      .prepare(
        `INSERT INTO staff_attendance (staff_id, date, status, marked_by_name, updated_at)
         VALUES (?, ?, 'present', ?, ?) ON CONFLICT (staff_id, date) DO NOTHING`,
      )
      .bind(staff.id, today, `${staff.name} (checked in)`, now),
  ]);
  return c.json({ ok: true, in_at: now });
});

/** Checks out for today, after checking in. */
routes.post('/me/check-out', requirePermission('hr.me'), async (c) => {
  const db = c.env.DB;
  const staff = await meStaff(c);
  const today = todayIST();
  const row = await db
    .prepare('SELECT in_at, out_at FROM staff_checkins WHERE staff_id = ? AND date = ?')
    .bind(staff.id, today)
    .first<{ in_at: string; out_at: string | null }>();
  if (!row) throw new AppError(400, 'Check in first. You have not checked in today.');
  if (row.out_at)
    throw new AppError(409, `You already checked out today at ${istTime(row.out_at)}.`);
  const now = new Date().toISOString();
  await db
    .prepare(
      'UPDATE staff_checkins SET out_at = ? WHERE staff_id = ? AND date = ? AND out_at IS NULL',
    )
    .bind(now, staff.id, today)
    .run();
  return c.json({ ok: true, out_at: now });
});

/** One's own payslips (cancelled ones too, marked). */
routes.get('/me/payslips', requirePermission('hr.me'), async (c) => {
  const staff = await meStaff(c);
  const { results } = await c.env.DB.prepare(
    'SELECT id, month, net, paid_date, cancelled_at FROM salary_slips WHERE staff_id = ? ORDER BY month DESC, id DESC LIMIT 60',
  )
    .bind(staff.id)
    .all<MySlipRow>();
  return c.json(results);
});

routes.get('/me/payslips/:id', requirePermission('hr.me'), async (c) => {
  const staff = await meStaff(c);
  const slip = await c.env.DB.prepare(
    `SELECT ${SLIP_COLUMNS} FROM salary_slips p JOIN staff s ON s.id = p.staff_id WHERE p.id = ? AND p.staff_id = ?`,
  )
    .bind(intParam(c.req.param('id'), 'Payslip'), staff.id)
    .first<SalarySlip>();
  if (!slip) throw notFound('Payslip');
  return c.json(slip);
});

routes.get('/salary/slips/:id', requirePermission('hr.salary'), async (c) =>
  c.json(await loadSlip(c, intParam(c.req.param('id'), 'Payslip'))),
);

/** Cancels a payslip with a reason. It stays on record; the month can then be paid again. */
routes.post('/salary/slips/:id/cancel', requirePermission('hr.salary'), async (c) => {
  const db = c.env.DB;
  const input = parse(cancelInput, await c.req.json());
  const slip = await loadSlip(c, intParam(c.req.param('id'), 'Payslip'));
  if (slip.cancelled_at) throw new AppError(409, 'This payslip is already cancelled.');
  await db.batch([
    db
      .prepare(
        'UPDATE salary_slips SET cancelled_at = ?, cancelled_by_name = ?, cancel_reason = ? WHERE id = ? AND cancelled_at IS NULL',
      )
      .bind(new Date().toISOString(), c.get('user').name, input.reason, slip.id),
    audit(c, {
      action: 'cancel',
      entity: 'salary_slip',
      entity_id: slip.id,
      branch_id: slip.branch_id,
      summary: `Cancelled payslip of ${slip.staff_name} for ${slip.month} (${formatINR(slip.net)}): ${input.reason}`,
    }),
  ]);
  return c.json({ ok: true });
});

routes.get('/salary/advances', requirePermission('hr.salary'), async (c) => {
  const q = c.req.query();
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.staff_id, s.name AS staff_name, s.branch_id, a.date, a.amount, a.note, a.given_by_name,
            a.cancelled_at, a.cancel_reason
       FROM salary_advances a JOIN staff s ON s.id = a.staff_id
      WHERE (?1 IS NULL OR a.staff_id = ?1) AND (?2 IS NULL OR s.branch_id = ?2) ${scopeSql(c.get('user'), 's.branch_id')}
      ORDER BY a.date DESC, a.id DESC LIMIT 300`,
  )
    .bind(Number(q.staff_id) || null, Number(q.branch_id) || null)
    .all<SalaryAdvance>();
  return c.json(results);
});

routes.post('/salary/advances', requirePermission('hr.salary'), async (c) => {
  const db = c.env.DB;
  const input = parse(advanceInput, await c.req.json());
  const staff = await loadStaff(c, input.staff_id);
  if (input.date > todayIST())
    throw new AppError(400, 'The date cannot be in the future.', { date: 'In the future' });
  const [res] = await db.batch([
    db
      .prepare(
        'INSERT INTO salary_advances (staff_id, date, amount, note, given_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(
        staff.id,
        input.date,
        input.amount,
        input.note,
        c.get('user').name,
        new Date().toISOString(),
      ),
    audit(c, {
      action: 'create',
      entity: 'salary_advance',
      entity_id: 'last',
      branch_id: staff.branch_id,
      summary: `Gave ${staff.name} an advance of ${formatINR(input.amount)}`,
    }),
  ]);
  return c.json({ ok: true, id: res!.meta.last_row_id });
});

routes.post('/salary/advances/:id/cancel', requirePermission('hr.salary'), async (c) => {
  const db = c.env.DB;
  const input = parse(cancelInput, await c.req.json());
  const id = intParam(c.req.param('id'), 'Advance');
  const row = await db
    .prepare(
      `SELECT a.id, a.amount, a.cancelled_at, s.id AS staff_id, s.name, s.branch_id, ${advanceDueSql} AS due
         FROM salary_advances a JOIN staff s ON s.id = a.staff_id WHERE a.id = ?`,
    )
    .bind(id)
    .first<{
      id: number;
      amount: number;
      cancelled_at: string | null;
      name: string;
      branch_id: number;
      due: number;
    }>();
  if (!row) throw notFound('Advance');
  assertBranch(c.get('user'), row.branch_id);
  if (row.cancelled_at) throw new AppError(409, 'This advance is already cancelled.');
  if (row.due < row.amount)
    throw new AppError(
      409,
      `Part of this advance has already been taken back from ${row.name}'s salary, so it cannot be cancelled. Cancel that payslip first.`,
    );
  await db.batch([
    db
      .prepare(
        `UPDATE salary_advances SET cancelled_at = ?1, cancelled_by_name = ?2, cancel_reason = ?3
          WHERE id = ?4 AND cancelled_at IS NULL
            AND amount <= (SELECT COALESCE(SUM(amount), 0) FROM salary_advances x WHERE x.staff_id = salary_advances.staff_id AND x.cancelled_at IS NULL)
                        - (SELECT COALESCE(SUM(advance_recovered), 0) FROM salary_slips p WHERE p.staff_id = salary_advances.staff_id AND p.cancelled_at IS NULL)`,
      )
      .bind(new Date().toISOString(), c.get('user').name, input.reason, id),
    audit(c, {
      action: 'cancel',
      entity: 'salary_advance',
      entity_id: id,
      branch_id: row.branch_id,
      summary: `Cancelled advance of ${formatINR(row.amount)} to ${row.name}: ${input.reason}`,
    }),
  ]);
  return c.json({ ok: true });
});

// ── Reports ─────────────────────────────────────────────────────────────────

routes.get('/reports/:name', async (c) =>
  c.json(await runHrReport(c, c.req.param('name'), c.req.query())),
);
