import { z } from 'zod';
import { isValidDate } from '../../../shared/dates';
import { PAYMENT_MODES } from '../../../shared/fees';
import { isValidMonth, MARKABLE_STATUSES } from '../../../shared/hr';

const id = z.number().int().positive();
const date = z.string().refine(isValidDate, 'Enter a real date');
const month = z.string().refine(isValidMonth, 'Choose a month');
const rupees = z
  .number()
  .int('Use whole rupees, no paise')
  .min(0, 'Amount cannot be less than 0')
  .max(10_000_000, 'Amount is too large');
const reason = (what: string) => z.string().trim().min(3, what).max(200);

export const attendanceInput = z.object({
  branch_id: id,
  date,
  marks: z
    .array(z.object({ staff_id: id, status: z.enum(MARKABLE_STATUSES) }))
    .min(1, 'Mark at least one person')
    .max(300),
});

export const holidayInput = z.object({
  branch_ids: z.array(id).min(1, 'Choose at least one school').max(50),
  date,
  name: z.string().trim().min(1, 'Enter the name of the holiday').max(60),
});

export const leaveTypeInput = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2,5}$/, 'Short code must be 2 to 5 letters'),
  name: z.string().trim().min(1, 'Enter the name').max(40),
  yearly_days: z.number().int().min(0).max(365),
  paid: z.boolean(),
  active: z.boolean().default(true),
});

export const leaveRequestInput = z.object({
  staff_id: id,
  leave_type_id: id,
  from_date: date,
  to_date: date,
  half_day: z.boolean().default(false),
  reason: z.string().trim().max(200).default(''),
  /** Approve straight away (the office usually enters leave that is already agreed). */
  approve: z.boolean().default(false),
});

export const leaveDecisionInput = z.object({
  approve: z.boolean(),
  note: z.string().trim().max(200).default(''),
});

export const cancelInput = z.object({ reason: reason('Write why it is being cancelled') });

export const payInput = z.object({ monthly_salary: rupees });

export const slipInput = z.object({
  staff_id: id,
  month,
  advance_recovered: rupees.default(0),
  other_deduction: rupees.default(0),
  bonus: rupees.default(0),
  paid_date: date,
  mode: z.enum(PAYMENT_MODES),
  reference: z.string().trim().max(60).default(''),
  note: z.string().trim().max(200).default(''),
});

export const advanceInput = z.object({
  staff_id: id,
  date,
  amount: rupees.min(1, 'Enter an amount more than 0'),
  note: z.string().trim().max(200).default(''),
});
