import { Hono } from 'hono';
import { z } from 'zod';
import { isValidDate, todayIST } from '../../../shared/dates';
import type { ReportColumn, ReportResult } from '../../../shared/reports';
import {
  clashes,
  freeTeachers,
  isFree,
  resolveDay,
  teachersOf,
  TIMETABLE_REPORTS,
  weekdayOf,
  weeklyLoad,
  type ArrangementDay,
  type Entry,
  type Period,
  type Teacher,
  type TimetableGrid,
  type MyDayPeriod,
  type MyTimetableDay,
} from '../../../shared/timetable';
import { audit } from '../../core/audit';
import { assertBranch, assertCan, branchScope, requirePermission, scopeSql } from '../../core/auth';
import { AppError, intParam, notFound, parse } from '../../core/errors';
import type { AppEnv, Ctx } from '../../env';
import { staffOfUser } from '../../core/teachers';
import { dayOffName, staffAwayOn } from '../hr/service';

export const routes = new Hono<AppEnv>();

const id = z.number().int().positive();
const time = z
  .string()
  .trim()
  .regex(/^(|([01]\d|2[0-3]):[0-5]\d)$/, 'Write the time like 08:30');
const periodInput = z.object({
  branch_id: id,
  label: z.string().trim().min(1, 'Enter a name, for example I or Lunch').max(20),
  is_break: z.boolean().default(false),
  starts: time.default(''),
  ends: time.default(''),
});
const entryInput = z.object({
  branch_id: id,
  session_id: id,
  weekday: z.number().int().min(0).max(6),
  period_id: id,
  section_id: id,
  subject: z.string().trim().max(40).default(''),
  staff_id: id.nullable().default(null),
  staff2_id: id.nullable().default(null),
  /** On a weekday: drop that day's own cell, so the day follows "Every day" again. */
  reset: z.boolean().default(false),
  /** Save even though the teacher already has another class in that period (combined classes). */
  allow_clash: z.boolean().default(false),
});
const arrangementInput = z.object({
  branch_id: id,
  date: z.string().refine(isValidDate, 'Enter a real date'),
  period_id: id,
  section_id: id,
  absent_staff_id: id,
  substitute_staff_id: id.nullable(),
  note: z.string().trim().max(120).default(''),
});
const awayInput = z.object({
  branch_id: id,
  date: z.string().refine(isValidDate, 'Enter a real date'),
  staff_id: id,
});

function branchOf(c: Ctx, value: string | undefined): number {
  const user = c.get('user');
  const scope = branchScope(user);
  const branch = Number(value) || (scope && scope.length === 1 ? scope[0]! : 0);
  if (!branch) throw new AppError(400, 'Choose a school first.', { branch_id: 'Choose a school' });
  assertBranch(user, branch);
  return branch;
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];

/** The periods of a school. A school with none yet starts with I to IX and a break after IV. */
async function loadPeriods(db: D1Database, branchId: number): Promise<Period[]> {
  const read = () =>
    db
      .prepare(
        'SELECT id, branch_id, sort, label, is_break, starts, ends FROM tt_periods WHERE branch_id = ? ORDER BY sort, id',
      )
      .bind(branchId)
      .all<Period>();
  let { results } = await read();
  if (results.length === 0) {
    const rows = [
      ...ROMAN.slice(0, 4).map((label) => ({ label, is_break: 0 })),
      { label: 'Intermission', is_break: 1 },
      ...ROMAN.slice(4).map((label) => ({ label, is_break: 0 })),
    ].map((r, i) => ({ ...r, sort: (i + 1) * 10 }));
    await db
      .prepare(
        `INSERT INTO tt_periods (branch_id, sort, label, is_break)
         SELECT ?1, j.value->>'sort', j.value->>'label', j.value->>'is_break' FROM json_each(?2) j
          WHERE NOT EXISTS (SELECT 1 FROM tt_periods WHERE branch_id = ?1)`,
      )
      .bind(branchId, JSON.stringify(rows))
      .run();
    ({ results } = await read());
  }
  return results;
}

const ENTRY_COLUMNS = 'id, weekday, period_id, section_id, class_id, subject, staff_id, staff2_id';

async function loadEntries(db: D1Database, branchId: number, sessionId: number): Promise<Entry[]> {
  const { results } = await db
    .prepare(`SELECT ${ENTRY_COLUMNS} FROM tt_entries WHERE branch_id = ? AND session_id = ?`)
    .bind(branchId, sessionId)
    .all<Entry>();
  return results;
}

async function loadTeachers(db: D1Database, branchId: number): Promise<Teacher[]> {
  const { results } = await db
    .prepare(
      'SELECT id, name, is_teaching FROM staff WHERE branch_id = ? AND active = 1 ORDER BY name LIMIT 500',
    )
    .bind(branchId)
    .all<Teacher>();
  return results;
}

async function loadSections(db: D1Database, branchId: number) {
  const { results } = await db
    .prepare(
      `SELECT s.id AS section_id, s.class_id,
              cl.name || CASE WHEN (SELECT COUNT(*) FROM sections x WHERE x.branch_id = s.branch_id AND x.class_id = s.class_id AND x.active = 1) > 1
                              THEN ' ' || s.name ELSE '' END AS label
         FROM sections s JOIN classes cl ON cl.id = s.class_id
        WHERE s.branch_id = ? AND s.active = 1 ORDER BY cl.sort_order, s.name`,
    )
    .bind(branchId)
    .all<{ section_id: number; class_id: number; label: string }>();
  return results;
}

// ── Periods ─────────────────────────────────────────────────────────────────

routes.post('/periods', requirePermission('timetable.edit'), async (c) => {
  const db = c.env.DB;
  const input = parse(periodInput, await c.req.json());
  assertBranch(c.get('user'), input.branch_id);
  await loadPeriods(db, input.branch_id);
  await db
    .prepare(
      `INSERT INTO tt_periods (branch_id, sort, label, is_break, starts, ends)
       VALUES (?1, (SELECT COALESCE(MAX(sort), 0) + 10 FROM tt_periods WHERE branch_id = ?1), ?2, ?3, ?4, ?5)`,
    )
    .bind(input.branch_id, input.label, input.is_break ? 1 : 0, input.starts, input.ends)
    .run();
  await audit(c, {
    action: 'create',
    entity: 'timetable_period',
    branch_id: input.branch_id,
    summary: `Added period ${input.label}`,
  }).run();
  return c.json({ ok: true });
});

async function periodRow(c: Ctx): Promise<Period> {
  const row = await c.env.DB.prepare('SELECT * FROM tt_periods WHERE id = ?')
    .bind(intParam(c.req.param('id'), 'Period'))
    .first<Period>();
  if (!row) throw notFound('Period');
  assertBranch(c.get('user'), row.branch_id);
  return row;
}

routes.put('/periods/:id', requirePermission('timetable.edit'), async (c) => {
  const row = await periodRow(c);
  const body = (await c.req.json()) as { move?: unknown };
  const input = parse(periodInput, { ...body, branch_id: row.branch_id });
  // `move`: -1 = one place earlier, 1 = one place later.
  const move = body.move === -1 || body.move === 1 ? body.move : 0;
  const db = c.env.DB;
  if (input.is_break && !row.is_break) {
    const used = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM tt_entries WHERE period_id = ? AND (subject <> '' OR staff_id IS NOT NULL OR staff2_id IS NOT NULL)",
      )
      .bind(row.id)
      .first<{ n: number }>();
    if (used && used.n > 0)
      throw new AppError(
        409,
        `Period ${row.label} has classes in the timetable, so it cannot become a break. Clear its classes first.`,
      );
  }
  const statements = [
    db
      .prepare('UPDATE tt_periods SET label = ?, is_break = ?, starts = ?, ends = ? WHERE id = ?')
      .bind(input.label, input.is_break ? 1 : 0, input.starts, input.ends, row.id),
  ];
  if (move) {
    const all = await loadPeriods(db, row.branch_id);
    const at = all.findIndex((p) => p.id === row.id);
    const other = all[at + move];
    if (other) {
      statements.push(
        db.prepare('UPDATE tt_periods SET sort = ? WHERE id = ?').bind(other.sort, row.id),
        db.prepare('UPDATE tt_periods SET sort = ? WHERE id = ?').bind(row.sort, other.id),
      );
    }
  }
  statements.push(
    audit(c, {
      action: 'update',
      entity: 'timetable_period',
      entity_id: row.id,
      branch_id: row.branch_id,
      summary: `Changed period ${row.label}${input.label !== row.label ? ` to ${input.label}` : ''}`,
    }),
  );
  await db.batch(statements);
  return c.json({ ok: true });
});

routes.delete('/periods/:id', requirePermission('timetable.edit'), async (c) => {
  const row = await periodRow(c);
  const db = c.env.DB;
  const used = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM tt_entries WHERE period_id = ?1 AND (subject <> '' OR staff_id IS NOT NULL OR staff2_id IS NOT NULL))
            + (SELECT COUNT(*) FROM tt_arrangements WHERE period_id = ?1) AS n`,
    )
    .bind(row.id)
    .first<{ n: number }>();
  if (used && used.n > 0)
    throw new AppError(
      409,
      `Period ${row.label} is used in the timetable, so it cannot be removed. Clear its classes first, or rename it.`,
    );
  await db.batch([
    // Empty "free on this day" rows do not count as use and go with the period.
    db.prepare('DELETE FROM tt_entries WHERE period_id = ?').bind(row.id),
    db.prepare('DELETE FROM tt_periods WHERE id = ?').bind(row.id),
    audit(c, {
      action: 'delete',
      entity: 'timetable_period',
      entity_id: row.id,
      branch_id: row.branch_id,
      summary: `Removed period ${row.label}`,
    }),
  ]);
  return c.json({ ok: true });
});

// ── The timetable ───────────────────────────────────────────────────────────

routes.get('/grid', requirePermission('timetable.view'), async (c) => {
  const db = c.env.DB;
  const q = c.req.query();
  const branchId = branchOf(c, q.branch_id);
  const sessionId = Number(q.session_id) || 0;
  const [periods, entries, teachers, sections, subjects] = await Promise.all([
    loadPeriods(db, branchId),
    loadEntries(db, branchId, sessionId),
    loadTeachers(db, branchId),
    loadSections(db, branchId),
    db
      .prepare(
        `SELECT name FROM subjects WHERE active = 1
         UNION SELECT DISTINCT subject FROM tt_entries WHERE branch_id = ? AND subject <> '' ORDER BY 1 LIMIT 200`,
      )
      .bind(branchId)
      .all<{ name: string }>(),
  ]);
  return c.json<TimetableGrid>({
    branch_id: branchId,
    session_id: sessionId,
    periods,
    sections,
    entries,
    teachers,
    subjects: subjects.results.map((s) => s.name),
  });
});

/** Saves one cell. An empty cell is removed (or, on a weekday, kept as a free period that day). */
routes.put('/entries', requirePermission('timetable.edit'), async (c) => {
  const db = c.env.DB;
  const input = parse(entryInput, await c.req.json());
  assertBranch(c.get('user'), input.branch_id);
  const [period, section, session, staff] = await db.batch([
    db
      .prepare('SELECT label, is_break FROM tt_periods WHERE id = ? AND branch_id = ?')
      .bind(input.period_id, input.branch_id),
    db
      .prepare('SELECT class_id FROM sections WHERE id = ? AND branch_id = ?')
      .bind(input.section_id, input.branch_id),
    db.prepare('SELECT id FROM academic_sessions WHERE id = ?').bind(input.session_id),
    db
      .prepare('SELECT id, name FROM staff WHERE branch_id = ?1 AND active = 1 AND id IN (?2, ?3)')
      .bind(input.branch_id, input.staff_id ?? 0, input.staff2_id ?? 0),
  ]);
  const periodRow_ = period!.results[0] as { label: string; is_break: number } | undefined;
  const sectionRow = section!.results[0] as { class_id: number } | undefined;
  if (!periodRow_ || !sectionRow || !session!.results.length)
    throw new AppError(
      400,
      'That period or class does not belong to this school. Reload the page.',
    );
  if (periodRow_.is_break)
    throw new AppError(400, `${periodRow_.label} is a break, so no class can be put in it.`);
  const wanted = teachersOf(input);
  if (new Set(wanted).size !== wanted.length)
    throw new AppError(
      400,
      'The two teachers are the same person. Choose another, or leave the second empty.',
      {
        staff2_id: 'Same teacher',
      },
    );
  const names = new Map(
    (staff!.results as { id: number; name: string }[]).map((s) => [s.id, s.name]),
  );
  if (wanted.some((t) => !names.has(t)))
    throw new AppError(400, 'Choose a teacher of this school.', { staff_id: 'Not found' });

  const entries = await loadEntries(db, input.branch_id, input.session_id);
  const empty = isFree(input);
  const now = new Date().toISOString();
  const where = 'session_id = ?1 AND weekday = ?2 AND period_id = ?3 AND section_id = ?4';
  const keys = [input.session_id, input.weekday, input.period_id, input.section_id];
  // An empty cell on a weekday that has an every-day class stays, as "free on that day".
  const everyDay = entries.some(
    (e) => e.weekday === 0 && e.period_id === input.period_id && e.section_id === input.section_id,
  );
  const cellName = `${periodRow_.label}`;
  const log = (what: string) =>
    audit(c, {
      action: 'update',
      entity: 'timetable',
      branch_id: input.branch_id,
      summary: `Timetable, period ${cellName}${input.weekday ? ` (weekday ${input.weekday})` : ''}: ${what}`,
      details: { section_id: input.section_id, subject: input.subject, staff: wanted },
    });
  if (input.reset && input.weekday > 0) {
    await db.batch([
      db.prepare(`DELETE FROM tt_entries WHERE ${where}`).bind(...keys),
      log('back to the every-day class'),
    ]);
    return c.json({ ok: true });
  }
  if (empty && !(input.weekday > 0 && everyDay)) {
    await db.batch([
      db.prepare(`DELETE FROM tt_entries WHERE ${where}`).bind(...keys),
      // With the every-day class gone, "free on this day" rows for it mean nothing.
      db
        .prepare(
          `DELETE FROM tt_entries WHERE session_id = ?1 AND period_id = ?3 AND section_id = ?4 AND ?2 = 0
              AND weekday > 0 AND subject = '' AND staff_id IS NULL AND staff2_id IS NULL`,
        )
        .bind(...keys),
      log('cleared'),
    ]);
    return c.json({ ok: true });
  }
  if (!empty && !input.allow_clash) {
    const clash = clashes(entries, input);
    if (clash.length > 0) {
      const sections = await loadSections(db, input.branch_id);
      const label = (sectionId: number) =>
        sections.find((s) => s.section_id === sectionId)?.label ?? 'another class';
      const who = wanted
        .filter((t) => clash.some((e) => teachersOf(e).includes(t)))
        .map((t) => names.get(t))
        .join(' and ');
      throw new AppError(
        409,
        `${who} already has ${[...new Set(clash.map((e) => label(e.section_id)))].join(', ')} in period ${periodRow_.label}. Save anyway only if the classes sit together.`,
        { clash: 'Teacher is busy' },
      );
    }
  }
  await db.batch([
    db
      .prepare(
        `INSERT INTO tt_entries (branch_id, session_id, weekday, period_id, class_id, section_id, subject, staff_id, staff2_id, updated_at)
       VALUES (?5, ?1, ?2, ?3, ?6, ?4, ?7, ?8, ?9, ?10)
       ON CONFLICT (session_id, weekday, period_id, section_id) DO UPDATE
          SET subject = excluded.subject, staff_id = excluded.staff_id, staff2_id = excluded.staff2_id, updated_at = excluded.updated_at`,
      )
      .bind(
        ...keys,
        input.branch_id,
        sectionRow.class_id,
        input.subject,
        input.staff_id,
        input.staff2_id,
        now,
      ),
    log(empty ? 'free on this day' : `${input.subject || 'class'} saved`),
  ]);
  return c.json({ ok: true });
});

// ── Arrangements ────────────────────────────────────────────────────────────

/** Everything needed to arrange classes for one day of one school. */
async function arrangementDay(c: Ctx, branchId: number, date: string): Promise<ArrangementDay> {
  const db = c.env.DB;
  const dayOff = await dayOffName(db, branchId, date);
  const session = await db
    .prepare(
      `SELECT id FROM academic_sessions
        WHERE ?1 >= printf('%04d-%02d-01', start_year, start_month)
        ORDER BY start_year DESC LIMIT 1`,
    )
    .bind(date)
    .first<{ id: number }>();
  const [periods, entries, teachers, sections, marked, byHand, saved, counts] = await Promise.all([
    loadPeriods(db, branchId),
    loadEntries(db, branchId, session?.id ?? 0),
    loadTeachers(db, branchId),
    loadSections(db, branchId),
    staffAwayOn(db, branchId, date),
    db
      .prepare('SELECT staff_id FROM tt_away WHERE branch_id = ? AND date = ?')
      .bind(branchId, date)
      .all<{ staff_id: number }>(),
    db
      .prepare(
        'SELECT period_id, section_id, absent_staff_id, substitute_staff_id, note FROM tt_arrangements WHERE branch_id = ? AND date = ?',
      )
      .bind(branchId, date)
      .all<{
        period_id: number;
        section_id: number;
        absent_staff_id: number;
        substitute_staff_id: number | null;
        note: string;
      }>(),
    // Arrangements taken this month, so the extra work can be shared out.
    db
      .prepare(
        `SELECT substitute_staff_id AS id, COUNT(*) AS n FROM tt_arrangements
          WHERE branch_id = ? AND substr(date, 1, 7) = ? AND substitute_staff_id IS NOT NULL GROUP BY 1`,
      )
      .bind(branchId, date.slice(0, 7))
      .all<{ id: number; n: number }>(),
  ]);
  const reasons = new Map(marked.map((m) => [m.staff_id, m.reason]));
  for (const h of byHand.results)
    if (!reasons.has(h.staff_id)) reasons.set(h.staff_id, 'Added by hand');
  const away = new Set(reasons.keys());
  const day = dayOff ? [] : resolveDay(entries, weekdayOf(date));
  const countOf = new Map(counts.results.map((r) => [r.id, r.n]));
  // An arrangement only stands while its teacher is away and still has that class that day.
  const stands = (a: { period_id: number; section_id: number; absent_staff_id: number }) =>
    away.has(a.absent_staff_id) &&
    day.some(
      (e) =>
        e.period_id === a.period_id &&
        e.section_id === a.section_id &&
        teachersOf(e).includes(a.absent_staff_id),
    );
  const stale = saved.results.filter((a) => !stands(a));
  if (stale.length > 0) {
    await db.batch(
      stale.map((a) =>
        db
          .prepare(
            'DELETE FROM tt_arrangements WHERE branch_id = ? AND date = ? AND period_id = ? AND section_id = ? AND absent_staff_id = ?',
          )
          .bind(branchId, date, a.period_id, a.section_id, a.absent_staff_id),
      ),
    );
    saved.results = saved.results.filter(stands);
  }
  const covering = new Map<number, number[]>();
  for (const a of saved.results) {
    if (!a.substitute_staff_id) continue;
    covering.set(a.substitute_staff_id, [
      ...(covering.get(a.substitute_staff_id) ?? []),
      a.period_id,
    ]);
  }
  const periodOf = new Map(periods.map((p) => [p.id, p]));
  const labelOf = new Map(sections.map((s) => [s.section_id, s.label]));
  const nameOf = new Map(teachers.map((t) => [t.id, t.name]));
  return {
    date,
    branch_id: branchId,
    day_off: dayOff,
    away: [...away]
      .filter((staffId) => nameOf.has(staffId))
      .map((staffId) => ({
        staff_id: staffId,
        name: nameOf.get(staffId)!,
        reason: reasons.get(staffId)!,
        periods: day
          .filter((e) => teachersOf(e).includes(staffId) && periodOf.has(e.period_id))
          .sort((a, b) => periodOf.get(a.period_id)!.sort - periodOf.get(b.period_id)!.sort)
          .map((e) => {
            const done = saved.results.find(
              (a) =>
                a.period_id === e.period_id &&
                a.section_id === e.section_id &&
                a.absent_staff_id === staffId,
            );
            // The person already chosen stays in the list for their own row.
            const others = new Map(covering);
            if (done?.substitute_staff_id)
              others.set(
                done.substitute_staff_id,
                (others.get(done.substitute_staff_id) ?? []).filter((p) => p !== e.period_id),
              );
            return {
              period_id: e.period_id,
              period: periodOf.get(e.period_id)!.label,
              section_id: e.section_id,
              class: labelOf.get(e.section_id) ?? '',
              subject: e.subject,
              substitute_id: done?.substitute_staff_id ?? null,
              note: done?.note ?? '',
              free: freeTeachers(teachers, day, e.period_id, away, others, countOf).map((t) => ({
                id: t.id,
                name: t.name,
                arrangements: countOf.get(t.id) ?? 0,
              })),
            };
          }),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    teachers: teachers
      .filter((t) => t.is_teaching && !away.has(t.id))
      .map((t) => ({ id: t.id, name: t.name })),
  };
}

/** The signed-in teacher's day: their periods, extra classes to cover, and theirs given away. */
routes.get('/mine', requirePermission('timetable.view'), async (c) => {
  const db = c.env.DB;
  const q = c.req.query();
  const date = q.date && isValidDate(q.date) ? q.date : todayIST();
  const staff = await staffOfUser(db, c.get('user').id);
  if (!staff) return c.json<MyTimetableDay>({ date, day_off: null, away: false, periods: [] });
  const branchId = staff.branch_id;
  const dayOff = await dayOffName(db, branchId, date);
  if (dayOff) return c.json<MyTimetableDay>({ date, day_off: dayOff, away: false, periods: [] });
  const session = await db
    .prepare(
      `SELECT id FROM academic_sessions WHERE ?1 >= printf('%04d-%02d-01', start_year, start_month)
        ORDER BY start_year DESC LIMIT 1`,
    )
    .bind(date)
    .first<{ id: number }>();
  const [periods, entries, sections, marked, byHand, arranged] = await Promise.all([
    loadPeriods(db, branchId),
    loadEntries(db, branchId, session?.id ?? 0),
    loadSections(db, branchId),
    staffAwayOn(db, branchId, date),
    db
      .prepare('SELECT 1 FROM tt_away WHERE branch_id = ? AND date = ? AND staff_id = ?')
      .bind(branchId, date, staff.id)
      .first(),
    db
      .prepare(
        `SELECT a.period_id, a.section_id, a.subject, a.absent_staff_id, a.substitute_staff_id,
                sa.name AS absent_name, ss.name AS substitute_name
           FROM tt_arrangements a JOIN staff sa ON sa.id = a.absent_staff_id
           LEFT JOIN staff ss ON ss.id = a.substitute_staff_id
          WHERE a.branch_id = ?1 AND a.date = ?2 AND (a.absent_staff_id = ?3 OR a.substitute_staff_id = ?3)`,
      )
      .bind(branchId, date, staff.id)
      .all<{
        period_id: number;
        section_id: number;
        subject: string;
        absent_staff_id: number;
        substitute_staff_id: number | null;
        absent_name: string;
        substitute_name: string | null;
      }>(),
  ]);
  const away = !!byHand || marked.some((m) => m.staff_id === staff.id);
  const periodOf = new Map(periods.map((p) => [p.id, p]));
  const labelOf = new Map(sections.map((s) => [s.section_id, s.label]));
  const out: MyDayPeriod[] = [];
  const row = (
    periodId: number,
    sectionId: number,
    subject: string,
    kind: MyDayPeriod['kind'],
    other: string | null,
  ) => {
    const p = periodOf.get(periodId);
    if (!p) return;
    out.push({
      period_id: periodId,
      period: p.label,
      starts: p.starts,
      ends: p.ends,
      class: labelOf.get(sectionId) ?? '',
      subject,
      kind,
      other,
    });
  };
  for (const e of resolveDay(entries, weekdayOf(date))) {
    if (!teachersOf(e).includes(staff.id)) continue;
    const given = arranged.results.find(
      (a) =>
        a.absent_staff_id === staff.id &&
        a.period_id === e.period_id &&
        a.section_id === e.section_id,
    );
    row(
      e.period_id,
      e.section_id,
      e.subject,
      away ? 'given' : 'own',
      given?.substitute_name ?? null,
    );
  }
  for (const a of arranged.results)
    if (a.substitute_staff_id === staff.id)
      row(a.period_id, a.section_id, a.subject, 'extra', a.absent_name);
  out.sort(
    (a, b) => (periodOf.get(a.period_id)?.sort ?? 0) - (periodOf.get(b.period_id)?.sort ?? 0),
  );
  return c.json<MyTimetableDay>({ date, day_off: null, away, periods: out });
});

routes.get('/arrangements', requirePermission('timetable.arrange'), async (c) => {
  const q = c.req.query();
  const branchId = branchOf(c, q.branch_id);
  const date = q.date && isValidDate(q.date) ? q.date : todayIST();
  return c.json(await arrangementDay(c, branchId, date));
});

/** Marks a teacher as away for arrangements, before (or without) marking attendance. */
routes.post('/away', requirePermission('timetable.arrange'), async (c) => {
  const input = parse(awayInput, await c.req.json());
  assertBranch(c.get('user'), input.branch_id);
  const res = await c.env.DB.prepare(
    `INSERT OR IGNORE INTO tt_away (branch_id, date, staff_id)
     SELECT ?1, ?2, id FROM staff WHERE id = ?3 AND branch_id = ?1`,
  )
    .bind(input.branch_id, input.date, input.staff_id)
    .run();
  if (!res.meta.changes) {
    const there = await c.env.DB.prepare(
      'SELECT 1 FROM tt_away WHERE branch_id = ? AND date = ? AND staff_id = ?',
    )
      .bind(input.branch_id, input.date, input.staff_id)
      .first();
    if (!there) throw notFound('Staff member');
  }
  return c.json({ ok: true });
});

routes.post('/away/remove', requirePermission('timetable.arrange'), async (c) => {
  const input = parse(awayInput, await c.req.json());
  assertBranch(c.get('user'), input.branch_id);
  const db = c.env.DB;
  await db.batch([
    db
      .prepare('DELETE FROM tt_away WHERE branch_id = ? AND date = ? AND staff_id = ?')
      .bind(input.branch_id, input.date, input.staff_id),
    // Their arrangements for the day go too, unless attendance also says they are away.
    db
      .prepare(
        `DELETE FROM tt_arrangements WHERE branch_id = ?1 AND date = ?2 AND absent_staff_id = ?3
            AND NOT EXISTS (SELECT 1 FROM staff_attendance a WHERE a.staff_id = ?3 AND a.date = ?2 AND a.status <> 'present')`,
      )
      .bind(input.branch_id, input.date, input.staff_id),
  ]);
  return c.json({ ok: true });
});

/** Chooses who takes one class of an absent teacher (or nobody). */
routes.put('/arrangements', requirePermission('timetable.arrange'), async (c) => {
  const db = c.env.DB;
  const input = parse(arrangementInput, await c.req.json());
  assertBranch(c.get('user'), input.branch_id);
  const day = await arrangementDay(c, input.branch_id, input.date);
  const row = day.away
    .find((a) => a.staff_id === input.absent_staff_id)
    ?.periods.find((p) => p.period_id === input.period_id && p.section_id === input.section_id);
  // Nothing to clear if it is no longer waiting (it was removed when the teacher came back).
  if (!row && !input.substitute_staff_id) return c.json({ ok: true });
  if (!row)
    throw new AppError(
      409,
      'This class is no longer waiting for an arrangement (the teacher is not away, or the timetable changed). Reload the page.',
    );
  if (input.substitute_staff_id && !row.free.some((t) => t.id === input.substitute_staff_id))
    throw new AppError(
      409,
      'That teacher is not free in this period any more. Choose another from the list.',
      { substitute_staff_id: 'Not free' },
    );
  const sub = row.free.find((t) => t.id === input.substitute_staff_id);
  await db.batch([
    db
      .prepare(
        `INSERT INTO tt_arrangements (branch_id, date, period_id, class_id, section_id, subject, absent_staff_id, substitute_staff_id, note, created_by_name, updated_at)
         VALUES (?1, ?2, ?3, (SELECT class_id FROM sections WHERE id = ?4), ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT (date, period_id, section_id, absent_staff_id) DO UPDATE
            SET substitute_staff_id = excluded.substitute_staff_id, note = excluded.note,
                created_by_name = excluded.created_by_name, updated_at = excluded.updated_at`,
      )
      .bind(
        input.branch_id,
        input.date,
        input.period_id,
        input.section_id,
        row.subject,
        input.absent_staff_id,
        input.substitute_staff_id,
        input.note,
        c.get('user').name,
        new Date().toISOString(),
      ),
    audit(c, {
      action: 'update',
      entity: 'arrangement',
      branch_id: input.branch_id,
      summary: `Arrangement on ${input.date}, period ${row.period}, ${row.class}: ${sub ? sub.name : 'nobody'} in place of ${day.away.find((a) => a.staff_id === input.absent_staff_id)!.name}`,
    }),
  ]);
  return c.json({ ok: true });
});

// ── Reports ─────────────────────────────────────────────────────────────────

const col = (key: string, label: string, kind: ReportColumn['kind'] = 'text'): ReportColumn => ({
  key,
  label,
  kind,
});

routes.get('/reports/:name', async (c) => {
  const report = TIMETABLE_REPORTS.find((r) => r.id === c.req.param('name'));
  if (!report) throw notFound('Report');
  const user = c.get('user');
  assertCan(user, report.permission);
  const db = c.env.DB;
  const q = c.req.query();
  const branchId = Number(q.branch_id) || null;
  if (branchId) assertBranch(user, branchId);
  const from = q.from && isValidDate(q.from) ? q.from : '0001-01-01';
  const to = q.to && isValidDate(q.to) ? q.to : '9999-12-31';
  const period = q.from || q.to ? `${q.from ?? ''} to ${q.to ?? ''}` : 'all dates';
  if (report.id === 'arrangements') {
    const { results } = await db
      .prepare(
        `SELECT a.date, p.label AS period, cl.name || ' ' || sec.name AS class, a.subject,
                ab.name AS absent, COALESCE(su.name, 'Nobody') AS taken_by, a.note, b.name AS branch
           FROM tt_arrangements a JOIN tt_periods p ON p.id = a.period_id
           JOIN classes cl ON cl.id = a.class_id JOIN sections sec ON sec.id = a.section_id
           JOIN staff ab ON ab.id = a.absent_staff_id LEFT JOIN staff su ON su.id = a.substitute_staff_id
           JOIN branches b ON b.id = a.branch_id
          WHERE a.date BETWEEN ?2 AND ?3 AND (?1 IS NULL OR a.branch_id = ?1) ${scopeSql(user, 'a.branch_id')}
          ORDER BY a.date DESC, p.sort, cl.sort_order LIMIT 3001`,
      )
      .bind(branchId, from, to)
      .all<Record<string, string | number | null>>();
    return c.json<ReportResult>({
      title: `${report.name} · ${period}`,
      columns: [
        col('date', 'Date', 'date'),
        col('period', 'Period'),
        col('class', 'Class'),
        col('subject', 'Subject'),
        col('absent', 'Teacher away'),
        col('taken_by', 'Taken by'),
        col('note', 'Note'),
        col('branch', 'School'),
      ],
      rows: results.slice(0, 3000),
      truncated: results.length > 3000,
    });
  }
  // Workload: periods a week from the timetable, plus arrangements taken in the period.
  const sessionId = Number(q.session_id) || 0;
  const { results: staff } = await db
    .prepare(
      `SELECT s.id, s.name, s.designation, s.branch_id, b.name AS branch,
              (SELECT COUNT(*) FROM tt_arrangements a WHERE a.substitute_staff_id = s.id AND a.date BETWEEN ?2 AND ?3) AS taken,
              (SELECT COUNT(*) FROM tt_arrangements a WHERE a.absent_staff_id = s.id AND a.date BETWEEN ?2 AND ?3) AS given
         FROM staff s JOIN branches b ON b.id = s.branch_id
        WHERE s.active = 1 AND s.is_teaching = 1 AND (?1 IS NULL OR s.branch_id = ?1) ${scopeSql(user, 's.branch_id')}
        ORDER BY b.id, s.name LIMIT 500`,
    )
    .bind(branchId, from, to)
    .all<{
      id: number;
      name: string;
      designation: string;
      branch_id: number;
      branch: string;
      taken: number;
      given: number;
    }>();
  const entriesOf = new Map<number, Entry[]>();
  for (const b of new Set(staff.map((s) => s.branch_id)))
    entriesOf.set(b, await loadEntries(db, b, sessionId));
  return c.json<ReportResult>({
    title: `${report.name} · ${period}`,
    columns: [
      col('name', 'Teacher'),
      col('designation', 'Post'),
      col('branch', 'School'),
      col('weekly', 'Periods a week', 'number'),
      col('taken', 'Arrangements taken', 'number'),
      col('given', 'Own classes arranged', 'number'),
    ],
    rows: staff.map((s) => ({
      name: s.name,
      designation: s.designation,
      branch: s.branch,
      weekly: weeklyLoad(entriesOf.get(s.branch_id) ?? [], s.id),
      taken: s.taken,
      given: s.given,
    })),
    truncated: false,
  });
});
