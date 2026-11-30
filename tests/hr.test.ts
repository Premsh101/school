import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIST } from '../src/shared/dates';
import {
  daysInMonth,
  isSunday,
  leaveUnits,
  salaryFor,
  unitsAsDays,
  unitsBeforeJoining,
  unpaidUnits,
  workingDays,
} from '../src/shared/hr';
import { addLogin, Client, setupSchool, signIn } from './helpers';

describe('staff rules (pure)', () => {
  it('counts working days without Sundays and holidays', () => {
    // October 2026: the 4th, 11th, 18th and 25th are Sundays.
    expect(isSunday('2026-10-04')).toBe(true);
    expect(workingDays('2026-10-01', '2026-10-07', new Set())).toHaveLength(6);
    expect(workingDays('2026-10-19', '2026-10-21', new Set(['2026-10-20']))).toEqual([
      '2026-10-19',
      '2026-10-21',
    ]);
    expect(daysInMonth('2026-02')).toBe(28);
    expect(daysInMonth('2028-02')).toBe(29);
  });

  it('counts leave in half-day units', () => {
    expect(leaveUnits('2026-10-12', '2026-10-14', false, new Set())).toBe(6);
    expect(leaveUnits('2026-10-12', '2026-10-12', true, new Set())).toBe(1);
    expect(leaveUnits('2026-10-04', '2026-10-04', false, new Set())).toBe(0); // a Sunday
    expect([unitsAsDays(6), unitsAsDays(5), unitsAsDays(1)]).toEqual(['3', '2.5', '0.5']);
  });

  it('cuts pay only for absence, half days and unpaid leave', () => {
    expect(unpaidUnits('present', true)).toBe(0);
    expect(unpaidUnits('absent', true)).toBe(2);
    expect(unpaidUnits('half', true)).toBe(1);
    expect([unpaidUnits('leave', true), unpaidUnits('leave', false)]).toEqual([0, 2]);
    expect([unpaidUnits('half_leave', true), unpaidUnits('half_leave', false)]).toEqual([0, 1]);
  });

  it('works out a month’s pay in whole rupees', () => {
    const base = { monthly: 31000, days: 31, advance_recovered: 0, other_deduction: 0, bonus: 0 };
    expect(salaryFor({ ...base, unpaid_units: 0 })).toEqual({ deduction: 0, net: 31000 });
    expect(salaryFor({ ...base, unpaid_units: 6 })).toEqual({ deduction: 3000, net: 28000 });
    expect(salaryFor({ ...base, unpaid_units: 1 }).deduction).toBe(500);
    // 10,000 over 30 days: a day is 333.33, so one day rounds to 333 and three to 1,000.
    expect(salaryFor({ ...base, monthly: 10000, days: 30, unpaid_units: 2 }).deduction).toBe(333);
    expect(salaryFor({ ...base, monthly: 10000, days: 30, unpaid_units: 6 }).deduction).toBe(1000);
    // Never more than the salary, and the other amounts are added and taken off as given.
    expect(salaryFor({ ...base, unpaid_units: 80 }).deduction).toBe(31000);
    expect(
      salaryFor({
        ...base,
        unpaid_units: 6,
        advance_recovered: 2000,
        other_deduction: 100,
        bonus: 500,
      }).net,
    ).toBe(31000 - 3000 - 2000 - 100 + 500);
  });
});

let owner: Client;
let manager: Client;
let counter: Client;
let asha: number;
let bala: number;
const today = todayIST();

async function addStaff(name: string, branch = 1): Promise<number> {
  const res = await owner.post('/staff', { name, designation: 'Teacher', branch_id: branch });
  expect(res.status, JSON.stringify(res.data)).toBe(200);
  const row = await env.DB.prepare('SELECT id FROM staff WHERE name = ?')
    .bind(name)
    .first<{ id: number }>();
  return row!.id;
}
const mark = (client: Client, date: string, marks: { staff_id: number; status: string }[]) =>
  client.put('/hr/attendance', { branch_id: 1, date, marks });
const typeId = async (code: string) =>
  (await env.DB.prepare('SELECT id FROM leave_types WHERE code = ?')
    .bind(code)
    .first<{ id: number }>())!.id;
const statusOn = async (staff: number, date: string) =>
  (
    await env.DB.prepare('SELECT status FROM staff_attendance WHERE staff_id = ? AND date = ?')
      .bind(staff, date)
      .first<{ status: string }>()
  )?.status ?? null;
const sheet = async (month = '2026-10') =>
  (await owner.get(`/hr/salary/sheet?month=${month}&branch_id=1`)).data.rows as any[];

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
  asha = await addStaff('Asha Teacher');
  bala = await addStaff('Bala Teacher');
});

describe('staff attendance', () => {
  it('marks a day for several people, and can be corrected', async () => {
    const res = await mark(manager, '2026-10-05', [
      { staff_id: asha, status: 'absent' },
      { staff_id: bala, status: 'present' },
    ]);
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    expect((await mark(manager, '2026-10-05', [{ staff_id: bala, status: 'half' }])).status).toBe(
      200,
    );
    const day = (await manager.get('/hr/attendance?branch_id=1&date=2026-10-05')).data;
    expect(day.day_off).toBeNull();
    expect(day.rows.map((r: any) => [r.name, r.status])).toEqual([
      ['Asha Teacher', 'absent'],
      ['Bala Teacher', 'half'],
    ]);
  });

  it('has nothing to mark on a Sunday, a holiday or a day that has not come', async () => {
    expect(
      (await mark(manager, '2026-10-04', [{ staff_id: asha, status: 'present' }])).status,
    ).toBe(400);
    expect(
      (await mark(manager, addDays(today, 1), [{ staff_id: asha, status: 'present' }])).status,
    ).toBe(400);
    // A mark made before the holiday was entered is dropped when the holiday is added.
    expect((await mark(manager, '2026-10-20', [{ staff_id: asha, status: 'absent' }])).status).toBe(
      200,
    );
    const res = await manager.post('/hr/holidays', {
      branch_ids: [1],
      date: '2026-10-20',
      name: 'Deepawali',
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    expect(await statusOn(asha, '2026-10-20')).toBeNull();
    const refused = await mark(manager, '2026-10-20', [{ staff_id: asha, status: 'present' }]);
    expect(refused.status).toBe(400);
    expect(refused.data.error).toMatch(/Deepawali is a day off/);
    expect((await manager.get('/hr/attendance?branch_id=1&date=2026-10-20')).data.day_off).toBe(
      'Deepawali',
    );
    expect((await manager.get('/hr/attendance?branch_id=1&date=2026-10-04')).data.day_off).toBe(
      'Sunday',
    );
    expect(
      (await manager.post('/hr/holidays', { branch_ids: [1], date: '2026-10-04', name: 'X' }))
        .status,
    ).toBe(400);
  });

  it('is for admin and management, in their own schools only', async () => {
    expect((await counter.get('/hr/attendance?branch_id=1')).status).toBe(403);
    expect(
      (await mark(counter, '2026-10-06', [{ staff_id: asha, status: 'present' }])).status,
    ).toBe(403);
    expect((await owner.post('/branches', { name: 'Kannauj', code: 'KNJ' })).status).toBe(200);
    const other = await addStaff('Other School', 2);
    // Marked under school 1, a person of school 2 is simply not saved.
    const res = await mark(manager, '2026-10-06', [{ staff_id: other, status: 'absent' }]);
    expect(res.data.saved).toBe(0);
    const inKmg = await signIn('manager', 'manager-pass-1', 1);
    expect((await inKmg.get('/hr/attendance?branch_id=2')).status).toBe(403);
    expect(
      (
        await inKmg.post('/hr/leave/requests', {
          staff_id: other,
          leave_type_id: await typeId('CL'),
          from_date: '2026-10-07',
          to_date: '2026-10-07',
        })
      ).status,
    ).toBe(403);
  });
});

describe('leave', () => {
  it('comes with casual, sick and unpaid leave, which only the admin can change', async () => {
    const types = (await manager.get('/hr/leave/types')).data;
    expect(types.map((t: any) => [t.code, t.yearly_days, t.paid])).toEqual([
      ['CL', 12, 1],
      ['SL', 6, 1],
      ['LWP', 0, 0],
    ]);
    const body = { code: 'EL', name: 'Earned leave', yearly_days: 10, paid: true };
    expect((await manager.post('/hr/leave/types', body)).status).toBe(403);
    expect((await owner.post('/hr/leave/types', body)).status).toBe(200);
    expect((await owner.post('/hr/leave/types', body)).status).toBe(409);
  });

  it('enters agreed leave and writes it into the register', async () => {
    const res = await manager.post('/hr/leave/requests', {
      staff_id: asha,
      leave_type_id: await typeId('CL'),
      from_date: '2026-10-12',
      to_date: '2026-10-14',
      reason: 'Family function',
      approve: true,
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    for (const d of ['2026-10-12', '2026-10-13', '2026-10-14'])
      expect(await statusOn(asha, d)).toBe('leave');
    // A day on approved leave is not overwritten by marking it by hand.
    await mark(manager, '2026-10-12', [{ staff_id: asha, status: 'present' }]);
    expect(await statusOn(asha, '2026-10-12')).toBe('leave');
    const list = (await manager.get('/hr/leave/requests?staff_id=' + asha)).data;
    expect(list[0]).toMatchObject({
      status: 'approved',
      units: 6,
      leave_type: 'Casual leave',
      decided_by_name: 'Manager',
    });
  });

  it('skips Sundays and holidays, and refuses overlapping or empty leave', async () => {
    // 19 to 21 October with Deepawali on the 20th: two working days, without pay.
    const res = await manager.post('/hr/leave/requests', {
      staff_id: asha,
      leave_type_id: await typeId('LWP'),
      from_date: '2026-10-19',
      to_date: '2026-10-21',
      approve: true,
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    expect(await statusOn(asha, '2026-10-20')).toBeNull();
    expect(await statusOn(asha, '2026-10-21')).toBe('leave');
    const again = await manager.post('/hr/leave/requests', {
      staff_id: asha,
      leave_type_id: await typeId('SL'),
      from_date: '2026-10-21',
      to_date: '2026-10-22',
    });
    expect(again.status).toBe(409);
    const sunday = await manager.post('/hr/leave/requests', {
      staff_id: asha,
      leave_type_id: await typeId('SL'),
      from_date: '2026-10-25',
      to_date: '2026-10-25',
    });
    expect(sunday.status).toBe(400);
    expect(sunday.data.error).toMatch(/no working day/);
  });

  it('takes a half day, and keeps to the yearly limit', async () => {
    const half = await manager.post('/hr/leave/requests', {
      staff_id: bala,
      leave_type_id: await typeId('SL'),
      from_date: '2026-10-06',
      to_date: '2026-10-06',
      half_day: true,
      approve: true,
    });
    expect(half.status, JSON.stringify(half.data)).toBe(200);
    expect(await statusOn(bala, '2026-10-06')).toBe('half_leave');
    // Asha has used 3 of 12 casual days; 12 more working days do not fit.
    const tooMany = await manager.post('/hr/leave/requests', {
      staff_id: asha,
      leave_type_id: await typeId('CL'),
      from_date: '2026-11-02',
      to_date: '2026-11-14',
    });
    expect(tooMany.status).toBe(400);
    expect(tooMany.data.error).toMatch(/has 9 days of Casual leave left.*needs 12/);
    const balances = (await manager.get('/hr/leave/balances?session_id=1&branch_id=1')).data;
    const mine = balances.find((b: any) => b.staff_id === asha).types;
    expect(mine.find((t: any) => t.code === 'CL')).toMatchObject({
      quota_units: 24,
      used_units: 6,
    });
    expect(mine.find((t: any) => t.code === 'LWP')).toMatchObject({
      quota_units: 0,
      used_units: 4,
    });
  });

  it('can wait for a decision, be rejected, approved or cancelled', async () => {
    const ask = async (from: string, to: string) =>
      (
        await manager.post('/hr/leave/requests', {
          staff_id: bala,
          leave_type_id: await typeId('CL'),
          from_date: from,
          to_date: to,
        })
      ).data.id as number;
    const a = await ask('2026-10-27', '2026-10-27');
    expect(await statusOn(bala, '2026-10-27')).toBeNull(); // pending: nothing in the register yet
    expect(
      (await manager.post(`/hr/leave/requests/${a}/decide`, { approve: false, note: 'Exam week' }))
        .status,
    ).toBe(200);
    expect((await manager.post(`/hr/leave/requests/${a}/decide`, { approve: true })).status).toBe(
      409,
    );
    const b = await ask('2026-10-28', '2026-10-29');
    expect((await manager.post(`/hr/leave/requests/${b}/decide`, { approve: true })).status).toBe(
      200,
    );
    expect(await statusOn(bala, '2026-10-29')).toBe('leave');
    expect((await manager.post(`/hr/leave/requests/${b}/cancel`, { reason: '' })).status).toBe(400);
    expect(
      (await manager.post(`/hr/leave/requests/${b}/cancel`, { reason: 'Came to school' })).status,
    ).toBe(200);
    expect(await statusOn(bala, '2026-10-29')).toBeNull();
    const used = (await manager.get('/hr/leave/balances?session_id=1&branch_id=1')).data
      .find((x: any) => x.staff_id === bala)
      .types.find((t: any) => t.code === 'CL').used_units;
    expect(used).toBe(0);
  });

  it('must fall inside one session', async () => {
    const res = await manager.post('/hr/leave/requests', {
      staff_id: bala,
      leave_type_id: await typeId('LWP'),
      from_date: '2027-03-30',
      to_date: '2027-04-02',
    });
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/one session/);
  });
});

describe('salary', () => {
  it('is for the admin only', async () => {
    expect((await manager.get('/hr/salary/sheet?month=2026-10')).status).toBe(403);
    expect((await manager.put(`/hr/salary/staff/${asha}`, { monthly_salary: 1 })).status).toBe(403);
    expect((await manager.get('/hr/reports/salary?month=2026-10')).status).toBe(403);
    expect((await manager.get('/hr/reports/register?month=2026-10')).status).toBe(200);
  });

  it('works the month out from the register, the same way as the pure rule', async () => {
    expect((await owner.put(`/hr/salary/staff/${asha}`, { monthly_salary: 31000 })).status).toBe(
      200,
    );
    expect((await owner.put(`/hr/salary/staff/${bala}`, { monthly_salary: 31000 })).status).toBe(
      200,
    );
    const rows = await sheet();
    const a = rows.find((r) => r.staff_id === asha);
    const b = rows.find((r) => r.staff_id === bala);
    // Asha: one day absent (2) + two days without pay (4); casual leave costs nothing.
    expect(a).toMatchObject({ monthly: 31000, unpaid_units: 6, deduction: 3000, slip: null });
    // Bala: one half day (1); the half day of sick leave is paid.
    expect(b).toMatchObject({ unpaid_units: 1, deduction: 500 });
    // October has 26 working days (27 less Deepawali); most are not marked.
    expect(a.unmarked_days).toBe(26 - 6);
    // SQL and the pure function agree for every mark in the register.
    const marks = await env.DB.prepare(
      `SELECT a.staff_id, a.status, COALESCE(lt.paid, 1) AS paid FROM staff_attendance a
         LEFT JOIN leave_requests lr ON lr.id = a.leave_request_id LEFT JOIN leave_types lt ON lt.id = lr.leave_type_id
        WHERE a.date BETWEEN '2026-10-01' AND '2026-10-31'`,
    ).all<{ staff_id: number; status: any; paid: number }>();
    const pure = (id: number) =>
      marks.results
        .filter((m) => m.staff_id === id)
        .reduce((n, m) => n + unpaidUnits(m.status, m.paid === 1), 0);
    expect([a.unpaid_units, b.unpaid_units]).toEqual([pure(asha), pure(bala)]);
  });

  it('gives an advance and takes it back from the salary', async () => {
    expect(
      (
        await owner.post('/hr/salary/advances', {
          staff_id: asha,
          date: '2026-10-10',
          amount: 5000,
          note: 'Festival',
        })
      ).status,
    ).toBe(200);
    expect((await sheet()).find((r) => r.staff_id === asha).advance_due).toBe(5000);
    const pay = (over = {}) =>
      owner.post('/hr/salary/slips', {
        staff_id: asha,
        month: '2026-10',
        paid_date: '2026-11-01',
        mode: 'cash',
        ...over,
      });
    expect((await pay({ advance_recovered: 6000 })).status).toBe(400);
    expect((await pay({ mode: 'upi' })).status).toBe(400); // needs a reference
    expect((await pay({ other_deduction: 40000 })).status).toBe(400); // more than the salary
    const res = await pay({ advance_recovered: 2000, bonus: 500 });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    const slip = (await owner.get(`/hr/salary/slips/${res.data.id}`)).data;
    expect(slip).toMatchObject({
      monthly_salary: 31000,
      days_in_month: 31,
      unpaid_units: 6,
      deduction: 3000,
      advance_recovered: 2000,
      bonus: 500,
      net: 26500,
      paid_by_name: 'Owner',
    });
    expect((await pay()).status).toBe(409); // one payslip a month
    const row = (await sheet()).find((r) => r.staff_id === asha);
    expect(row.advance_due).toBe(3000);
    expect(row.slip.net).toBe(26500);
  });

  it('closes the month for that person once it is paid', async () => {
    const closed = await mark(manager, '2026-10-07', [{ staff_id: asha, status: 'absent' }]);
    expect(closed.status).toBe(409);
    expect(closed.data.error).toMatch(/Salary is already paid for Asha Teacher \(2026-10\)/);
    const leave = (await manager.get('/hr/leave/requests?staff_id=' + asha)).data.find(
      (r: any) => r.units === 6,
    );
    expect(
      (await manager.post(`/hr/leave/requests/${leave.id}/cancel`, { reason: 'Mistake' })).status,
    ).toBe(409);
    // Saving the day again without changing Asha's mark is fine, with other people in it too.
    const same = await mark(manager, '2026-10-05', [
      { staff_id: asha, status: 'absent' },
      { staff_id: bala, status: 'half' },
    ]);
    expect(same.status, JSON.stringify(same.data)).toBe(200);
    expect(
      (await mark(manager, '2026-10-08', [{ staff_id: asha, status: 'present' }])).status,
    ).toBe(200);
    // Bala's October is not paid, so it stays open.
    expect(
      (await mark(manager, '2026-10-07', [{ staff_id: bala, status: 'present' }])).status,
    ).toBe(200);
  });

  it('never deletes a payslip or an advance: they are cancelled with a reason', async () => {
    const advance = (await owner.get('/hr/salary/advances?staff_id=' + asha)).data[0];
    const early = await owner.post(`/hr/salary/advances/${advance.id}/cancel`, {
      reason: 'Mistake',
    });
    expect(early.status).toBe(409); // part of it was already taken back
    const slip = (await sheet()).find((r) => r.staff_id === asha).slip;
    expect((await owner.post(`/hr/salary/slips/${slip.id}/cancel`, { reason: '' })).status).toBe(
      400,
    );
    expect(
      (await owner.post(`/hr/salary/slips/${slip.id}/cancel`, { reason: 'Wrong amount' })).status,
    ).toBe(200);
    expect(
      (await owner.post(`/hr/salary/slips/${slip.id}/cancel`, { reason: 'Again' })).status,
    ).toBe(409);
    expect((await owner.get(`/hr/salary/slips/${slip.id}`)).data).toMatchObject({
      cancel_reason: 'Wrong amount',
      net: 26500,
    });
    const row = (await sheet()).find((r) => r.staff_id === asha);
    expect(row).toMatchObject({ slip: null, advance_due: 5000 });
    // The month is open again, and the advance can now be cancelled.
    expect(
      (await mark(manager, '2026-10-07', [{ staff_id: asha, status: 'present' }])).status,
    ).toBe(200);
    expect(
      (await owner.post(`/hr/salary/advances/${advance.id}/cancel`, { reason: 'Mistake' })).status,
    ).toBe(200);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM salary_advances').first()).toEqual({
      n: 1,
    });
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM salary_slips').first()).toEqual({
      n: 1,
    });
  });

  it('needs a salary to be set, and no month that has not started', async () => {
    const cara = await addStaff('Cara Teacher');
    const body = { staff_id: cara, month: '2026-10', paid_date: '2026-11-01', mode: 'cash' };
    const res = await owner.post('/hr/salary/slips', body);
    expect(res.status).toBe(400);
    expect(res.data.error).toMatch(/Set the monthly salary/);
    const next = addDays(`${today.slice(0, 7)}-28`, 10).slice(0, 7);
    expect(
      (await owner.post('/hr/salary/slips', { ...body, staff_id: bala, month: next })).status,
    ).toBe(400);
  });
});

describe('staff reports', () => {
  it('shows the month like the paper register', async () => {
    const r = (await manager.get('/hr/reports/register?month=2026-10&branch_id=1')).data;
    expect(r.columns).toHaveLength(2 + 31 + 4);
    const a = r.rows.find((x: any) => x.name === 'Asha Teacher');
    expect([a.d4, a.d5, a.d12, a.d20, a.d21, a.d1]).toEqual(['S', 'A', 'L', 'Hol', 'L', '']);
    expect(a).toMatchObject({ absent: 1, leave: 5 });
    const b = r.rows.find((x: any) => x.name === 'Bala Teacher');
    expect([b.d5, b.d6]).toEqual(['H', 'HL']);
  });

  it('lists leave, balances, the salary register and advances', async () => {
    const leave = (await manager.get('/hr/reports/leave?from=2026-10-01&to=2026-10-31')).data;
    expect(leave.rows.length).toBeGreaterThanOrEqual(4);
    const balances = (await manager.get('/hr/reports/balances?session_id=1')).data;
    const a = balances.rows.find((x: any) => x.name === 'Asha Teacher');
    const cl = await typeId('CL');
    expect([a[`used_${cl}`], a[`left_${cl}`]]).toEqual([3, 9]);
    expect(
      (
        await owner.post('/hr/salary/slips', {
          staff_id: bala,
          month: '2026-10',
          paid_date: '2026-11-01',
          mode: 'cash',
        })
      ).status,
    ).toBe(200);
    const salary = (await owner.get('/hr/reports/salary?month=2026-10')).data;
    expect(salary.rows).toMatchObject([
      { name: 'Bala Teacher', monthly_salary: 31000, deduction: 500, net: 30500 },
    ]);
    expect((await owner.get('/hr/reports/advances')).data.rows).toEqual([]);
  });
});

describe('fixes found in review', () => {
  it('does not pay the days before a person joined', async () => {
    expect(unitsBeforeJoining(null, '2026-11')).toBe(0);
    expect(unitsBeforeJoining('2026-10-15', '2026-11')).toBe(0);
    expect(unitsBeforeJoining('2026-11-01', '2026-11')).toBe(0);
    expect(unitsBeforeJoining('2026-11-16', '2026-11')).toBe(30); // 15 days
    expect(unitsBeforeJoining('2026-12-01', '2026-11')).toBe(60); // the whole month
    const res = await owner.post('/staff', {
      name: 'Late Joiner',
      branch_id: 1,
      joining_date: '2026-10-16',
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    const late = (await env.DB.prepare("SELECT id FROM staff WHERE name = 'Late Joiner'").first<{
      id: number;
    }>())!.id;
    await owner.put(`/hr/salary/staff/${late}`, { monthly_salary: 31000 });
    // Not marked before joining; October pays 16 of 31 days; September not at all.
    expect(
      (await mark(manager, '2026-10-05', [{ staff_id: late, status: 'absent' }])).data.saved,
    ).toBe(0);
    expect((await sheet()).find((r) => r.staff_id === late)).toMatchObject({
      unpaid_units: 30,
      deduction: 15000,
    });
    const sept = await owner.post('/hr/salary/slips', {
      staff_id: late,
      month: '2026-09',
      paid_date: '2026-11-01',
      mode: 'cash',
    });
    expect(sept.status).toBe(400);
    expect(sept.data.error).toMatch(/joined on 2026-10-16/);
  });

  it('pays the last month of someone who has been switched off', async () => {
    const res = await owner.post('/staff', { name: 'Leaving Soon', branch_id: 1 });
    expect(res.status).toBe(200);
    const row = (await env.DB.prepare("SELECT id FROM staff WHERE name = 'Leaving Soon'").first<{
      id: number;
    }>())!;
    await owner.put(`/hr/salary/staff/${row.id}`, { monthly_salary: 12000 });
    await env.DB.prepare('UPDATE staff SET active = 0 WHERE id = ?').bind(row.id).run();
    const pay = await owner.post('/hr/salary/slips', {
      staff_id: row.id,
      month: '2026-10',
      paid_date: '2026-11-01',
      mode: 'cash',
    });
    expect(pay.status, JSON.stringify(pay.data)).toBe(200);
  });

  it('cannot take the same advance back twice when two payslips are saved together', async () => {
    const res = await owner.post('/staff', { name: 'Two Slips', branch_id: 1 });
    expect(res.status).toBe(200);
    const id = (await env.DB.prepare("SELECT id FROM staff WHERE name = 'Two Slips'").first<{
      id: number;
    }>())!.id;
    await owner.put(`/hr/salary/staff/${id}`, { monthly_salary: 31000 });
    await owner.post('/hr/salary/advances', { staff_id: id, date: '2026-09-01', amount: 5000 });
    const pay = (month: string) =>
      owner.post('/hr/salary/slips', {
        staff_id: id,
        month,
        advance_recovered: 5000,
        paid_date: '2026-11-01',
        mode: 'cash',
      });
    const both = await Promise.all([pay('2026-09'), pay('2026-10')]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const due = await env.DB.prepare(
      'SELECT COALESCE(SUM(advance_recovered), 0) AS n FROM salary_slips WHERE staff_id = ? AND cancelled_at IS NULL',
    )
      .bind(id)
      .first<{ n: number }>();
    expect(due!.n).toBe(5000);
  });

  it('keeps past pay the same when a leave type is later made unpaid', async () => {
    const res = await owner.post('/staff', { name: 'Type Flip', branch_id: 1 });
    expect(res.status).toBe(200);
    const id = (await env.DB.prepare("SELECT id FROM staff WHERE name = 'Type Flip'").first<{
      id: number;
    }>())!.id;
    await owner.put(`/hr/salary/staff/${id}`, { monthly_salary: 31000 });
    const sl = await typeId('SL');
    expect(
      (
        await manager.post('/hr/leave/requests', {
          staff_id: id,
          leave_type_id: sl,
          from_date: '2026-10-22',
          to_date: '2026-10-23',
          approve: true,
        })
      ).status,
    ).toBe(200);
    expect((await sheet()).find((r) => r.staff_id === id).unpaid_units).toBe(0);
    expect(
      (
        await owner.put(`/hr/leave/types/${sl}`, {
          code: 'SL',
          name: 'Sick leave',
          yearly_days: 6,
          paid: false,
        })
      ).status,
    ).toBe(200);
    expect((await sheet()).find((r) => r.staff_id === id).unpaid_units).toBe(0); // still paid, as when it was taken
    await owner.put(`/hr/leave/types/${sl}`, {
      code: 'SL',
      name: 'Sick leave',
      yearly_days: 6,
      paid: true,
    });
    // A leave type that does not exist: 404 and nothing in the activity log.
    const before = (await env.DB.prepare('SELECT COUNT(*) AS n FROM audit_log').first<{
      n: number;
    }>())!.n;
    expect(
      (
        await owner.put('/hr/leave/types/99999', {
          code: 'ZZ',
          name: 'Nope',
          yearly_days: 1,
          paid: true,
        })
      ).status,
    ).toBe(404);
    expect(
      (await env.DB.prepare('SELECT COUNT(*) AS n FROM audit_log').first<{ n: number }>())!.n,
    ).toBe(before);
  });

  it('gives a day of leave back when that day becomes a holiday', async () => {
    const res = await owner.post('/staff', { name: 'Holiday Leave', branch_id: 1 });
    expect(res.status).toBe(200);
    const id = (await env.DB.prepare("SELECT id FROM staff WHERE name = 'Holiday Leave'").first<{
      id: number;
    }>())!.id;
    await owner.put(`/hr/salary/staff/${id}`, { monthly_salary: 31000 });
    const lwp = await typeId('LWP');
    // Three days without pay, 12 to 14 November 2026 (Thursday to Saturday); one day on the 17th.
    expect(
      (
        await manager.post('/hr/leave/requests', {
          staff_id: id,
          leave_type_id: lwp,
          from_date: '2026-11-12',
          to_date: '2026-11-14',
          approve: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await manager.post('/hr/leave/requests', {
          staff_id: id,
          leave_type_id: lwp,
          from_date: '2026-11-17',
          to_date: '2026-11-17',
          approve: true,
        })
      ).status,
    ).toBe(200);
    expect((await sheet('2026-11')).find((r) => r.staff_id === id).unpaid_units).toBe(8);
    expect(
      (
        await manager.post('/hr/holidays', {
          branch_ids: [1],
          date: '2026-11-13',
          name: 'Local holiday',
        })
      ).status,
    ).toBe(200);
    expect(
      (await manager.post('/hr/holidays', { branch_ids: [1], date: '2026-11-17', name: 'Another' }))
        .status,
    ).toBe(200);
    expect((await sheet('2026-11')).find((r) => r.staff_id === id).unpaid_units).toBe(4);
    const list = (await manager.get('/hr/leave/requests?staff_id=' + id)).data;
    expect(list.map((r: any) => [r.from_date, r.units, r.status])).toEqual([
      ['2026-11-17', 2, 'cancelled'],
      ['2026-11-12', 4, 'approved'],
    ]);
  });
});
