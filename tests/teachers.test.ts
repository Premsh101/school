import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIST } from '../src/shared/dates';
import { isSunday } from '../src/shared/hr';
import { normalizeUsername } from '../src/shared/schemas';
import { addLogin, Client, OWNER, sectionId, setupSchool, signIn } from './helpers';

let owner: Client;
let manager: Client;
let teacher: Client; // class teacher of Class 1 A, teaches Maths in Class 2 A
let both: Client; // teacher who also works the fee counter
let staff: Record<string, number> = {};
const ids: Record<string, number> = {};
let c1: number;
let c2: number;
let c3: number;
const today = todayIST();

async function addStaff(name: string, phone: string) {
  const res = await owner.post('/staff', { name, phone, branch_id: 1, designation: 'Teacher' });
  expect(res.status, JSON.stringify(res.data)).toBe(200);
  const row = await env.DB.prepare('SELECT id FROM staff WHERE name = ?')
    .bind(name)
    .first<{ id: number }>();
  staff[name] = row!.id;
}
async function addStudent(name: string, classId: number, roll: number) {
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
/** The teacher has chosen their own password already (that first step is tested in auth tests). */
const firstStepDone = (username: string) =>
  env.DB.prepare('UPDATE users SET must_change_password = 0 WHERE username = ?')
    .bind(username)
    .run();

beforeAll(async () => {
  owner = await setupSchool();
  await addLogin(owner, {
    username: 'manager',
    name: 'Manager',
    role: 'management',
    password: 'manager-pass-1',
  });
  manager = await signIn('manager', 'manager-pass-1', null);
  staff = {};
  await addStaff('Nilima', '98765 11111');
  await addStaff('Virendra', '9876522222');
  await addStaff('Farhat', '9876533333');
  c1 = await sectionId(1, 4);
  c2 = await sectionId(1, 5);
  c3 = await sectionId(1, 6);
  await addStudent('Asha', 4, 1);
  await addStudent('Bala', 4, 2);
  await addStudent('Dev', 5, 1);
  await addStudent('Esha', 6, 1);
});

describe('phone numbers as usernames', () => {
  it('reads a mobile number written any way as its ten digits', () => {
    expect(normalizeUsername('+91 98765 11111')).toBe('9876511111');
    expect(normalizeUsername('098765-11111')).toBe('9876511111');
    expect(normalizeUsername('919876511111')).toBe('9876511111');
    expect(normalizeUsername(' Admin@SPS.com ')).toBe('admin@sps.com');
    expect(normalizeUsername('12345')).toBe('12345');
  });
});

describe('teacher logins', () => {
  it('are made by the admin for a staff member, with the phone number as username', async () => {
    const res = await owner.post('/users', {
      username: '+91 98765 11111',
      name: 'Nilima',
      role: 'teacher',
      staff_id: staff.Nilima,
      password: 'first-pass-1',
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    const users = (await owner.get('/users')).data;
    const nilima = users.find((u: any) => u.name === 'Nilima');
    // No school ticked: the staff member's school.
    expect(nilima).toMatchObject({
      username: '9876511111',
      role: 'teacher',
      extra_roles: [],
      staff_id: staff.Nilima,
      branch_ids: [1],
      must_change_password: 1,
    });
    // The first sign-in works with the number written another way; a new password comes first.
    const first = await signIn('098765-11111', 'first-pass-1', 1);
    expect((await first.get('/teachers/mine?session_id=1')).status).toBe(403);
    await firstStepDone('9876511111');
    teacher = await signIn('9876511111', 'first-pass-1', 1);
  });

  it('keeps working for a login made earlier with a phone-like username', async () => {
    await addLogin(owner, {
      username: 'old-login',
      name: 'Old',
      role: 'accountant',
      password: 'old-pass-12',
      branch_ids: [1],
    });
    // As if it had been saved before phone sign-in existed.
    await env.DB.prepare(
      "UPDATE users SET username = '09876599999' WHERE username = 'old-login'",
    ).run();
    const old = await signIn('09876599999', 'old-pass-12', 1);
    expect((await old.get('/bootstrap')).data.user.name).toBe('Old');
  });

  it('need a staff member, one login each, and only a teacher gets the accountant role too', async () => {
    const base = { name: 'X', password: 'first-pass-1' };
    expect((await owner.post('/users', { ...base, username: 'xx1', role: 'teacher' })).status).toBe(
      400,
    );
    const twice = await owner.post('/users', {
      ...base,
      username: 'xx2',
      role: 'teacher',
      staff_id: staff.Nilima,
    });
    expect(twice.status).toBe(409);
    expect(
      (
        await owner.post('/users', {
          ...base,
          username: 'xx3',
          role: 'management',
          extra_roles: ['accountant'],
        })
      ).status,
    ).toBe(400);
    const res = await owner.post('/users', {
      username: '9876522222',
      name: 'Virendra',
      role: 'teacher',
      extra_roles: ['accountant'],
      staff_id: staff.Virendra,
      password: 'first-pass-1',
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    await firstStepDone('9876522222');
    both = await signIn('9876522222', 'first-pass-1', 1);
    const boot = (await both.get('/bootstrap')).data.user;
    expect(boot.roles).toEqual(['teacher', 'accountant']);
    expect(boot.permissions).toEqual(
      expect.arrayContaining(['fees.collect', 'attendance.mark', 'teaching.mine']),
    );
  });

  it('cannot be linked to a staff member by management', async () => {
    const login = await env.DB.prepare("SELECT id FROM users WHERE username = 'manager'").first<{
      id: number;
    }>();
    const res = await manager.put(`/staff/${staff.Farhat}`, {
      name: 'Farhat',
      phone: '9876533333',
      branch_id: 1,
      user_id: login!.id,
    });
    expect(res.status).toBe(200);
    const row = await env.DB.prepare('SELECT user_id FROM staff WHERE id = ?')
      .bind(staff.Farhat)
      .first();
    expect(row).toEqual({ user_id: null });
  });

  it('the admin resets the password, which is again a first password', async () => {
    const users = (await owner.get('/users')).data;
    const nilima = users.find((u: any) => u.name === 'Nilima');
    const res = await owner.put(`/users/${nilima.id}`, {
      username: nilima.username,
      name: 'Nilima',
      role: 'teacher',
      staff_id: staff.Nilima,
      branch_ids: [1],
      password: 'reset-pass-1',
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    expect((await teacher.get('/teachers/mine?session_id=1')).status).toBe(401);
    await firstStepDone('9876511111');
    teacher = await signIn('9876511111', 'reset-pass-1', 1);
  });
});

describe('class and subject teachers', () => {
  it('are set per class by the office', async () => {
    const put = (section: number, body: object) =>
      manager.put(`/teachers/classes/${section}`, { session_id: 1, ...body });
    expect(
      (
        await put(c1, {
          class_teacher_id: staff.Nilima,
          subjects: [{ subject: 'Hindi', staff_id: staff.Farhat }],
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await put(c2, {
          class_teacher_id: staff.Virendra,
          subjects: [{ subject: 'Maths', staff_id: staff.Nilima }],
        })
      ).status,
    ).toBe(200);
    expect((await put(c3, { class_teacher_id: null, subjects: [] })).status).toBe(200);
    expect(
      (
        await put(c3, {
          class_teacher_id: null,
          subjects: [
            { subject: 'Maths', staff_id: 1 },
            { subject: 'maths', staff_id: 1 },
          ],
        })
      ).status,
    ).toBe(400);
    const list = (await manager.get('/teachers/classes?branch_id=1&session_id=1')).data;
    const one = list.sections.find((s: any) => s.label === 'Class 1 A');
    expect(one).toMatchObject({
      students: 2,
      class_teacher: { staff_id: staff.Nilima, name: 'Nilima' },
      subjects: [{ subject: 'Hindi', name: 'Farhat' }],
    });
    expect(list.teachers.find((x: any) => x.name === 'Nilima').has_login).toBe(1);
    expect(
      (
        await teacher.put(`/teachers/classes/${c3}`, {
          session_id: 1,
          class_teacher_id: staff.Nilima,
          subjects: [],
        })
      ).status,
    ).toBe(403);
  });

  it('show each teacher their own classes', async () => {
    const mine = (await teacher.get('/teachers/mine?session_id=1')).data;
    expect(mine.staff).toMatchObject({ name: 'Nilima' });
    expect(mine.classes.map((x: any) => [x.label, x.students])).toEqual([['Class 1 A', 2]]);
    expect(mine.subjects.map((x: any) => [x.label, x.subject])).toEqual([['Class 2 A', 'Maths']]);
  });
});

describe('a teacher works only in their own classes', () => {
  it('attendance: the classes they teach only, and today only', async () => {
    // Class teacher of Class 1 A, subject teacher (Maths) in Class 2 A, nothing in Class 3 A.
    const o = (await teacher.get('/attendance/overview?branch_id=1&session_id=1')).data;
    expect(o.sections.map((s: any) => s.label)).toEqual(['Class 1 A', 'Class 2 A']);
    expect((await teacher.get(`/attendance/day?session_id=1&section_id=${c2}`)).status).toBe(200);
    expect((await teacher.get(`/attendance/day?session_id=1&section_id=${c3}`)).status).toBe(403);
    const save = (section: number, date: string) =>
      teacher.put('/attendance/day', { session_id: 1, section_id: section, date, marks: [] });
    expect((await save(c3, today)).status).toBe(403);
    if (!isSunday(today)) expect((await save(c2, today)).status).toBe(200);
    expect((await save(c1, addDays(today, -1))).status).toBe(403);
    if (!isSunday(today)) expect((await save(c1, today)).status).toBe(200);
    // Class teacher of Class 3 A in an older session does not make it hers today.
    const old = await env.DB.prepare(
      "INSERT INTO academic_sessions (name, start_year, start_month, is_current, created_at) VALUES ('2025-26', 2025, 4, 0, '') RETURNING id",
    ).first<{ id: number }>();
    await env.DB.prepare(
      'INSERT INTO class_teachers (session_id, section_id, staff_id) VALUES (?, ?, ?)',
    )
      .bind(old!.id, c3, staff.Nilima)
      .run();
    expect(
      (
        await teacher.put('/attendance/day', {
          session_id: old!.id,
          section_id: c3,
          date: today,
          marks: [],
        })
      ).status,
    ).toBe(403);
    // The office still corrects any day.
    const day = isSunday(addDays(today, -1)) ? addDays(today, -2) : addDays(today, -1);
    expect(
      (
        await manager.put('/attendance/day', {
          session_id: 1,
          section_id: c1,
          date: day,
          marks: [],
        })
      ).status,
    ).toBe(200);
    const r = (await teacher.get('/attendance/reports/percent?session_id=1')).data;
    expect(r.rows.map((x: any) => x.name)).toEqual(['Asha', 'Bala', 'Dev']);
  });

  it('marks: their classes; only the subjects they teach, all subjects of their own class', async () => {
    const exam = (
      await manager.post('/marks/exams', { branch_id: 1, session_id: 1, name: 'Unit test' })
    ).data.id;
    const papers = [
      { subject: 'Hindi', max_marks: 50, pass_marks: 17 },
      { subject: 'Maths', max_marks: 50, pass_marks: 17 },
    ];
    for (const cls of [4, 5, 6])
      expect(
        (await manager.put(`/marks/exams/${exam}/papers`, { class_id: cls, papers })).status,
      ).toBe(200);
    const detail = (await teacher.get(`/marks/exams/${exam}`)).data;
    expect(detail.sections.map((s: any) => s.label)).toEqual(['Class 1 A', 'Class 2 A']);
    expect((await teacher.get(`/marks/exams/${exam}/sheet?section_id=${c3}`)).status).toBe(403);
    const sheet2 = (await teacher.get(`/marks/exams/${exam}/sheet?section_id=${c2}`)).data;
    const paper = (s: any, name: string) => s.papers.find((p: any) => p.subject === name).id;
    expect(sheet2.my_papers).toEqual([paper(sheet2, 'Maths')]);
    const enter = (section: number, paperId: number, enrolment: number) =>
      teacher.put(`/marks/exams/${exam}/marks`, {
        section_id: section,
        paper_id: paperId,
        marks: [{ enrolment_id: enrolment, marks: 40 }],
      });
    expect((await enter(c2, paper(sheet2, 'Maths'), ids.Dev!)).status).toBe(200);
    const hindi = await enter(c2, paper(sheet2, 'Hindi'), ids.Dev!);
    expect(hindi.status).toBe(403);
    expect(hindi.data.error).toMatch(/only for the subjects you teach/);
    const sheet1 = (await teacher.get(`/marks/exams/${exam}/sheet?section_id=${c1}`)).data;
    expect(sheet1.my_papers).toBeNull();
    expect((await enter(c1, paper(sheet1, 'Hindi'), ids.Asha!)).status).toBe(200);
    expect((await teacher.get(`/marks/card/${ids.Esha}`)).status).toBe(403);
    expect((await teacher.get(`/marks/card/${ids.Asha}`)).status).toBe(200);
    expect(
      (await teacher.post('/marks/exams', { branch_id: 1, session_id: 1, name: 'Mine' })).status,
    ).toBe(403);
  });

  it('fee reminders: their own class, and the whole class list on request', async () => {
    const l = (await teacher.get('/fees/reminders?session_id=1')).data;
    expect(l.rows.map((r: any) => r.name).sort()).toEqual(['Asha', 'Bala']);
    const all = (await teacher.get(`/fees/reminders?session_id=1&section_id=${c1}&everyone=1`))
      .data;
    expect(all.rows.map((r: any) => r.name)).toEqual(['Asha', 'Bala']);
    expect((await teacher.get(`/fees/reminders?session_id=1&section_id=${c2}`)).status).toBe(403);
    expect(
      (await teacher.post('/fees/reminders', { enrolment_id: ids.Dev, channel: 'whatsapp' }))
        .status,
    ).toBe(403);
    expect(
      (await teacher.post('/fees/reminders', { enrolment_id: ids.Asha, channel: 'whatsapp' }))
        .status,
    ).toBe(200);
    // No fee counter for a plain teacher; the teacher-accountant has it for the whole school.
    expect((await teacher.get('/fees/collect?session_id=1')).status).toBe(403);
    expect((await teacher.get('/students?session_id=1')).status).toBe(403);
    expect((await both.get('/fees/collect?session_id=1')).status).toBe(200);
    expect((await both.get('/fees/reminders?session_id=1')).data.rows.length).toBe(4);
    // ...but marks attendance only in the class they are class teacher of.
    expect(
      (await both.get('/attendance/overview?branch_id=1&session_id=1')).data.sections.map(
        (s: any) => s.label,
      ),
    ).toEqual(['Class 2 A']);
  });
});

describe('a teacher’s own leave', () => {
  it('is asked for, waits for the office, and can be taken back while waiting', async () => {
    const me = (await teacher.get('/hr/leave/mine?session_id=1')).data;
    expect(me.staff.name).toBe('Nilima');
    const cl = me.types.find((t: any) => t.code === 'CL');
    const ask = await teacher.post('/hr/leave/mine', {
      leave_type_id: cl.id,
      from_date: '2027-01-11',
      to_date: '2027-01-12',
      reason: 'Family wedding',
      // Asking for approval or for someone else is ignored.
      approve: true,
      staff_id: staff.Farhat,
    });
    expect(ask.status, JSON.stringify(ask.data)).toBe(200);
    const after = (await teacher.get('/hr/leave/mine?session_id=1')).data;
    expect(after.requests.map((r: any) => [r.staff_name, r.status, r.units])).toEqual([
      ['Nilima', 'pending', 4],
    ]);
    const office = (await manager.get('/hr/leave/requests?status=pending')).data;
    expect(office.map((r: any) => r.staff_name)).toEqual(['Nilima']);
    expect((await teacher.post(`/hr/leave/mine/${ask.data.id}/cancel`, {})).status).toBe(200);
    expect((await teacher.get('/hr/leave/mine?session_id=1')).data.requests[0].status).toBe(
      'cancelled',
    );
    // Not the office's leave pages.
    expect((await teacher.get('/hr/leave/requests')).status).toBe(403);
    expect((await teacher.get('/hr/salary/sheet?month=2026-11')).status).toBe(403);
  });
});

describe('a teacher’s own day: check in and out, attendance, holidays, payslips', () => {
  it('checks in once and out once, which marks the day present', async () => {
    if (isSunday(today)) {
      expect((await teacher.post('/hr/me/check-in', {})).status).toBe(400);
      return;
    }
    expect((await teacher.post('/hr/me/check-out', {})).status).toBe(400); // not checked in
    const inn = await teacher.post('/hr/me/check-in', {});
    expect(inn.status, JSON.stringify(inn.data)).toBe(200);
    const again = await teacher.post('/hr/me/check-in', {});
    expect(again.status).toBe(409);
    expect(again.data.error).toMatch(/already checked in today at/);
    expect((await teacher.post('/hr/me/check-out', {})).status).toBe(200);
    expect((await teacher.post('/hr/me/check-out', {})).status).toBe(409);
    const me = (await teacher.get('/hr/me')).data;
    expect(me.today).toMatchObject({ date: today, status: 'present', day_off: null });
    expect(me.today.in_at).toBeTruthy();
    expect(me.today.out_at).toBeTruthy();
    // The office sees the times beside the name, and in the check-in report.
    const day = (await manager.get(`/hr/attendance?branch_id=1&date=${today}`)).data;
    expect(day.rows.find((r: any) => r.name === 'Nilima')).toMatchObject({ status: 'present' });
    expect(day.rows.find((r: any) => r.name === 'Nilima').in_at).toBeTruthy();
    const r = (await manager.get(`/hr/reports/checkins?month=${today.slice(0, 7)}`)).data;
    expect(r.rows.map((x: any) => x.name)).toEqual(['Nilima']);
    expect(r.rows[0].in_time).toMatch(/^\d\d:\d\d$/);
  });

  it('shows the month and the school’s holidays', async () => {
    expect(
      (
        await manager.post('/hr/holidays', {
          branch_ids: [1],
          date: '2027-01-26',
          name: 'Republic Day',
        })
      ).status,
    ).toBe(200);
    const me = (await teacher.get(`/hr/me?month=${today.slice(0, 7)}`)).data;
    expect(me.staff.name).toBe('Nilima');
    expect(me.days[0].date).toBe(today);
    expect(me.holidays).toEqual(
      expect.arrayContaining([{ date: '2027-01-26', name: 'Republic Day' }]),
    );
  });

  it('shows only their own payslips', async () => {
    const prev = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
    for (const id of [staff.Nilima, staff.Farhat])
      expect((await owner.put(`/hr/salary/staff/${id}`, { monthly_salary: 20000 })).status).toBe(
        200,
      );
    const pay = (id: number) =>
      owner.post('/hr/salary/slips', { staff_id: id, month: prev, paid_date: today, mode: 'cash' });
    const mine = await pay(staff.Nilima!);
    expect(mine.status, JSON.stringify(mine.data)).toBe(200);
    const other = await pay(staff.Farhat!);
    expect(other.status).toBe(200);
    const list = (await teacher.get('/hr/me/payslips')).data;
    expect(list.map((s: any) => [s.id, s.month])).toEqual([[mine.data.id, prev]]);
    expect((await teacher.get(`/hr/me/payslips/${mine.data.id}`)).data).toMatchObject({
      staff_name: 'Nilima',
      monthly_salary: 20000,
    });
    expect((await teacher.get(`/hr/me/payslips/${other.data.id}`)).status).toBe(404);
    expect((await teacher.get(`/hr/salary/slips/${mine.data.id}`)).status).toBe(403);
  });

  it('is for logins linked to a staff member', async () => {
    expect((await manager.get('/hr/me')).status).toBe(403);
    expect((await manager.post('/hr/me/check-in', {})).status).toBe(403);
  });
});

describe('a teacher’s periods today, and leave answered with a comment', () => {
  it('shows own periods, a class to cover for someone away, and classes given away', async () => {
    const tuesday = '2026-10-06';
    const g = (await manager.get('/timetable/grid?branch_id=1&session_id=1')).data;
    const P = (label: string) => g.periods.find((p: any) => p.label === label).id as number;
    const put = (body: object) =>
      manager.put('/timetable/entries', { branch_id: 1, session_id: 1, weekday: 0, ...body });
    expect(
      (await put({ period_id: P('I'), section_id: c1, subject: 'Maths', staff_id: staff.Virendra }))
        .status,
    ).toBe(200);
    expect(
      (await put({ period_id: P('II'), section_id: c2, subject: 'Maths', staff_id: staff.Nilima }))
        .status,
    ).toBe(200);
    expect(
      (
        await manager.put('/hr/attendance', {
          branch_id: 1,
          date: tuesday,
          marks: [{ staff_id: staff.Virendra, status: 'absent' }],
        })
      ).status,
    ).toBe(200);
    const arranged = await manager.put('/timetable/arrangements', {
      branch_id: 1,
      date: tuesday,
      period_id: P('I'),
      section_id: c1,
      absent_staff_id: staff.Virendra,
      substitute_staff_id: staff.Nilima,
    });
    expect(arranged.status, JSON.stringify(arranged.data)).toBe(200);
    const mine = (await teacher.get(`/timetable/mine?date=${tuesday}`)).data;
    expect(mine.away).toBe(false);
    expect(mine.periods.map((p: any) => [p.period, p.class, p.kind, p.other])).toEqual([
      ['I', 'Class 1', 'extra', 'Virendra'],
      ['II', 'Class 2', 'own', null],
    ]);
    const his = (await both.get(`/timetable/mine?date=${tuesday}`)).data;
    expect(his.away).toBe(true);
    expect(his.periods.map((p: any) => [p.period, p.kind, p.other])).toEqual([
      ['I', 'given', 'Nilima'],
    ]);
    expect((await teacher.get('/timetable/mine?date=2026-10-04')).data.day_off).toBe('Sunday');
  });

  it('gives the teacher the office’s comment on their leave', async () => {
    const me = (await teacher.get('/hr/leave/mine?session_id=1')).data;
    const sl = me.types.find((t: any) => t.code === 'SL');
    const ask = await teacher.post('/hr/leave/mine', {
      leave_type_id: sl.id,
      from_date: '2027-02-02',
      to_date: '2027-02-02',
    });
    expect(ask.status).toBe(200);
    expect(
      (
        await manager.post(`/hr/leave/requests/${ask.data.id}/decide`, {
          approve: false,
          note: 'Exams that week',
        })
      ).status,
    ).toBe(200);
    const after = (await teacher.get('/hr/leave/mine?session_id=1')).data.requests;
    expect(after.find((r: any) => r.id === ask.data.id)).toMatchObject({
      status: 'rejected',
      decision_note: 'Exams that week',
      decided_by_name: 'Manager',
    });
  });
});

describe('fixes from the review', () => {
  it('lists for reminding only students who are late in this round', async () => {
    const all = (await teacher.get(`/fees/reminders?session_id=1&section_id=${c1}&everyone=1`))
      .data;
    expect(all.rows.filter((r: any) => r.owing_now).length).toBe(all.total);
  });

  it('counts leave still waiting against what is left', async () => {
    const me = (await teacher.get('/hr/leave/mine?session_id=1')).data;
    const cl = me.types.find((t: any) => t.code === 'CL');
    expect(
      (
        await teacher.post('/hr/leave/mine', {
          leave_type_id: cl.id,
          from_date: '2027-03-02',
          to_date: '2027-03-02',
        })
      ).status,
    ).toBe(200);
    const after = (await teacher.get('/hr/leave/mine?session_id=1')).data;
    expect(after.balance.find((b: any) => b.code === 'CL').waiting_units).toBe(2);
  });

  it('does not check in someone the office marked absent', async () => {
    if (isSunday(today)) return;
    expect(
      (
        await manager.put('/hr/attendance', {
          branch_id: 1,
          date: today,
          marks: [{ staff_id: staff.Virendra, status: 'absent' }],
        })
      ).status,
    ).toBe(200);
    const res = await both.post('/hr/me/check-in', {});
    expect(res.status).toBe(409);
    expect(res.data.error).toMatch(/marked you absent/);
  });

  it('checks a teacher login against its staff member', async () => {
    const res = await owner.post('/staff', {
      name: 'Gone',
      phone: '9876577777',
      branch_id: 1,
      active: false,
    });
    expect(res.status).toBe(200);
    const gone = await env.DB.prepare("SELECT id FROM staff WHERE name = 'Gone'").first<{
      id: number;
    }>();
    const add = (over: object) =>
      owner.post('/users', {
        username: '9876577777',
        name: 'Gone',
        role: 'teacher',
        staff_id: gone!.id,
        password: 'first-pass-1',
        ...over,
      });
    expect((await add({})).status).toBe(400);
    await env.DB.prepare('UPDATE staff SET active = 1 WHERE id = ?').bind(gone!.id).run();
    if (!(await env.DB.prepare('SELECT 1 FROM branches WHERE id = 2').first()))
      expect((await owner.post('/branches', { name: 'Kannauj', code: 'KNJ' })).status).toBe(200);
    const wrongSchool = await add({ branch_ids: [2] });
    expect(wrongSchool.status).toBe(400);
    expect(wrongSchool.data.error).toMatch(/own school/);
  });

  it('keeps an older phone-like username when the login is edited', async () => {
    const users = (await owner.get('/users')).data;
    const old = users.find((u: any) => u.username === '09876599999');
    const res = await owner.put(`/users/${old.id}`, {
      username: '09876599999',
      name: 'Old',
      role: 'accountant',
      branch_ids: [1],
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    expect((await owner.get('/users')).data.find((u: any) => u.id === old.id).username).toBe(
      '09876599999',
    );
  });

  it('lists every school’s staff for the Logins page, for the admin only', async () => {
    expect(
      (await owner.post('/staff', { name: 'Kannauj teacher', phone: '9876566666', branch_id: 2 }))
        .status,
    ).toBe(200);
    const inKmg = await signIn(OWNER.username, OWNER.password, 1);
    const names = (await inKmg.get('/staff?all=1')).data.map((s: any) => s.name);
    expect(names).toContain('Kannauj teacher');
    expect((await inKmg.get('/staff')).data.map((s: any) => s.name)).not.toContain(
      'Kannauj teacher',
    );
    const mgr1 = await signIn('manager', 'manager-pass-1', 1);
    expect((await mgr1.get('/staff?all=1')).data.map((s: any) => s.name)).not.toContain(
      'Kannauj teacher',
    );
  });

  it('keeps the office reports for the office', async () => {
    expect((await teacher.get('/timetable/reports/arrangements')).status).toBe(403);
    expect((await manager.get('/timetable/reports/arrangements')).status).toBe(200);
  });

  it('takes the old school’s classes away from a teacher moved to another school', async () => {
    expect(
      (await both.get('/attendance/overview?branch_id=1&session_id=1')).data.sections.map(
        (s: any) => s.label,
      ),
    ).toEqual(['Class 2 A']);
    expect(
      (
        await manager.put(`/staff/${staff.Virendra}`, {
          name: 'Virendra',
          phone: '9876522222',
          branch_id: 2,
        })
      ).status,
    ).toBe(200);
    expect((await both.get('/attendance/overview?branch_id=1&session_id=1')).data.sections).toEqual(
      [],
    );
    expect((await both.get('/teachers/mine?session_id=1')).data.classes).toEqual([]);
  });
});

describe('subject teachers, set from the teacher', () => {
  it('lists a teacher’s classes and sets their subjects in one go', async () => {
    const load = (await manager.get(`/teachers/staff/${staff.Nilima}?session_id=1`)).data;
    expect(load.class_teacher_of.map((x: any) => x.label)).toEqual(['Class 1 A']);
    expect(load.subjects.map((x: any) => [x.label, x.subject])).toEqual([['Class 2 A', 'Maths']]);
    // Hindi in Class 1 A was Farhat's: it moves to Nilima. Science in Class 3 A is new.
    const res = await manager.put(`/teachers/staff/${staff.Nilima}/subjects`, {
      session_id: 1,
      subjects: [
        { section_id: c2, subject: 'Maths' },
        { section_id: c3, subject: 'Science' },
        { section_id: c1, subject: 'Hindi' },
      ],
    });
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    const after = (await manager.get(`/teachers/staff/${staff.Nilima}?session_id=1`)).data;
    expect(after.subjects.map((x: any) => [x.label, x.subject]).sort()).toEqual([
      ['Class 1 A', 'Hindi'],
      ['Class 2 A', 'Maths'],
      ['Class 3 A', 'Science'],
    ]);
    expect(
      (await manager.get(`/teachers/staff/${staff.Farhat}?session_id=1`)).data.subjects,
    ).toEqual([]);
    // Now she may mark Class 3 A too.
    const o = (await teacher.get('/attendance/overview?branch_id=1&session_id=1')).data;
    expect(o.sections.map((s: any) => s.label)).toContain('Class 3 A');
  });

  it('refuses a class twice with one subject, a class of another school, and teachers', async () => {
    const put = (subjects: object[]) =>
      manager.put(`/teachers/staff/${staff.Nilima}/subjects`, { session_id: 1, subjects });
    expect(
      (
        await put([
          { section_id: c2, subject: 'Maths' },
          { section_id: c2, subject: 'maths' },
        ])
      ).status,
    ).toBe(400);
    const knj = await sectionId(2, 4);
    expect((await put([{ section_id: knj, subject: 'Maths' }])).status).toBe(400);
    expect(
      (
        await teacher.put(`/teachers/staff/${staff.Nilima}/subjects`, {
          session_id: 1,
          subjects: [],
        })
      ).status,
    ).toBe(403);
    expect((await teacher.get(`/teachers/staff/${staff.Nilima}?session_id=1`)).status).toBe(403);
  });

  it('shows only the classes of the teacher’s current school', async () => {
    // Virendra was moved to Kannauj earlier; his Kamalganj class is not listed any more.
    const load = (await owner.get(`/teachers/staff/${staff.Virendra}?session_id=1`)).data;
    expect(load.class_teacher_of).toEqual([]);
    expect(load.subjects).toEqual([]);
  });
});
