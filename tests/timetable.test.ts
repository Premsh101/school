import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  clashes,
  freeTeachers,
  resolveDay,
  weekdayOf,
  weeklyLoad,
  type Entry,
} from '../src/shared/timetable';
import { addLogin, Client, sectionId, setupSchool, signIn } from './helpers';

const e = (over: Partial<Entry>): Entry => ({
  id: Math.floor(Math.random() * 1e9),
  weekday: 0,
  period_id: 1,
  section_id: 10,
  class_id: 4,
  subject: 'Math',
  staff_id: 1,
  staff2_id: null,
  ...over,
});

describe('timetable rules (pure)', () => {
  it('uses the every-day cell unless the weekday has its own', () => {
    const every = e({ id: 1, subject: 'Math' });
    const saturday = e({ id: 2, weekday: 6, subject: 'Games', staff_id: 2 });
    const freeFriday = e({ id: 3, weekday: 5, subject: '', staff_id: null });
    const all = [every, saturday, freeFriday];
    expect(resolveDay(all, 1).map((x) => x.subject)).toEqual(['Math']);
    expect(resolveDay(all, 6).map((x) => x.subject)).toEqual(['Games']);
    expect(resolveDay(all, 5)).toEqual([]); // free that day
    expect(resolveDay(all, 0).map((x) => x.id)).toEqual([1]);
    expect([weekdayOf('2026-10-05'), weekdayOf('2026-10-04')]).toEqual([1, 0]);
  });

  it('finds a teacher who already has another class in that period', () => {
    const all = [
      e({ id: 1, section_id: 10, staff_id: 1 }),
      e({ id: 2, section_id: 11, staff_id: 2 }),
    ];
    const candidate = { weekday: 0, period_id: 1, section_id: 12, staff_id: 1, staff2_id: null };
    expect(clashes(all, candidate).map((x) => x.id)).toEqual([1]);
    expect(clashes(all, { ...candidate, staff_id: 3 })).toEqual([]);
    expect(clashes(all, { ...candidate, period_id: 2 })).toEqual([]);
    expect(clashes(all, { ...candidate, staff_id: 3, staff2_id: 2 }).map((x) => x.id)).toEqual([2]);
    // Changing a class's own cell is not a clash with itself.
    expect(clashes(all, { ...candidate, section_id: 10 })).toEqual([]);
    // A Saturday-only class clashes only with what is taught on Saturday.
    const sat = [
      e({ id: 1, section_id: 10, staff_id: 1 }),
      e({ id: 3, weekday: 6, section_id: 10, staff_id: 5 }),
    ];
    expect(clashes(sat, { ...candidate, weekday: 6 })).toEqual([]);
    expect(clashes(sat, { ...candidate, weekday: 5 }).map((x) => x.id)).toEqual([1]);
  });

  it('counts a week and lists free teachers, least-used first', () => {
    const all = [
      e({ id: 1, period_id: 1, staff_id: 1 }),
      e({ id: 2, period_id: 2, staff_id: 1, staff2_id: 2 }),
      e({ id: 3, period_id: 2, weekday: 6, staff_id: 3 }),
    ];
    expect([weeklyLoad(all, 1), weeklyLoad(all, 2), weeklyLoad(all, 3)]).toEqual([11, 5, 1]);
    const teachers = [
      { id: 1, name: 'A', is_teaching: 1 },
      { id: 2, name: 'B', is_teaching: 1 },
      { id: 3, name: 'C', is_teaching: 1 },
      { id: 4, name: 'D', is_teaching: 1 },
      { id: 5, name: 'Peon', is_teaching: 0 },
    ];
    const day = resolveDay(all, 1);
    const free = (
      away: number[],
      covering: [number, number[]][] = [],
      counts: [number, number][] = [],
    ) =>
      freeTeachers(teachers, day, 1, new Set(away), new Map(covering), new Map(counts)).map(
        (t) => t.name,
      );
    expect(free([])).toEqual(['B', 'C', 'D']); // A teaches period 1; the peon does not teach
    expect(free([2])).toEqual(['C', 'D']); // away
    expect(free([], [[3, [1]]])).toEqual(['B', 'D']); // already covering period 1
    expect(
      free(
        [],
        [],
        [
          [2, 4],
          [3, 1],
        ],
      ),
    ).toEqual(['D', 'C', 'B']); // fewest arrangements first
  });
});

let owner: Client;
let manager: Client;
let counter: Client;
const staff: Record<string, number> = {};
let periods: any[];
let c1: number;
let c2: number;
let c3: number;

const grid = async () => (await manager.get('/timetable/grid?branch_id=1&session_id=1')).data;
const put = (client: Client, body: Record<string, unknown>) =>
  client.put('/timetable/entries', { branch_id: 1, session_id: 1, weekday: 0, ...body });
const P = (label: string) => periods.find((p) => p.label === label).id as number;
const day = async (date: string) =>
  (await manager.get(`/timetable/arrangements?branch_id=1&date=${date}`)).data;

beforeAll(async () => {
  owner = await setupSchool();
  await addLogin(owner, {
    username: 'manager',
    name: 'Manager',
    role: 'management',
    password: 'manager-pass-1',
  });
  await addLogin(owner, {
    username: 'counter',
    name: 'Counter',
    role: 'accountant',
    password: 'counter-pass-1',
    branch_ids: [1],
  });
  manager = await signIn('manager', 'manager-pass-1', null);
  counter = await signIn('counter', 'counter-pass-1', 1);
  for (const [name, teaching] of [
    ['Govind', true],
    ['Neha', true],
    ['Saloni', true],
    ['Suman', true],
    ['Ramesh Peon', false],
  ] as const) {
    expect((await owner.post('/staff', { name, branch_id: 1, is_teaching: teaching })).status).toBe(
      200,
    );
    staff[name] = (await env.DB.prepare('SELECT id FROM staff WHERE name = ?')
      .bind(name)
      .first<{ id: number }>())!.id;
  }
  c1 = await sectionId(1, 4);
  c2 = await sectionId(1, 5);
  c3 = await sectionId(1, 6);
});

describe('periods', () => {
  it('start as I to IX with a break after IV, and can be changed', async () => {
    periods = (await grid()).periods;
    expect(periods.map((p: any) => p.label)).toEqual([
      'I',
      'II',
      'III',
      'IV',
      'Intermission',
      'V',
      'VI',
      'VII',
      'VIII',
      'IX',
    ]);
    expect(periods[4].is_break).toBe(1);
    expect(
      (
        await manager.post('/timetable/periods', {
          branch_id: 1,
          label: 'X',
          starts: '14:00',
          ends: '14:40',
        })
      ).status,
    ).toBe(200);
    expect(
      (await manager.post('/timetable/periods', { branch_id: 1, label: 'Bad', starts: '25:00' }))
        .status,
    ).toBe(400);
    periods = (await grid()).periods;
    const x = periods.at(-1);
    expect(x).toMatchObject({ label: 'X', starts: '14:00' });
    // Move it one place earlier, then remove it (nothing uses it).
    expect((await manager.put(`/timetable/periods/${x.id}`, { label: 'X', move: -1 })).status).toBe(
      200,
    );
    expect((await grid()).periods.at(-2).label).toBe('X');
    expect((await manager.delete(`/timetable/periods/${x.id}`)).status).toBe(200);
    periods = (await grid()).periods;
    expect(periods).toHaveLength(10);
  });
});

describe('the timetable', () => {
  it('saves a subject and teacher for a class and period', async () => {
    expect(
      (
        await put(manager, {
          period_id: P('I'),
          section_id: c1,
          subject: 'Math',
          staff_id: staff.Govind,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await put(manager, {
          period_id: P('II'),
          section_id: c1,
          subject: 'Hindi / Sanskrit',
          staff_id: staff.Neha,
          staff2_id: staff.Saloni,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await put(manager, {
          period_id: P('I'),
          section_id: c2,
          subject: 'English',
          staff_id: staff.Neha,
        })
      ).status,
    ).toBe(200);
    const g = await grid();
    expect(g.entries).toHaveLength(3);
    expect(g.teachers.map((t: any) => t.name)).toContain('Govind');
    expect(g.subjects).toEqual(expect.arrayContaining(['Math', 'English']));
    expect(g.sections.find((s: any) => s.section_id === c1).label).toBe('Class 1');
  });

  it('warns when the teacher already has a class then, and lets combined classes through', async () => {
    const body = { period_id: P('I'), section_id: c3, subject: 'Math', staff_id: staff.Govind };
    const res = await put(manager, body);
    expect(res.status).toBe(409);
    expect(res.data.error).toMatch(/Govind already has Class 1 in period I/);
    expect((await put(manager, { ...body, allow_clash: true })).status).toBe(200);
    expect(
      (await put(manager, { ...body, staff_id: staff.Neha, staff2_id: staff.Neha })).status,
    ).toBe(400);
    expect((await put(manager, { ...body, period_id: P('Intermission') })).status).toBe(400);
    expect((await put(manager, { ...body, staff_id: 99999 })).status).toBe(400);
  });

  it('can differ on one weekday, or be free that day', async () => {
    // Saturday period II of Class 1 is Games with Suman.
    expect(
      (
        await put(manager, {
          weekday: 6,
          period_id: P('II'),
          section_id: c1,
          subject: 'Games',
          staff_id: staff.Suman,
        })
      ).status,
    ).toBe(200);
    // Friday period I of Class 1 is free.
    expect((await put(manager, { weekday: 5, period_id: P('I'), section_id: c1 })).status).toBe(
      200,
    );
    const entries = (await grid()).entries as any[];
    expect(
      resolveDay(entries, 6).find((x: any) => x.section_id === c1 && x.period_id === P('II'))
        .subject,
    ).toBe('Games');
    expect(
      resolveDay(entries, 5).some((x: any) => x.section_id === c1 && x.period_id === P('I')),
    ).toBe(false);
    // Clearing an every-day cell removes it.
    expect((await put(manager, { period_id: P('I'), section_id: c3 })).status).toBe(200);
    expect((await grid()).entries.some((x: any) => x.section_id === c3)).toBe(false);
  });

  it('is for admin and management, in their own schools', async () => {
    expect((await counter.get('/timetable/grid?branch_id=1&session_id=1')).status).toBe(403);
    expect((await put(counter, { period_id: P('III'), section_id: c1, subject: 'X' })).status).toBe(
      403,
    );
    expect((await owner.post('/branches', { name: 'Kannauj', code: 'KNJ' })).status).toBe(200);
    const inKmg = await signIn('manager', 'manager-pass-1', 1);
    expect((await inKmg.get('/timetable/grid?branch_id=2&session_id=1')).status).toBe(403);
    // A period or class of another school cannot be used.
    const other = (await manager.get('/timetable/grid?branch_id=2&session_id=1')).data;
    expect(
      (await put(manager, { period_id: other.periods[0].id, section_id: c1, subject: 'X' })).status,
    ).toBe(400);
  });
});

describe('arrangements', () => {
  const monday = '2026-10-05';

  it('lists the classes of a teacher who is away, with who is free', async () => {
    expect(
      (
        await manager.put('/hr/attendance', {
          branch_id: 1,
          date: monday,
          marks: [{ staff_id: staff.Neha, status: 'absent' }],
        })
      ).status,
    ).toBe(200);
    const d = await day(monday);
    expect(d.day_off).toBeNull();
    expect(d.away).toHaveLength(1);
    expect(d.away[0]).toMatchObject({ name: 'Neha', reason: 'Absent' });
    expect(d.away[0].periods.map((p: any) => [p.period, p.class, p.subject])).toEqual([
      ['I', 'Class 2', 'English'],
      ['II', 'Class 1', 'Hindi / Sanskrit'],
    ]);
    // Period I: Govind teaches Class 1, Neha is away, the peon does not teach.
    expect(d.away[0].periods[0].free.map((t: any) => t.name)).toEqual(['Saloni', 'Suman']);
    // Period II: Saloni is the other teacher of that same class, so only Govind and Suman are free.
    expect(d.away[0].periods[1].free.map((t: any) => t.name)).toEqual(['Govind', 'Suman']);
  });

  it('saves who takes the class, and does not offer them twice in one period', async () => {
    const body = {
      branch_id: 1,
      date: monday,
      period_id: P('I'),
      section_id: c2,
      absent_staff_id: staff.Neha,
    };
    expect(
      (await manager.put('/timetable/arrangements', { ...body, substitute_staff_id: staff.Govind }))
        .status,
    ).toBe(409); // busy
    const ok = await manager.put('/timetable/arrangements', {
      ...body,
      substitute_staff_id: staff.Saloni,
      note: 'Revision',
    });
    expect(ok.status, JSON.stringify(ok.data)).toBe(200);
    let d = await day(monday);
    expect(d.away[0].periods[0]).toMatchObject({ substitute_id: staff.Saloni, note: 'Revision' });
    // Saloni stays in her own row's list, and those with fewer arrangements come first elsewhere.
    expect(d.away[0].periods[0].free.map((t: any) => t.name)).toEqual(['Suman', 'Saloni']);
    // Change it to nobody, then to Suman.
    expect(
      (await manager.put('/timetable/arrangements', { ...body, substitute_staff_id: null })).status,
    ).toBe(200);
    expect(
      (await manager.put('/timetable/arrangements', { ...body, substitute_staff_id: staff.Suman }))
        .status,
    ).toBe(200);
    d = await day(monday);
    expect(d.away[0].periods[0].substitute_id).toBe(staff.Suman);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM tt_arrangements').first()).toEqual({
      n: 1,
    });
  });

  it('takes leave and a teacher added by hand as away too', async () => {
    const tuesday = '2026-10-06';
    const cl = (await env.DB.prepare("SELECT id FROM leave_types WHERE code = 'CL'").first<{
      id: number;
    }>())!.id;
    expect(
      (
        await manager.post('/hr/leave/requests', {
          staff_id: staff.Govind,
          leave_type_id: cl,
          from_date: tuesday,
          to_date: tuesday,
          approve: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await manager.post('/timetable/away', {
          branch_id: 1,
          date: tuesday,
          staff_id: staff.Saloni,
        })
      ).status,
    ).toBe(200);
    const d = await day(tuesday);
    expect(d.away.map((a: any) => [a.name, a.reason])).toEqual([
      ['Govind', 'Casual leave'],
      ['Saloni', 'Added by hand'],
    ]);
    // Saloni's class in period II: Neha is the other teacher there, Govind is away: only Suman.
    expect(d.away[1].periods[0].free.map((t: any) => t.name)).toEqual(['Suman']);
    expect(d.teachers.map((t: any) => t.name)).toEqual(['Neha', 'Suman']);
    expect(
      (
        await manager.post('/timetable/away/remove', {
          branch_id: 1,
          date: tuesday,
          staff_id: staff.Saloni,
        })
      ).status,
    ).toBe(200);
    expect((await day(tuesday)).away.map((a: any) => a.name)).toEqual(['Govind']);
    expect(
      (await manager.post('/timetable/away', { branch_id: 1, date: tuesday, staff_id: 99999 }))
        .status,
    ).toBe(404);
  });

  it('has nothing to arrange on a Sunday or holiday, and uses that weekday’s timetable', async () => {
    expect((await day('2026-10-04')).day_off).toBe('Sunday');
    // On Saturday, Suman has Games with Class 1 in period II.
    const saturday = '2026-10-10';
    expect(
      (
        await manager.post('/timetable/away', {
          branch_id: 1,
          date: saturday,
          staff_id: staff.Suman,
        })
      ).status,
    ).toBe(200);
    const d = await day(saturday);
    expect(d.away[0].periods.map((p: any) => [p.period, p.subject])).toEqual([['II', 'Games']]);
    expect((await counter.get(`/timetable/arrangements?branch_id=1&date=${saturday}`)).status).toBe(
      403,
    );
  });
});

describe('timetable reports', () => {
  it('lists arrangements and each teacher’s week', async () => {
    const reg = (await manager.get('/timetable/reports/arrangements?from=2026-10-01&to=2026-10-31'))
      .data;
    expect(reg.rows).toMatchObject([
      { date: '2026-10-05', period: 'I', class: 'Class 2 A', absent: 'Neha', taken_by: 'Suman' },
    ]);
    const load = (
      await manager.get('/timetable/reports/workload?session_id=1&from=2026-10-01&to=2026-10-31')
    ).data;
    const row = (name: string) => load.rows.find((r: any) => r.name === name);
    // Govind: period I of Class 1 on five days (free on Friday).
    expect(row('Govind')).toMatchObject({ weekly: 5 });
    // Neha: period I of Class 2 every day (6) + period II of Class 1 on five days (Games on Saturday).
    expect(row('Neha')).toMatchObject({ weekly: 11, given: 1 });
    expect(row('Suman')).toMatchObject({ weekly: 1, taken: 1 });
    expect(load.rows.some((r: any) => r.name === 'Ramesh Peon')).toBe(false);
    expect((await counter.get('/timetable/reports/workload')).status).toBe(403);
  });
});

describe('fixes found in review', () => {
  it('drops an arrangement when the teacher turns out not to be away', async () => {
    const day_ = '2026-10-12'; // a Monday
    expect(
      (await manager.post('/timetable/away', { branch_id: 1, date: day_, staff_id: staff.Neha }))
        .status,
    ).toBe(200);
    const body = {
      branch_id: 1,
      date: day_,
      period_id: P('I'),
      section_id: c2,
      absent_staff_id: staff.Neha,
    };
    expect(
      (await manager.put('/timetable/arrangements', { ...body, substitute_staff_id: staff.Saloni }))
        .status,
    ).toBe(200);
    expect(
      (await manager.post('/timetable/away', { branch_id: 1, date: day_, staff_id: staff.Govind }))
        .status,
    ).toBe(200);
    // Neha is back: her arrangement goes, and Saloni is free again for Govind's class in period I.
    await env.DB.prepare('DELETE FROM tt_away WHERE staff_id = ? AND date = ?')
      .bind(staff.Neha, day_)
      .run();
    const d = await day(day_);
    expect(d.away.map((a: any) => a.name)).toEqual(['Govind']);
    expect(d.away[0].periods[0].free.map((t: any) => t.name)).toContain('Saloni');
    expect(
      await env.DB.prepare('SELECT COUNT(*) AS n FROM tt_arrangements WHERE date = ?')
        .bind(day_)
        .first(),
    ).toEqual({ n: 0 });
    // Clearing something that is already gone is not an error.
    expect(
      (await manager.put('/timetable/arrangements', { ...body, substitute_staff_id: null })).status,
    ).toBe(200);
  });

  it('lets a weekday go back to the every-day class, and cleans up when the class is cleared', async () => {
    const cell = { period_id: P('IX'), section_id: c3 };
    expect((await put(manager, { ...cell, subject: 'Art', staff_id: staff.Suman })).status).toBe(
      200,
    );
    expect((await put(manager, { ...cell, weekday: 2 })).status).toBe(200); // free on Tuesday
    expect(
      resolveDay((await grid()).entries as any[], 2).some((x: any) => x.period_id === P('IX')),
    ).toBe(false);
    expect((await put(manager, { ...cell, weekday: 2, reset: true })).status).toBe(200);
    expect(
      resolveDay((await grid()).entries as any[], 2).some((x: any) => x.period_id === P('IX')),
    ).toBe(true);
    // Free on Tuesday again, then clear the every-day class: nothing is left behind.
    expect((await put(manager, { ...cell, weekday: 2 })).status).toBe(200);
    expect((await put(manager, cell)).status).toBe(200);
    expect(
      await env.DB.prepare('SELECT COUNT(*) AS n FROM tt_entries WHERE period_id = ?')
        .bind(P('IX'))
        .first(),
    ).toEqual({ n: 0 });
  });

  it('keeps a period with classes from becoming a break, and refuses a teacher who has left', async () => {
    const res = await manager.put(`/timetable/periods/${P('I')}`, { label: 'I', is_break: true });
    expect(res.status).toBe(409);
    expect(res.data.error).toMatch(/has classes/);
    expect(
      (await manager.put(`/timetable/periods/${P('VIII')}`, { label: 'VIII', is_break: true }))
        .status,
    ).toBe(200);
    expect(
      (await manager.put(`/timetable/periods/${P('VIII')}`, { label: 'VIII', is_break: false }))
        .status,
    ).toBe(200);
    await env.DB.prepare('UPDATE staff SET active = 0 WHERE id = ?')
      .bind(staff['Ramesh Peon'])
      .run();
    expect(
      (
        await put(manager, {
          period_id: P('VII'),
          section_id: c3,
          subject: 'PT',
          staff_id: staff['Ramesh Peon'],
        })
      ).status,
    ).toBe(400);
    const logged = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM audit_log WHERE entity LIKE 'timetable%'",
    ).first<{ n: number }>();
    expect(logged!.n).toBeGreaterThan(5);
  });
});
