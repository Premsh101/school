import { beforeAll, describe, expect, it } from 'vitest';
import { todayIST } from '../src/shared/dates';
import { reminderRound, reminderText, whatsappLink, whatsappNumber } from '../src/shared/reminders';
import { addLogin, Client, sectionId, setupSchool, signIn } from './helpers';

describe('reminder rules (pure)', () => {
  it('puts each day in a round: 2 days before, the last day, overdue', () => {
    expect(reminderRound('2026-11-18')).toEqual({
      month: '2026-11',
      stage: 'before',
      due_date: '2026-11-20',
      past_only: false,
    });
    expect(reminderRound('2026-11-19').stage).toBe('before');
    expect(reminderRound('2026-11-20').stage).toBe('due');
    expect(reminderRound('2026-11-21').stage).toBe('due');
    expect(reminderRound('2026-11-22').stage).toBe('after');
    expect(reminderRound('2026-11-30').stage).toBe('after');
    // Early in a month the previous month's overdue round carries on.
    expect(reminderRound('2026-12-05')).toEqual({
      month: '2026-11',
      stage: 'after',
      due_date: '2026-11-20',
      past_only: true,
    });
    expect(reminderRound('2027-01-17').month).toBe('2026-12');
    expect(reminderRound('2027-01-18').month).toBe('2027-01');
  });

  it('turns any Indian mobile number into a WhatsApp number', () => {
    expect(whatsappNumber('98765 43210')).toBe('919876543210');
    expect(whatsappNumber('+91-98765-43210')).toBe('919876543210');
    expect(whatsappNumber('09876543210')).toBe('919876543210');
    expect(whatsappNumber('919876543210')).toBe('919876543210');
    expect(whatsappNumber('0562 2345678')).toBeNull();
    expect(whatsappNumber('12345')).toBeNull();
    expect(whatsappNumber('')).toBeNull();
    expect(whatsappLink('', 'hi')).toBeNull();
    expect(whatsappLink('9876543210', 'a b&c')).toBe('https://wa.me/919876543210?text=a%20b%26c');
  });

  it('writes the message in Hindi and English for each round', () => {
    const base = {
      school: 'Soni Pariya Public School',
      branch: 'Kamalganj',
      student: 'Asha',
      class_label: 'Class 1 A',
      amount: 2400,
      late_fee: 0,
      due_date: '2026-11-20',
    };
    const before = reminderText({ ...base, stage: 'before' });
    expect(before).toContain('Asha (Class 1 A) की फीस ₹2,400 20 Nov 2026 तक जमा करनी है');
    expect(before).toContain('is due by 20 Nov 2026');
    expect(before.endsWith('Soni Pariya Public School, Kamalganj')).toBe(true);
    expect(reminderText({ ...base, stage: 'due' })).toContain(
      'today (20 Nov 2026) is the last day',
    );
    const after = reminderText({ ...base, stage: 'after', late_fee: 50 });
    expect(after).toContain('विलंब शुल्क ₹50');
    expect(after).toContain('is overdue, and the late fee is ₹50 so far');
    expect(reminderText({ ...base, stage: 'after' })).not.toContain('late fee is');
  });
});

let owner: Client;
let counter: Client;
const ids: Record<string, number> = {};
const round = reminderRound(todayIST());

async function add(name: string, phone: string) {
  const res = await owner.post('/students', {
    name,
    phone,
    session_id: 1,
    enrolment: {
      branch_id: 1,
      class_id: 4,
      section_id: await sectionId(1, 4),
      admission_type: 'old',
    },
  });
  expect(res.status, JSON.stringify(res.data)).toBe(200);
  ids[name] = (await owner.get(`/students/${res.data.id}`)).data.enrolments[0].id;
}
const list = async (client = counter) =>
  (await client.get('/fees/reminders?session_id=1&branch_id=1')).data;

beforeAll(async () => {
  owner = await setupSchool();
  await addLogin(owner, {
    username: 'counter',
    name: 'Counter',
    role: 'accountant',
    password: 'counter-pass-1',
    branch_ids: [1],
  });
  counter = await signIn('counter', 'counter-pass-1', 1);
  await add('Asha', '9876500001');
  await add('Bala', '9876500002');
  await add('Chand', '');
  // Chand pays the whole year, so there is nothing to remind.
  const chand = (await owner.get(`/fees/students/${ids.Chand}`)).data;
  const paid = await owner.post('/fees/receipts', {
    enrolment_id: ids.Chand,
    date: todayIST(),
    settle_amount: chand.position.pending,
    mode: 'cash',
  });
  expect(paid.status, JSON.stringify(paid.data)).toBe(200);
});

describe('fee reminders', () => {
  it('lists who owes, with the round of today', async () => {
    const l = await list();
    expect(l.round).toEqual(round);
    expect(l).toMatchObject({ total: 2, reminded: 0 });
    expect(l.rows.map((r: any) => r.name).sort()).toEqual(['Asha', 'Bala']);
    expect(l.rows[0]).toMatchObject({ class_label: 'Class 1 A', done: [] });
    expect(l.rows[0].overdue).toBeGreaterThan(0);
  });

  it('records a WhatsApp message and a call, and moves them down the list', async () => {
    expect(
      (await counter.post('/fees/reminders', { enrolment_id: ids.Asha, channel: 'whatsapp' }))
        .status,
    ).toBe(200);
    // A call needs what the parent said.
    const noOutcome = await counter.post('/fees/reminders', {
      enrolment_id: ids.Asha,
      channel: 'call',
    });
    expect(noOutcome.status).toBe(400);
    expect(
      (
        await counter.post('/fees/reminders', {
          enrolment_id: ids.Asha,
          channel: 'call',
          outcome: 'will_pay',
          promised_date: '2099-01-05',
          note: 'Father will come on Monday',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await counter.post('/fees/reminders', {
          enrolment_id: ids.Asha,
          channel: 'call',
          outcome: 'will_pay',
          promised_date: '2020-01-05',
        })
      ).status,
    ).toBe(400);
    const l = await list();
    expect(l).toMatchObject({ total: 2, reminded: 1 });
    expect(l.rows.map((r: any) => r.name)).toEqual(['Bala', 'Asha']);
    expect(l.rows[1].done).toMatchObject([
      { channel: 'call', outcome: 'will_pay', promised_date: '2099-01-05', by_name: 'Counter' },
      { channel: 'whatsapp', outcome: '', by_name: 'Counter' },
    ]);
  });

  it('shows in the reminders report', async () => {
    const r = (await owner.get('/fees/reports/reminders?session_id=1')).data;
    expect(r.rows.map((x: any) => [x.name, x.channel, x.outcome, x.by_name])).toEqual([
      ['Asha', 'WhatsApp', '', 'Counter'],
      ['Asha', 'Call', 'Will pay', 'Counter'],
    ]);
    expect(r.rows[0].amount).toBeGreaterThan(0);
  });

  it('is limited to the person’s own schools', async () => {
    expect((await owner.post('/branches', { name: 'Kannauj', code: 'KNJ' })).status).toBe(200);
    const res = await owner.post('/students', {
      name: 'Dev',
      phone: '9876500004',
      session_id: 1,
      enrolment: { branch_id: 2, class_id: 4, section_id: await sectionId(2, 4) },
    });
    const dev = (await owner.get(`/students/${res.data.id}`)).data.enrolments[0].id;
    expect(
      (await counter.post('/fees/reminders', { enrolment_id: dev, channel: 'whatsapp' })).status,
    ).toBe(403);
    expect((await counter.get('/fees/reminders?session_id=1&branch_id=2')).status).toBe(403);
    expect((await list()).rows.map((r: any) => r.name)).not.toContain('Dev');
  });
});
