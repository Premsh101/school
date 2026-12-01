// Timetable and arrangements: shared types and the pure rules.
// A school has numbered periods (and breaks). Each class-section has, for each period, a subject
// and one or two teachers. An entry is either for "every day" (weekday 0) or for one weekday
// (1 = Monday … 6 = Saturday); an entry for a weekday replaces the every-day one on that day.

import type { ReportDef } from './reports';

export const WEEKDAYS = [1, 2, 3, 4, 5, 6] as const;
export const WEEKDAY_NAMES = [
  'Every day',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

/** 1 = Monday … 6 = Saturday, 0 = Sunday (no school). */
export const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

export interface Period {
  id: number;
  branch_id: number;
  sort: number;
  label: string;
  is_break: number;
  starts: string;
  ends: string;
}
/** A teacher's own day: their periods, classes they cover for others, and theirs given away. */
export interface MyDayPeriod {
  period_id: number;
  period: string;
  starts: string;
  ends: string;
  class: string;
  subject: string;
  /** own: their class; extra: covering for someone away; given: someone covers theirs. */
  kind: 'own' | 'extra' | 'given';
  /** The absent teacher (extra) or the one covering (given), if any. */
  other: string | null;
}
export interface MyTimetableDay {
  date: string;
  day_off: string | null;
  away: boolean;
  periods: MyDayPeriod[];
}

export interface Entry {
  id: number;
  weekday: number;
  period_id: number;
  section_id: number;
  class_id: number;
  subject: string;
  staff_id: number | null;
  staff2_id: number | null;
}
export interface Teacher {
  id: number;
  name: string;
  is_teaching: number;
}

const key = (e: { period_id: number; section_id: number }) => `${e.period_id}|${e.section_id}`;

/**
 * The timetable of one weekday: the entries made for that day, and the every-day entries for
 * every period and class that has none of its own. `weekday` 0 gives the every-day table.
 * An entry with no subject and no teacher is a free period (it hides the every-day one).
 */
export function resolveDay<E extends Entry>(entries: readonly E[], weekday: number): E[] {
  const own = entries.filter((e) => e.weekday === weekday);
  if (weekday === 0) return own.filter((e) => !isFree(e));
  const taken = new Set(own.map(key));
  return [...own, ...entries.filter((e) => e.weekday === 0 && !taken.has(key(e)))].filter(
    (e) => !isFree(e),
  );
}

export const isFree = (e: Pick<Entry, 'subject' | 'staff_id' | 'staff2_id'>): boolean =>
  !e.subject && !e.staff_id && !e.staff2_id;

export const teachersOf = (e: Pick<Entry, 'staff_id' | 'staff2_id'>): number[] =>
  [e.staff_id, e.staff2_id].filter((x): x is number => !!x);

/** The days an entry for `weekday` is taught on: every day, or that one day. */
const daysOf = (weekday: number): readonly number[] => (weekday === 0 ? WEEKDAYS : [weekday]);

/**
 * Other classes the same teacher already has in that period, on any of the days the new entry
 * covers. Teaching two classes together is sometimes meant, so this is a warning, not a ban.
 */
export function clashes<E extends Entry>(
  entries: readonly E[],
  candidate: Pick<Entry, 'weekday' | 'period_id' | 'section_id' | 'staff_id' | 'staff2_id'>,
): E[] {
  const mine = teachersOf(candidate);
  if (mine.length === 0) return [];
  // The table as it would be once the candidate replaces its own cell.
  const others = entries.filter(
    (e) =>
      !(
        e.weekday === candidate.weekday &&
        e.period_id === candidate.period_id &&
        e.section_id === candidate.section_id
      ),
  );
  const found = new Map<number, E>();
  for (const day of daysOf(candidate.weekday)) {
    // An every-day cell does not apply on a weekday that has its own cell for this class.
    const overridden =
      candidate.weekday === 0 &&
      others.some(
        (e) =>
          e.weekday === day &&
          e.period_id === candidate.period_id &&
          e.section_id === candidate.section_id,
      );
    if (overridden) continue;
    for (const e of resolveDay(others, day)) {
      if (e.period_id !== candidate.period_id || e.section_id === candidate.section_id) continue;
      if (teachersOf(e).some((t) => mine.includes(t))) found.set(e.id, e);
    }
  }
  return [...found.values()];
}

/** Periods a teacher teaches in a week (Monday to Saturday). */
export function weeklyLoad(entries: readonly Entry[], staffId: number): number {
  let n = 0;
  for (const day of WEEKDAYS)
    n += resolveDay(entries, day).filter((e) => teachersOf(e).includes(staffId)).length;
  return n;
}

/**
 * Teachers free in a period on a day: teaching staff who are not away, have no class of their
 * own in that period and are not already covering another class in it. Those with the fewest
 * arrangements so far come first, so the extra work is shared out.
 */
export function freeTeachers(
  teachers: readonly Teacher[],
  day: readonly Entry[],
  periodId: number,
  away: ReadonlySet<number>,
  covering: ReadonlyMap<number, number[]>,
  arrangementCount: ReadonlyMap<number, number>,
): Teacher[] {
  const busy = new Set(day.filter((e) => e.period_id === periodId).flatMap(teachersOf));
  return teachers
    .filter(
      (t) =>
        t.is_teaching &&
        !away.has(t.id) &&
        !busy.has(t.id) &&
        !(covering.get(t.id) ?? []).includes(periodId),
    )
    .sort(
      (a, b) =>
        (arrangementCount.get(a.id) ?? 0) - (arrangementCount.get(b.id) ?? 0) ||
        a.name.localeCompare(b.name),
    );
}

// ── API shapes ──────────────────────────────────────────────────────────────

export interface TimetableGrid {
  branch_id: number;
  session_id: number;
  periods: Period[];
  sections: { section_id: number; class_id: number; label: string }[];
  /** Every entry of the school for the session (all weekdays); the screen resolves a day. */
  entries: Entry[];
  teachers: Teacher[];
  subjects: string[];
}
export interface ArrangementDay {
  date: string;
  branch_id: number;
  /** Set on a Sunday or a holiday. */
  day_off: string | null;
  away: {
    staff_id: number;
    name: string;
    /** Why they are away, e.g. "Absent", "Casual leave", "Added by hand". */
    reason: string;
    periods: {
      period_id: number;
      period: string;
      section_id: number;
      class: string;
      subject: string;
      substitute_id: number | null;
      note: string;
      free: { id: number; name: string; arrangements: number }[];
    }[];
  }[];
  /** Teaching staff who could be added by hand as away. */
  teachers: { id: number; name: string }[];
}

// For the office (who was away, who took which class); teachers see their own day on My class.
export const TIMETABLE_REPORTS = [
  {
    id: 'arrangements',
    name: 'Arrangement register',
    description: 'Every arrangement in a period: who was away, which class, and who took it.',
    filters: ['dates', 'branch'],
    permission: 'timetable.arrange',
  },
  {
    id: 'workload',
    name: 'Teacher workload',
    description: 'Periods each teacher takes in a week, and arrangements taken in a period.',
    filters: ['dates', 'branch'],
    permission: 'timetable.arrange',
  },
] as const satisfies readonly (ReportDef & { permission: string })[];
