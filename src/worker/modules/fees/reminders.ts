import { Hono } from 'hono';
import { z } from 'zod';
import { isValidDate, todayIST } from '../../../shared/dates';
import { monthsStarted } from '../../../shared/fees';
import {
  CALL_OUTCOMES,
  reminderRound,
  type ReminderList,
  type ReminderRow,
} from '../../../shared/reminders';
import { assertBranch, requirePermission, scopeSql } from '../../core/auth';
import { assertSection, sectionLimit, sectionSql } from '../../core/teachers';
import { AppError, notFound, parse } from '../../core/errors';
import type { AppEnv } from '../../env';
import { lateFeesFor, positionSql, STUDENT_JOINS } from './service';

/** Fee reminders, mounted at /api/fees/reminders. */
export const reminders = new Hono<AppEnv>();

const PAGE_SIZE = 40;

const logInput = z
  .object({
    enrolment_id: z.number().int().positive(),
    channel: z.enum(['whatsapp', 'call']),
    outcome: z.enum(CALL_OUTCOMES).optional(),
    promised_date: z
      .string()
      .refine((v) => v === '' || isValidDate(v), 'Enter a real date')
      .nullish()
      .transform((v) => v || null),
    note: z.string().trim().max(200).default(''),
  })
  .refine((v) => v.channel !== 'call' || v.outcome, {
    message: 'Choose what the parent said',
    path: ['outcome'],
  });

async function sessionOf(db: D1Database, id: number) {
  const session = await db
    .prepare('SELECT id, start_year, start_month FROM academic_sessions WHERE id = ?')
    .bind(id)
    .first<{ id: number; start_year: number; start_month: number }>();
  if (!session) throw notFound('Session');
  return session;
}

/** Who to remind today, with what they owe and what has been done in this round. */
reminders.get('/', requirePermission('fees.remind'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const q = c.req.query();
  const session = await sessionOf(db, Number(q.session_id) || 0);
  const today = todayIST();
  const round = reminderRound(today);
  const branchId = Number(q.branch_id) || null;
  if (branchId) assertBranch(user, branchId);
  const page = Math.max(1, Number(q.page) || 1);
  // A class teacher sees their own class; the office sees the school (or one class).
  const limit = await sectionLimit(c, 'fees.remind', session.id);
  const sectionId = Number(q.section_id) || null;
  if (sectionId) assertSection(limit, sectionId);
  // everyone=1: the whole class, with those who owe nothing too (for the class teacher's list).
  const everyone = q.everyone === '1' && sectionId !== null;
  const months = monthsStarted(session, today);
  const pos = positionSql(months);
  // From the 1st to the 17th only a past month can be late: count the months before this one.
  const owing = round.past_only ? positionSql(months - 1).overdue : pos.overdue;
  const doneCount = `(SELECT COUNT(*) FROM fee_reminders r WHERE r.enrolment_id = e.id AND r.month = ?3 AND r.stage = ?4)`;
  const base = `WHERE e.session_id = ?1 AND (?2 IS NULL OR e.branch_id = ?2) AND e.status = 'studying'
    AND (?7 IS NULL OR e.section_id = ?7) ${scopeSql(user, 'e.branch_id')} ${sectionSql(limit, 'e.section_id')}`;
  const where = `${base} AND ${owing} > 0`;
  const args = [session.id, branchId, round.month, round.stage];
  const [rows, counts] = await db.batch([
    db
      .prepare(
        `SELECT e.id AS enrolment_id, s.name, s.father_name, s.phone, s.phone2, e.branch_id,
                cl.name || ' ' || sec.name AS class_label, e.roll_no, ${pos.overdue} AS overdue, ${doneCount} AS done_n,
                ${owing} > 0 AS owing_now
           ${STUDENT_JOINS} ${everyone ? base : where}
          ORDER BY ${everyone ? 'e.roll_no IS NULL, e.roll_no, s.name' : 'done_n > 0, overdue DESC, s.name'} LIMIT ?5 OFFSET ?6`,
      )
      .bind(...args, everyone ? 300 : PAGE_SIZE, everyone ? 0 : (page - 1) * PAGE_SIZE, sectionId),
    db
      .prepare(
        `SELECT COUNT(*) AS total, SUM(${doneCount} > 0) AS reminded ${STUDENT_JOINS} ${where}`,
      )
      .bind(...args, null, null, sectionId),
  ]);
  const found = rows!.results as (Omit<ReminderRow, 'late_fee' | 'done'> & { done_n: number })[];
  const ids = found.map((r) => r.enrolment_id);
  const [late, done] = await Promise.all([
    lateFeesFor(db, ids, today),
    ids.length
      ? db
          .prepare(
            `SELECT enrolment_id, channel, outcome, promised_date, note, by_name, created_at
               FROM fee_reminders WHERE month = ?1 AND stage = ?2
                AND enrolment_id IN (SELECT value FROM json_each(?3))
              ORDER BY id DESC`,
          )
          .bind(round.month, round.stage, JSON.stringify(ids))
          .all<ReminderRow['done'][number] & { enrolment_id: number }>()
      : Promise.resolve({ results: [] }),
  ]);
  const count = counts!.results[0] as { total: number; reminded: number | null } | undefined;
  return c.json<ReminderList>({
    date: today,
    round,
    total: count?.total ?? 0,
    reminded: count?.reminded ?? 0,
    page,
    page_size: PAGE_SIZE,
    rows: found.map((row) => {
      const { done_n, ...r } = row;
      void done_n;
      return {
        ...r,
        late_fee: late.get(r.enrolment_id)?.outstanding ?? 0,
        done: done.results
          .filter((d) => d.enrolment_id === r.enrolment_id)
          .map((d) => ({
            channel: d.channel,
            outcome: d.outcome,
            promised_date: d.promised_date,
            note: d.note,
            by_name: d.by_name,
            created_at: d.created_at,
          })),
      };
    }),
  });
});

/** Records a reminder just given: a WhatsApp message sent, or a call and what the parent said. */
reminders.post('/', requirePermission('fees.remind'), async (c) => {
  const db = c.env.DB;
  const user = c.get('user');
  const input = parse(logInput, await c.req.json());
  const today = todayIST();
  if (input.promised_date && input.promised_date < today)
    throw new AppError(400, 'The date the parent will pay cannot be in the past.', {
      promised_date: 'In the past',
    });
  const enrolment = await db
    .prepare(
      `SELECT e.id, e.branch_id, e.session_id, e.section_id, ses.start_year, ses.start_month
         FROM enrolments e JOIN academic_sessions ses ON ses.id = e.session_id WHERE e.id = ?`,
    )
    .bind(input.enrolment_id)
    .first<{
      id: number;
      branch_id: number;
      session_id: number;
      section_id: number;
      start_year: number;
      start_month: number;
    }>();
  if (!enrolment) throw notFound('Student');
  assertBranch(user, enrolment.branch_id);
  assertSection(await sectionLimit(c, 'fees.remind', enrolment.session_id), enrolment.section_id);
  const round = reminderRound(today);
  const months = monthsStarted(enrolment, today);
  const pos = positionSql(months);
  const owing = round.past_only ? positionSql(months - 1).overdue : pos.overdue;
  const owed = await db
    .prepare(`SELECT ${pos.overdue} AS overdue, ${owing} AS late ${STUDENT_JOINS} WHERE e.id = ?`)
    .bind(enrolment.id)
    .first<{ overdue: number; late: number }>();
  if (!owed || owed.late <= 0)
    throw new AppError(
      409,
      `Nothing is late for this student yet. This month's fee is due by ${round.due_date.slice(8)}th; reminders start on the 18th.`,
    );
  await db
    .prepare(
      `INSERT INTO fee_reminders (branch_id, session_id, enrolment_id, month, stage, channel, outcome,
         promised_date, note, amount, by_user_id, by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      enrolment.branch_id,
      enrolment.session_id,
      enrolment.id,
      round.month,
      round.stage,
      input.channel,
      input.channel === 'call' ? (input.outcome ?? '') : '',
      input.channel === 'call' && input.outcome === 'will_pay' ? input.promised_date : null,
      input.note,
      owed?.overdue ?? 0,
      user.id,
      user.name,
      new Date().toISOString(),
    )
    .run();
  return c.json({ ok: true });
});
