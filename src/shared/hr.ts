// Staff attendance, leave and salary: shared types and the pure rules for them.
// Days are counted in half-days ("units": 2 = a full day, 1 = half a day), so nothing is a
// fraction. Money is whole rupees.

import { addDays } from './dates';
import type { ReportDef } from './reports';

export const ATTENDANCE_STATUSES = ['present', 'absent', 'half', 'leave', 'half_leave'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
/** What the office can mark by hand. Leave days are written by an approved leave request. */
export const MARKABLE_STATUSES = ['present', 'absent', 'half'] as const;
export type MarkableStatus = (typeof MARKABLE_STATUSES)[number];

export const ATTENDANCE_LABELS: Record<AttendanceStatus, string> = {
  present: 'Present',
  absent: 'Absent',
  half: 'Half day',
  leave: 'On leave',
  half_leave: 'Half-day leave',
};
/** One letter for the monthly register, like the paper one. */
export const ATTENDANCE_LETTERS: Record<AttendanceStatus, string> = {
  present: 'P',
  absent: 'A',
  half: 'H',
  leave: 'L',
  half_leave: 'HL',
};

export const LEAVE_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

/** Sunday is the weekly day off. */
export const isSunday = (date: string): boolean => new Date(`${date}T00:00:00Z`).getUTCDay() === 0;

/** Every date from `from` to `to`, both included. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The working days in a range: not a Sunday and not one of the school's holidays. */
export function workingDays(from: string, to: string, holidays: ReadonlySet<string>): string[] {
  return datesBetween(from, to).filter((d) => !isSunday(d) && !holidays.has(d));
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export const monthStart = (month: string): string => `${month}-01`;
export const monthEnd = (month: string): string =>
  `${month}-${String(daysInMonth(month)).padStart(2, '0')}`;
export const isValidMonth = (value: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

/** Half-day units a leave request uses: 2 for each working day, or 1 for a half day. */
export function leaveUnits(
  from: string,
  to: string,
  halfDay: boolean,
  holidays: ReadonlySet<string>,
): number {
  const days = workingDays(from, to, holidays).length;
  return halfDay ? Math.min(1, days) : days * 2;
}

/** "3", "2.5": half-day units shown as days. */
export const unitsAsDays = (units: number): string =>
  units % 2 === 0 ? String(units / 2) : `${Math.floor(units / 2)}.5`;

/**
 * Unpaid half-day units of one attendance mark: a day absent is 2, a half day is 1, a day on
 * unpaid leave is 2 (1 for a half day of it). Present and paid leave cost nothing.
 */
export function unpaidUnits(status: AttendanceStatus, leaveIsPaid: boolean): number {
  switch (status) {
    case 'absent':
      return 2;
    case 'half':
      return 1;
    case 'leave':
      return leaveIsPaid ? 0 : 2;
    case 'half_leave':
      return leaveIsPaid ? 0 : 1;
    case 'present':
      return 0;
  }
}

/**
 * Unpaid half-day units for the part of a month before a person joined: nothing if they joined
 * earlier, the whole month if they joined later, and the days before the joining date otherwise.
 */
export function unitsBeforeJoining(joiningDate: string | null, month: string): number {
  if (!joiningDate || joiningDate <= monthStart(month)) return 0;
  if (joiningDate > monthEnd(month)) return daysInMonth(month) * 2;
  return (Number(joiningDate.slice(8, 10)) - 1) * 2;
}

export interface SalaryInput {
  monthly: number;
  /** Days in that calendar month (28 to 31). */
  days: number;
  unpaid_units: number;
  advance_recovered: number;
  other_deduction: number;
  bonus: number;
}
export interface SalaryResult {
  /** Cut for unpaid days: monthly salary ÷ days in the month, for each unpaid day. */
  deduction: number;
  net: number;
}

/**
 * A month's pay. The cut for unpaid days is the salary for one day (monthly ÷ days in the
 * month) times the unpaid days, rounded to the nearest rupee and never more than the salary.
 */
export function salaryFor(input: SalaryInput): SalaryResult {
  const perUnit = input.monthly / (input.days * 2);
  const deduction = Math.min(input.monthly, Math.round(perUnit * input.unpaid_units));
  const net =
    input.monthly - deduction - input.advance_recovered - input.other_deduction + input.bonus;
  return { deduction, net };
}

// ── API shapes ──────────────────────────────────────────────────────────────

export interface Holiday {
  id: number;
  branch_id: number;
  date: string;
  name: string;
}
export interface AttendanceDay {
  date: string;
  branch_id: number;
  /** Set when the day is a Sunday or a holiday: nobody needs marking. */
  day_off: string | null;
  rows: {
    staff_id: number;
    name: string;
    designation: string;
    status: AttendanceStatus | null;
    /** The leave type's name when the day is covered by approved leave. */
    leave: string | null;
    /** Checked in and out on the app (ISO times), if they did. */
    in_at: string | null;
    out_at: string | null;
  }[];
}

/** "8:05 am" in India time, from an ISO time. */
export function istTime(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso)
    .toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
    .toLowerCase();
}

/** A staff member's own page: today, the month day by day, holidays, and their payslips. */
export interface MyDay {
  date: string;
  day_off: string | null;
  status: AttendanceStatus | null;
  leave: string | null;
  in_at: string | null;
  out_at: string | null;
}
export interface MyAttendance {
  staff: { id: number; name: string; branch_id: number; joining_date: string | null };
  today: MyDay;
  month: string;
  days: MyDay[];
  holidays: { date: string; name: string }[];
}
export interface MySlipRow {
  id: number;
  month: string;
  net: number;
  paid_date: string;
  cancelled_at: string | null;
}
export interface LeaveType {
  id: number;
  code: string;
  name: string;
  /** Days allowed in a session (April to March); 0 = no limit. */
  yearly_days: number;
  paid: number;
  active: number;
}
export interface LeaveRequest {
  id: number;
  staff_id: number;
  staff_name: string;
  branch_id: number;
  leave_type_id: number;
  leave_type: string;
  paid: number;
  from_date: string;
  to_date: string;
  half_day: number;
  units: number;
  reason: string;
  status: LeaveStatus;
  created_by_name: string;
  created_at: string;
  decided_by_name: string | null;
  decision_note: string | null;
}
export interface LeaveBalance {
  staff_id: number;
  name: string;
  branch_id: number;
  types: { leave_type_id: number; code: string; quota_units: number; used_units: number }[];
}
export interface SalarySheetRow {
  staff_id: number;
  name: string;
  designation: string;
  branch_id: number;
  monthly: number;
  unpaid_units: number;
  /** Working days of the month with no attendance mark (they are not cut). */
  unmarked_days: number;
  deduction: number;
  advance_due: number;
  /** The month's payslip, if it has been paid. */
  slip: SalarySlip | null;
}
export interface SalarySlip {
  id: number;
  staff_id: number;
  staff_name: string;
  designation: string;
  branch_id: number;
  month: string;
  monthly_salary: number;
  days_in_month: number;
  unpaid_units: number;
  deduction: number;
  advance_recovered: number;
  other_deduction: number;
  bonus: number;
  net: number;
  paid_date: string;
  mode: string;
  reference: string;
  note: string;
  paid_by_name: string;
  cancelled_at: string | null;
  cancelled_by_name: string | null;
  cancel_reason: string | null;
}
export interface SalaryAdvance {
  id: number;
  staff_id: number;
  staff_name: string;
  branch_id: number;
  date: string;
  amount: number;
  note: string;
  given_by_name: string;
  cancelled_at: string | null;
  cancel_reason: string | null;
}

export const HR_REPORTS = [
  {
    id: 'register',
    name: 'Staff attendance register',
    description: 'The month as a grid, like the paper register: P, A, H (half day), L (leave).',
    filters: ['month', 'branch'],
    permission: 'hr.attendance',
  },
  {
    id: 'checkins',
    name: 'Check-in times',
    description: 'When each staff member checked in and out on the app, day by day.',
    filters: ['month', 'branch'],
    permission: 'hr.attendance',
  },
  {
    id: 'leave',
    name: 'Leave taken',
    description: 'Every leave entry in a period, with type, days, status and reason.',
    filters: ['dates', 'branch'],
    permission: 'hr.leave',
  },
  {
    id: 'balances',
    name: 'Leave balances',
    description: 'Leave taken and left for each staff member in the session.',
    filters: ['branch'],
    permission: 'hr.leave',
  },
  {
    id: 'salary',
    name: 'Salary register',
    description: 'Salary paid for a month: cuts, advances taken back and the amount paid.',
    filters: ['month', 'branch'],
    permission: 'hr.salary',
  },
  {
    id: 'advances',
    name: 'Salary advances',
    description: 'Advances given to each staff member and what is still to be taken back.',
    filters: ['branch'],
    permission: 'hr.salary',
  },
] as const satisfies readonly (ReportDef & { permission: string })[];
