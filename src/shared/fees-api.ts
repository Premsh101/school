import type { Allocation, FeeAmounts, FeePlan, FeePosition, LateFee, PaymentMode } from './fees';
import type { ReportDef } from './reports';

// Shapes of the fees API answers, shared by the Worker and the web app.

export interface FeeRateRow extends FeeAmounts {
  branch_id: number;
  class_id: number;
  admission_type: 'new' | 'old';
}

export interface ReceiptRow {
  id: number;
  receipt_no: string;
  date: string;
  /** Money received, late fee included. */
  amount: number;
  /** The part of `amount` that is a late fee. */
  late_fee: number;
  counter_discount: number;
  mode: PaymentMode;
  reference: string;
  note: string;
  collected_by_name: string;
  cancelled_at: string | null;
  cancelled_by_name: string | null;
  cancel_reason: string | null;
  /** What the receipt cleared, e.g. "Admission, April to June". Empty for cancelled receipts. */
  covers: string;
}

export interface FeeStudent {
  enrolment_id: number;
  student_id: number;
  admission_no: string;
  name: string;
  father_name: string;
  phone: string;
  phone2: string;
  branch_id: number;
  class_id: number;
  section_name: string;
  roll_no: number | null;
  admission_type: 'new' | 'old';
  status: 'studying' | 'left';
  /** Set when the registration was cancelled (the student is then also marked as left). */
  cancel_reason: string | null;
  /** The day the student joined this session (India date); months before it carry no late fee. */
  joined_on: string;
  session_id: number;
  session_name: string;
  start_year: number;
  start_month: number;
}

export interface StudentFeeDetail {
  student: FeeStudent;
  plan: FeePlan;
  discount_reason: string;
  /** The rate chart row for this student's class, or null if the chart has none. */
  rate: FeeAmounts | null;
  position: FeePosition;
  allocation: Allocation;
  due_at_admission: number;
  quick: { due_today: number; one_month: number; full: number };
  late_fee: LateFee;
  waivers: { id: number; amount: number; reason: string; by_name: string; at: string }[];
  /** The transport route chosen for the student, if any. */
  transport: { from: string; to: string } | null;
  /** Newest first, cancelled ones included. */
  receipts: ReceiptRow[];
}

export interface CollectRow {
  enrolment_id: number;
  student_id: number;
  name: string;
  father_name: string;
  phone: string;
  branch_id: number;
  class_id: number;
  section_name: string;
  roll_no: number | null;
  status: 'studying' | 'left';
  pending: number;
  overdue: number;
  /** Late fee owed now (0 for a student who has left). */
  late_fee: number;
}

export interface ReceiptDetail {
  receipt: ReceiptRow;
  student: FeeStudent;
  branch: { name: string; address: string; phone: string };
  school: { name: string; address: string; logo: string };
  /** The student's position now, after this receipt. */
  pending: number;
  overdue: number;
  /** Late fee still owed now. */
  late_fee: number;
}

export interface MoneySums {
  students: number;
  fee: number;
  discount: number;
  net: number;
  paid: number;
  counter_discount: number;
  pending: number;
  overdue: number;
}

export interface FeesDashboard {
  total: MoneySums;
  /** Students in the session who have no fees set up yet. */
  missing_fees: number;
  by_branch: (MoneySums & { branch_id: number })[];
  by_class: (MoneySums & { class_id: number })[];
  today: number;
  last_7_days: number;
  this_month: number;
  /**
   * One entry per month of the session: money collected in that month, and the fees falling
   * due that month for students still studying (one-time charges fall in the first month).
   */
  by_month: { year: number; month: number; amount: number; due: number }[];
  /** Collection in the chosen date range (filters: date range, class, payment mode). */
  range: {
    from: string;
    to: string;
    collected: number;
    receipts: number;
    /** The same number of days just before the range, or null if that is before the session. */
    previous_collected: number | null;
    days: { date: string; amount: number }[];
  };
  last_14_days: { date: string; amount: number }[];
  /** Payment modes within the chosen date range. */
  by_mode: { mode: PaymentMode; amount: number; receipts: number }[];
  largest_dues: (Omit<CollectRow, 'late_fee'> & { phone2: string })[];
  latest_receipts: {
    id: number;
    receipt_no: string;
    date: string;
    name: string;
    amount: number;
    mode: PaymentMode;
    cancelled: number;
  }[];
}

export type { ReportColumn, ReportColumnKind, ReportResult } from './reports';

export const REPORTS = [
  {
    id: 'collection',
    name: 'Collection register',
    description: 'Every receipt in a date range, with mode, reference and who collected it.',
    filters: ['dates', 'branch', 'class', 'mode'],
  },
  {
    id: 'daywise',
    name: 'Day-wise collection',
    description: 'Cash, UPI, bank and cheque totals for each day: the daily cash tally.',
    filters: ['dates', 'branch'],
  },
  {
    id: 'pending',
    name: 'Pending dues',
    description: 'Who owes how much, due today or for the whole year, with phone numbers.',
    filters: ['dates', 'basis', 'min', 'branch', 'class', 'section'],
  },
  {
    id: 'classpending',
    name: 'Class-wise pending list',
    description:
      'Every student of a class with what they owe: due today, pending for the year and late fee, with phone numbers.',
    filters: ['dates', 'branch', 'class', 'section'],
  },
  {
    id: 'register',
    name: 'Fee register',
    description: 'One line per student: fee, discount, paid, pending and overdue.',
    filters: ['dates', 'branch', 'class', 'section'],
  },
  {
    id: 'classwise',
    name: 'Class-wise summary',
    description: 'Fee totals for each class: to pay, collected, pending and overdue.',
    filters: ['dates', 'branch'],
  },
  {
    id: 'branchwise',
    name: 'School-wise summary',
    description: 'Fee totals for each school, side by side.',
    filters: ['dates'],
  },
  {
    id: 'discounts',
    name: 'Discounts given',
    description: 'Every discount by fee type with its reason, plus discounts given at the counter.',
    filters: ['dates', 'branch', 'class'],
  },
  {
    id: 'staff',
    name: 'Collected by staff',
    description: 'How much each person collected, split by payment mode.',
    filters: ['dates', 'branch'],
  },
  {
    id: 'cancelled',
    name: 'Cancelled receipts',
    description: 'Receipts that were cancelled, who cancelled them and why.',
    filters: ['dates', 'branch'],
  },
  {
    id: 'reminders',
    name: 'Fee reminders given',
    description:
      'WhatsApp messages sent and calls made about fees, with what each parent said and who reminded them.',
    filters: ['dates', 'branch', 'class'],
  },
] as const satisfies readonly ReportDef[];
export type ReportId = (typeof REPORTS)[number]['id'];
