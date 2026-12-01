// Fee reminders: which round of reminders a day belongs to, and the message text.
// Reminders go out from the office's own phone through WhatsApp's free click-to-chat link,
// so there is no paid service and nothing secret to keep. See docs/modules/fees.md.

import { formatDate } from './dates';
import { LATE_FEE_AFTER_DAY, LATE_FEE_PER_DAY } from './fees';
import { formatINR } from './format';

export const REMINDER_STAGES = ['before', 'due', 'after'] as const;
export type ReminderStage = (typeof REMINDER_STAGES)[number];
export const STAGE_LABELS: Record<ReminderStage, string> = {
  before: '2 days before',
  due: 'Last day',
  after: 'Overdue',
};

export const CALL_OUTCOMES = ['will_pay', 'no_answer', 'busy', 'wrong_number', 'other'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const OUTCOME_LABELS: Record<CallOutcome, string> = {
  will_pay: 'Will pay',
  no_answer: 'No answer',
  busy: 'Busy, call later',
  wrong_number: 'Wrong number',
  other: 'Other',
};

export interface ReminderRound {
  /** The month whose fee this round is about (YYYY-MM). */
  month: string;
  stage: ReminderStage;
  /** The last day to pay without a late fee: the 20th of that month. */
  due_date: string;
  /**
   * True on the 1st to the 17th: the round is the previous month's overdue round, so only
   * students who still owe a past month are reminded (this month's fee is not due yet).
   */
  past_only: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The round a day belongs to. The fee is due by the 20th (after it the late fee starts):
 * 18th–19th "2 days before", 20th–21st "last day", 22nd to month end "overdue". From the 1st
 * to the 17th the previous month's overdue round carries on for anyone still owing.
 */
export function reminderRound(date: string, dueDay = LATE_FEE_AFTER_DAY): ReminderRound {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  if (day < dueDay - 2) {
    const py = month === 1 ? year - 1 : year;
    const pm = month === 1 ? 12 : month - 1;
    return {
      month: `${py}-${pad(pm)}`,
      stage: 'after',
      due_date: `${py}-${pad(pm)}-${pad(dueDay)}`,
      past_only: true,
    };
  }
  const stage: ReminderStage = day < dueDay ? 'before' : day < dueDay + 2 ? 'due' : 'after';
  return {
    month: `${year}-${pad(month)}`,
    stage,
    due_date: `${year}-${pad(month)}-${pad(dueDay)}`,
    past_only: false,
  };
}

/**
 * An Indian mobile number as WhatsApp wants it (91 and ten digits), or null when the number
 * cannot be a mobile: spaces, dashes, a leading 0, +91 or 91 are all accepted.
 */
export function whatsappNumber(phone: string): string | null {
  let digits = phone.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : null;
}

export const whatsappLink = (phone: string, text: string): string | null => {
  const number = whatsappNumber(phone);
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : null;
};

export interface ReminderMessage {
  stage: ReminderStage;
  school: string;
  branch: string;
  student: string;
  class_label: string;
  /** Fee due now, without the late fee. */
  amount: number;
  late_fee: number;
  due_date: string;
}

/** The WhatsApp message: Hindi first (most parents read it), then the same in English. */
export function reminderText(m: ReminderMessage): string {
  const amount = formatINR(m.amount);
  const due = formatDate(m.due_date);
  const who = `${m.student} (${m.class_label})`;
  const late = m.late_fee > 0 ? formatINR(m.late_fee) : '';
  const perDay = formatINR(LATE_FEE_PER_DAY);
  const lines: string[] = ['नमस्ते,'];
  if (m.stage === 'before') {
    lines.push(
      `${who} की फीस ${amount} ${due} तक जमा करनी है। इसके बाद ${perDay} प्रतिदिन विलंब शुल्क लगेगा।`,
      '',
      `Dear parent, the fee of ${amount} for ${who} is due by ${due}. A late fee of ${perDay} a day applies after that.`,
    );
  } else if (m.stage === 'due') {
    lines.push(
      `${who} की फीस ${amount} जमा करने की आज अंतिम तिथि (${due}) है। कल से ${perDay} प्रतिदिन विलंब शुल्क लगेगा।`,
      '',
      `Dear parent, today (${due}) is the last day to pay the fee of ${amount} for ${who}. From tomorrow a late fee of ${perDay} a day applies.`,
    );
  } else {
    lines.push(
      `${who} की फीस ${amount} बकाया है${late ? ` और विलंब शुल्क ${late} हो गया है (${perDay} प्रतिदिन बढ़ रहा है)` : ''}। कृपया शीघ्र विद्यालय कार्यालय में जमा करें।`,
      '',
      `Dear parent, the fee of ${amount} for ${who} is overdue${late ? `, and the late fee is ${late} so far (it grows by ${perDay} a day)` : ''}. Please pay at the school office soon.`,
    );
  }
  lines.push('', `${m.school}, ${m.branch}`);
  return lines.join('\n');
}

// ── API shapes ──────────────────────────────────────────────────────────────

export interface ReminderRow {
  enrolment_id: number;
  name: string;
  father_name: string;
  phone: string;
  phone2: string;
  branch_id: number;
  class_label: string;
  roll_no: number | null;
  overdue: number;
  late_fee: number;
  /** True when the student is to be reminded in this round (from the 1st to the 17th: owes a past month). */
  owing_now: number;
  /** Reminders already given in this round (newest first). */
  done: {
    channel: 'whatsapp' | 'call';
    outcome: string;
    promised_date: string | null;
    note: string;
    by_name: string;
    created_at: string;
  }[];
}
export interface ReminderList {
  date: string;
  round: ReminderRound;
  /** Students to remind in this round, and how many have been reminded so far. */
  total: number;
  reminded: number;
  page: number;
  page_size: number;
  rows: ReminderRow[];
}
