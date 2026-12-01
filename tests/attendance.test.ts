import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { attendancePercent, nextStatus } from '../src/shared/attendance';
import { addDays, todayIST } from '../src/shared/dates';
import { addLogin, Client, sectionId, setupSchool, signIn } from './helpers';

describe('student attendance rules (pure)', () => {
  it('counts late as present, a half day as half, absent and leave as not present', () => {
    const c = { days: 20, absent: 0, late: 0, half: 0, leave: 0 };
    expect(attendancePercent(c)).toBe(100);
    expect(attendancePercent({ ...c, absent: 5 })).toBe(75);
    expect(attendancePercent({ ...c, late: 5 })).toBe(100);
    expect(attendancePercent({ ...c, half: 2 })).toBe(95);
    expect(attendancePercent({ ...c, absent: 3, leave: 2 })).toBe(75);
    expect(attendancePercent({ ...c, days: 3, absent: 1 })).toBe(67);
    expect(attendancePercent({ ...c, days: 0 })).toBeNull();
  });
  it('moves to Absent first when a student is tapped', () => {
    expect(nextStatus('present')).toBe('absent');
    expect(nextStatus('leave')).toBe('present');
  });
});

let owner: Client;
let manager: Client;
let counter: Client;
let sec: number;
let other: number;
const ids: Record<string, number> = {};
const today = todayIST();
// Two school days in October 2026 (a Monday and a Tuesday).
const mon = '2026-10-05';
const tue = '2026-10-06';

async function add(name: string, classId: number, roll: number) {
  const res = await owner.post('/students', {
    name,
    phone: '9876500000',
    session_id: 1,
    enrolment: {
      branch_id: 1,
      class_id: classId,
      section_id: await sectionId(1, classId),
      roll_no: roll,
    },
  });
  expect(res.status, JSON.stringify(res.data)).toBe(200);
  ids[name] = (await owner.get(`/students/${res.data.id}`)).data.enrolments[0].id;
}
const save = (
  client: Client,
  date: string,
  marks: { enrolment_id: number; status: string }[],
  section = sec,
) => client.put('/attendance/day', { session_id: 1, section_id: section, date, marks });
const day = async (date: string, section = sec) =>
  (await manager.get(`/attendance/day?session_id=1&section_id=${section}&date=${date}`)).data;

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
  sec = await sectionId(1, 4);
  other = await sectionId(1, 5);
  await add('Asha', 4, 1);
  await add('Bala', 4, 2);
  await add('Chand', 4, 3);
  await add('Dev', 5, 1);
});

describe('marking a class', () => {
  it('starts with everyone present and saves only who is away', async () => {
    const before = await day(mon);
    expect(before).toMatchObject({ label: 'Class 1 A', marked: false, day_off: null });
    expect(before.students.map((s: any) => [s.roll_no, s.name, s.status])).toEqual([
      [1, 'Asha', 'present'],
      [2, 'Bala', 'present'],
      [3, 'Chand', 'present'],
    ]);
    const res = await save(manager, mon, [
      { enrolment_id: ids.Bala!, status: 'absent' },
      { enrolment_id: ids.Chand!, status: 'late' },
    ]);
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    const after = await day(mon);
    expect(after).toMatchObject({ marked: true, marked_by: 'Manager' });
    expect(after.students.map((s: any) => s.status)).toEqual(['present', 'absent', 'late']);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM att_marks').first()).toEqual({ n: 2 });
  });

  it('replaces the day when it is saved again', async () => {
    expect((await save(manager, mon, [{ enrolment_id: ids.Bala!, status: 'half' }])).status).toBe(
      200,
    );
    expect((await day(mon)).students.map((s: any) => s.status)).toEqual([
      'present',
      'half',
      'present',
    ]);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM att_days').first()).toEqual({ n: 1 });
    // Everyone present is a marked day with no exceptions.
    expect((await save(manager, tue, [])).status).toBe(200);
    expect((await day(tue)).marked).toBe(true);
  });

  it('ignores a student of another class, and refuses Sundays, holidays and days to come', async () => {
    expect((await save(manager, tue, [{ enrolment_id: ids.Dev!, status: 'absent' }])).status).toBe(
      200,
    );
    expect((await day(tue)).students.every((s: any) => s.status === 'present')).toBe(true);
    expect((await save(manager, '2026-10-04', [])).status).toBe(400);
    expect((await save(manager, addDays(today, 1), [])).status).toBe(400);
    expect(
      (
        await manager.post('/hr/holidays', {
          branch_ids: [1],
          date: '2026-10-20',
          name: 'Deepawali',
        })
      ).status,
    ).toBe(200);
    const off = await save(manager, '2026-10-20', []);
    expect(off.status).toBe(400);
    expect(off.data.error).toMatch(/Deepawali is a day off/);
    expect((await day('2026-10-20')).day_off).toBe('Deepawali');
    expect(
      (await save(manager, mon, [{ enrolment_id: ids.Bala!, status: 'sleeping' }])).status,
    ).toBe(400);
  });

  it('is for admin and management, in their own schools', async () => {
    expect(
      (await counter.get(`/attendance/day?session_id=1&section_id=${sec}&date=${mon}`)).status,
    ).toBe(403);
    expect((await save(counter, mon, [])).status).toBe(403);
    expect((await owner.post('/branches', { name: 'Kannauj', code: 'KNJ' })).status).toBe(200);
    const knj = await sectionId(2, 4);
    const inKmg = await signIn('manager', 'manager-pass-1', 1);
    expect((await save(inKmg, mon, [], knj)).status).toBe(403);
    expect(
      (await inKmg.get(`/attendance/day?session_id=1&section_id=${knj}&date=${mon}`)).status,
    ).toBe(403);
    expect((await inKmg.get('/attendance/overview?branch_id=2&session_id=1')).status).toBe(403);
  });
});

describe('the day at a glance', () => {
  it('shows each class with students: marked or not, and who is away', async () => {
    expect((await save(manager, mon, [{ enrolment_id: ids.Bala!, status: 'absent' }])).status).toBe(
      200,
    );
    const o = (await manager.get(`/attendance/overview?branch_id=1&session_id=1&date=${mon}`)).data;
    expect(o.sections.map((s: any) => [s.label, s.students, s.marked, s.absent])).toEqual([
      ['Class 1 A', 3, 1, 1],
      ['Class 2 A', 1, 0, 0],
    ]);
    const t = (await manager.get('/attendance/today?session_id=1')).data;
    expect(t).toMatchObject({ date: today, sections: 2 });
  });
});

describe('attendance reports', () => {
  beforeAll(async () => {
    // Monday: Bala absent. Tuesday: Bala on leave, Chand half day. Wednesday: all present.
    await save(manager, tue, [
      { enrolment_id: ids.Bala!, status: 'leave' },
      { enrolment_id: ids.Chand!, status: 'half' },
    ]);
    await save(manager, '2026-10-07', []);
    await save(manager, mon, [], other);
  });

  it('lists who was away, with phone numbers', async () => {
    const r = (
      await manager.get(`/attendance/reports/absentees?session_id=1&from=${mon}&to=${tue}`)
    ).data;
    expect(r.rows.map((x: any) => [x.date, x.name, x.att_status, x.phone])).toEqual([
      [tue, 'Bala', 'leave', '9876500000'],
      [tue, 'Chand', 'half', '9876500000'],
      [mon, 'Bala', 'absent', '9876500000'],
    ]);
  });

  it('shows a class for a month like the paper register', async () => {
    expect(
      (await manager.get('/attendance/reports/register?session_id=1&month=2026-10')).status,
    ).toBe(400);
    const r = (
      await manager.get('/attendance/reports/register?session_id=1&month=2026-10&class_id=4')
    ).data;
    const bala = r.rows.find((x: any) => x.name === 'Bala');
    expect([bala.d4, bala.d5, bala.d6, bala.d7, bala.d8]).toEqual(['S', 'A', 'L', 'P', '']);
    expect(bala).toMatchObject({ present: 1, absent: 2, percent: 33 });
    const chand = r.rows.find((x: any) => x.name === 'Chand');
    expect([chand.d6, chand.percent]).toEqual(['H', 83]); // 2.5 of 3 days
  });

  it('gives each student’s percentage and marks those below 75%', async () => {
    const r = (await manager.get('/attendance/reports/percent?session_id=1&class_id=4')).data;
    expect(r.rows.map((x: any) => [x.name, x.days, x.percent, x.low])).toEqual([
      ['Asha', 3, 100, ''],
      ['Bala', 3, 33, 'Yes'],
      ['Chand', 3, 83, ''],
    ]);
    const oneDay = (
      await manager.get(`/attendance/reports/percent?session_id=1&class_id=4&from=${mon}&to=${mon}`)
    ).data;
    expect(oneDay.rows.find((x: any) => x.name === 'Bala')).toMatchObject({ days: 1, percent: 0 });
  });

  it('summarises each class', async () => {
    const r = (await manager.get('/attendance/reports/classes?session_id=1')).data;
    // Class 1: 3 days × 3 students = 9 student-days, less 2 full days and one half = 6.5 → 72%.
    expect(r.rows.map((x: any) => [x.class, x.days, x.percent])).toEqual([
      ['Class 1 A', 3, 72],
      ['Class 2 A', 1, 100],
    ]);
    expect((await counter.get('/attendance/reports/classes?session_id=1')).status).toBe(403);
  });

  it('stops counting a student from the day they left', async () => {
    const detail = (await owner.get('/students?session_id=1&q=Chand')).data.rows[0];
    const e = (await owner.get(`/students/${detail.student_id ?? detail.id}`)).data.enrolments[0];
    expect(
      (
        await owner.put(`/enrolments/${e.id}`, {
          branch_id: 1,
          class_id: 4,
          section_id: sec,
          roll_no: 3,
          admission_type: 'new',
          status: 'left',
          left_date: '2026-10-07',
        })
      ).status,
    ).toBe(200);
    // Still on the roll on the 6th, gone from the 7th.
    expect((await day(tue)).students.map((s: any) => s.name)).toContain('Chand');
    expect((await day('2026-10-07')).students.map((s: any) => s.name)).not.toContain('Chand');
  });
});
