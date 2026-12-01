# Fees (phase 1)

Rate chart, student fees with per-fee discounts, collection and receipts, dashboard and
reports. All money is whole rupees. Nothing financial is ever deleted.

## Who can do what

| Role       | See fees, dashboard, reports  | Collect | Edit a student's fees | Cancel a receipt, waive a late fee | Edit the rate chart, transport routes |
| ---------- | ----------------------------- | ------- | --------------------- | ---------------------------------- | ------------------------------------- |
| Admin      | chosen school, or all schools | yes     | yes                   | yes                                | yes                                   |
| Management | chosen school, or all schools | yes     | yes                   | yes                                | no                                    |
| Accountant | their assigned school         | yes     | yes                   | no                                 | no                                    |

## Rate chart

- **Where:** More → Fee rate chart, for the session chosen in the top bar.
- **One chart per branch per session**, so Kannauj can charge differently from Kamalganj.
  A new branch starts with a copy of another branch's chart.
- Columns: registration, admission, board fee / registration, annual charge, practical,
  practical (higher option), TBDB etc., monthly fee; separately for new and old students.
- Neighbouring classes with the same fees are shown together ("Class 1 to 5"). To give
  one class different fees, open the group, untick the other classes and save.
- The edit sheet can set the same fees in other branches at the same time.
- **"At admission"** = all one-time charges + the first month, as on the printed chart.
- The first session starts with the printed 2026-27 chart (`DEFAULT_RATE_CHART` in
  `src/shared/fees.ts`). Opening a new session copies each branch's chart forward.
- **Editing the chart never changes students already enrolled.**

### Printed chart, session 2026-27

| Class group     | Type | Reg. | Adm. | Board | Annual | Practical | Higher practical | TBDB | Monthly | At admission |
| --------------- | ---- | ---- | ---- | ----- | ------ | --------- | ---------------- | ---- | ------- | ------------ |
| Nursery to KG 2 | New  | 100  | 2500 | 0     | 0      | 0         | 0                | 500  | 700     | 3800         |
| Nursery to KG 2 | Old  | 0    | 0    | 0     | 1800   | 0         | 0                | 0    | 700     | 2500         |
| Class 1 to 5    | New  | 100  | 3000 | 0     | 0      | 0         | 0                | 500  | 800     | 4400         |
| Class 1 to 5    | Old  | 0    | 0    | 0     | 2000   | 0         | 0                | 0    | 800     | 2800         |
| Class 6 to 8    | New  | 100  | 3200 | 0     | 0      | 0         | 0                | 600  | 900     | 4800         |
| Class 6 to 8    | Old  | 0    | 0    | 0     | 2200   | 0         | 0                | 0    | 900     | 3100         |
| Class 9         | New  | 200  | 3500 | 1000  | 0      | 600       | 0                | 700  | 1200    | 7200         |
| Class 9         | Old  | 0    | 0    | 1000  | 2500   | 600       | 0                | 0    | 1200    | 5300         |
| Class 10        | New  | 200  | 4000 | 1200  | 0      | 600       | 0                | 800  | 1200    | 8000         |
| Class 10        | Old  | 0    | 0    | 1200  | 2800   | 600       | 0                | 0    | 1200    | 5800         |
| Class 11        | New  | 200  | 4500 | 1000  | 0      | 600       | 900              | 800  | 1400    | 8500 / 8800  |
| Class 11        | Old  | 0    | 0    | 1000  | 3000   | 600       | 900              | 0    | 1400    | 6000 / 6300  |
| Class 12        | New  | 200  | 5000 | 1500  | 0      | 600       | 900              | 800  | 1400    | 9500 / 9800  |
| Class 12        | Old  | 0    | 0    | 1500  | 3500   | 600       | 900              | 0    | 1400    | 7000 / 7300  |

## Fee rules

All of these live in one pure module, `src/shared/fees.ts`, with unit tests in
`tests/money.test.ts`. The server always recomputes; screens only preview.

- **A student's fees** are copied from their branch's chart when they are added,
  imported or promoted: each one-time charge + monthly fee × months (12 by default,
  changeable per student). Class 11 and 12 choose practical 600 or 900.
- **Discount per fee type**, as % off or ₹ off. The monthly discount applies to every
  month. Percent discounts round to the nearest rupee. The type, the value and the
  resulting rupees are all stored. Shortcuts: same discount on all fees, clear discounts,
  reset to rate chart. A reason (sibling, staff ward, merit…) is kept.
- **Discount while paying** (recorded on the receipt, "counter discount"), two ways:
  - **Total fees (overall discount):** ₹ or % worked out on everything still pending, and
    taken off the total fees, on top of the money taken. You can take a discount with no
    payment at all.
  - **This payment only:** ₹ or % of the amount being cleared; it comes out of that amount.
- **Previous dues:** a one-time charge for what a student still owes from earlier years,
  entered when adding an Old student (or later under Edit fees). It is cleared before all
  other charges and can be discounted like any fee.
- **Transport** is a fee like the others: 0 a month until someone sets it on the student's
  fees (Edit fees, or when adding the student), together with where the student travels from
  and to (both are needed once the fee is more than 0). Months and discount work as for the
  tuition. A month counts as paid only when the tuition and the transport are both paid.
  There is no route list or rate card.
- **Due as of today** = net one-time charges + net monthly fee × months started so far
  (the current month counts, never more than the student's months).
- **Pending for the year** = net fee − paid − counter discounts.
- **Overdue** = due as of today − (paid + counter discounts), if positive.
- **Oldest first:** payments clear registration, admission, board, annual, practical,
  TBDB, then April, May, … Each month shows as Paid, Part paid, Due, Upcoming or Waived
  (months beyond the student's months, or with a 100% discount).
- A payment cannot be more than pending. The receipt date cannot be in the future or before the
  session began; an accountant may date it up to 7 days back, admin and management further (the
  date decides how late a fee was paid). Saving the same form twice (a lost answer, a second
  tap) gives back the first receipt: each form sends a one-time `request_id`.
- A **discount with no money taken** is for admin and management only.
- The late fee that can be taken on a receipt is what was owed on the receipt's date with that
  payment counted, so a receipt dated in the past cannot collect more than was owed then.
  UPI, bank and cheque payments need a reference number.
- **Receipt number** = branch code + running number per branch (`KMG-00163`). A cancelled
  receipt keeps its number; numbers are never reused.
- **Cancel** (admin and principal): needs a reason; the receipt stays, struck through, and
  the balance recalculates.
- **A student marked Left** owes nothing further; what they paid stays in collections.
- A student's fee cannot be lowered below what they have already settled.
- **Late fee:** ₹5 for every day after the 20th of a month that that month's fee is unpaid,
  counted up to the day it was paid, or up to today while it is still unpaid. No cap. A
  month counts as paid on the day the money settled so far (payments + discounts, late fees
  excluded) first covered the one-time charges and every month up to it, so it follows the
  oldest-first rule. Months whose 20th came before the student joined carry no late fee.
  A student who has left owes none. It is taken on the receipt next to the fees
  (`receipts.late_fee`, part of `amount`, the money received) and shown as its own line;
  `student_fees.paid` stays money received for fees only.
- **Waiving a late fee** (admin and management): all of what is owed or part of it, with a
  reason, either from the Late fee section of the student's fees page or while paying.
  Every waiver is kept with who gave it and when (`late_fee_waivers`) and in the activity log.
  Late fee that builds up after a waiver is owed again.

## Screens

- **Fees** (dashboard): filters for period (today, 7 days, 30 days, this month, session,
  custom dates), school, class and payment mode, kept in the page address. Cards for
  collected (with change against the previous period and a trend line), collection rate,
  overdue now, due later and discounts. Charts: daily collection, payment modes, collected
  against due by month, where the year stands, class-wise position, schools compared. Lists
  of the largest dues (with phone numbers) and latest receipts. Every chart can switch to a
  table.
- **Collect fee:** search by name, father, roll or phone; with no search, the students
  overdue today, largest first.
- **Student fee page:** summary, collect form (quick buttons Due today, One month, Full),
  month boxes, fees and discounts with balance, payments, Print statement.
- **Edit fees:** one card per fee with amount, discount type and value, and what the
  student pays; totals and due at admission.
- **Receipt:** narrow printable layout (thermal or A5) with the amount in words (Indian
  system), Send on WhatsApp and Copy text.
- **Reports** (on the shared Reports page): collection register, day-wise collection by mode, pending dues (due
  today or whole year, minimum amount), **class-wise pending list** (every studying student
  of a class, paid up or not, with due today, pending for the year, late fee and phone
  numbers), fee register, class-wise and branch-wise summary, discounts given, collected by
  staff member, cancelled receipts. Each has filters, "Download for Excel" (a CSV file) and Print.
  **Every report has a Period** (Today, Yesterday, This week, This month, or two dates).
  Reports about receipts always have one (empty = start of session to today). The others look at
  everything until a period is chosen, then add a **Collected in period** column (what each
  student, class or school paid in it); the discounts report is limited to discounts given in
  it, the student list to students who joined in it, class strength adds a Joined column, and the
  leavers list to those who left in it.
- **Fee rate chart.**

## Data

- `fee_rates`: session + branch + class + new/old → the eight amounts.
- `student_fees`: one row per enrolment. `items` is a JSON list of
  `{ type, amount, discount_type, discount_value, discount }`; totals are kept beside it
  for fast lists; `paid` and `counter_discount` are recalculated from `receipts` whenever
  a receipt is saved or cancelled.
- `receipts`: never deleted; `cancelled_at`, `cancelled_by_name`, `cancel_reason`;
  `late_fee` is the part of `amount` that is a late fee.
- `student_fees` also has `late_fee_paid`, `late_fee_waived` (running totals) and
  `transport_from`, `transport_to` (`transport_route_id` and the table `transport_routes`
  were an earlier design and are no longer used). `items` now always lists nine
  charges: `previous_dues` first, the six from the chart, `monthly`, `transport`.
- `late_fee_waivers`: every waiver with amount, reason, who and when.

The lists, dashboard and reports work the position out in SQL (`positionSql` in
`service.ts`) with the same rules as `feePosition()`; an API test checks they agree.

## API (under `/api/fees`)

| Route                                                                                                   | Permission        |
| ------------------------------------------------------------------------------------------------------- | ----------------- |
| `GET /rates`, `GET /dashboard`, `GET /students/:enrolmentId`, `GET /receipts/:id`, `GET /reports/:name` | `fees.view`       |
| `GET /collect`, `POST /receipts`                                                                        | `fees.collect`    |
| `PUT /students/:enrolmentId`, `POST /sync`                                                              | `fees.edit`       |
| `POST /receipts/:id/cancel`                                                                             | `fees.cancel`     |
| `POST /students/:enrolmentId/late-fee-waiver`                                                           | `fees.waive`      |
| `PUT /rates`, `POST /rates/start`                                                                       | `fees.rates.edit` |

## Decisions made for the owner (change if wrong)

- Each branch has its own rate chart.
- The monthly fee is charged for 12 months unless changed for a student.
- Accountants may edit a student's fees and discounts; every change is in the activity log
  and the Discounts report. Only admin and management cancel receipts.
- Late fee: no cap (owner's choice, 2026-11-27). With ₹5 a day, a month left unpaid since April is
  already more than a whole month's fee, so the admin will want to waive many of them.
- Not built: import of the v1 fees backup (`reference/school-fees-v1/` is not in the
  repository), SMS. Dashboard and reports other than the pending lists do not add late fees
  to "overdue"; a receipt's late fee is part of the cash collected.

## Fee reminders (owner's request, 2026-11-30)

Menu → Fee reminders (admin, management and accountants), with a home page tile showing how many
parents are still to be reminded.

- **Rounds.** The fee is due by the 20th (the late fee starts after it). Reminders go out
  **2 days before** (18th–19th), on the **last day** (20th–21st) and **2 days after** as
  "overdue" (22nd to month end). From the 1st to the 17th the previous month's overdue round
  carries on, for students who still owe a past month. Rules in `src/shared/reminders.ts`.
- **Who.** Students studying whose fee due so far is not paid (in the overdue round from the 1st to
  the 17th: only those owing a past month). Those not yet reminded in the round come first.
- **WhatsApp, free.** The WhatsApp button opens WhatsApp on the office phone with the message
  ready (Hindi, then English: student, class, amount, due date, late fee so far, school). The office
  presses send. It is noted as sent when the button is tapped. Numbers are read as Indian mobiles
  (spaces, +91, 0 are fine); the second phone is used when the first is not a mobile.
  Fully automatic sending needs the paid WhatsApp Business API (about ₹0.12 a message through
  Meta) and a stored token, so it is left out under the free-plan rule.
- **Calls.** Call opens the phone's dialler and a form for what the parent said: Will pay (with
  the date), No answer, Busy, Wrong number, Other, and a note. Automatic recorded voice calls need
  a paid calling service (roughly ₹0.15–5 a minute), so they are left out too.
- **Report:** Reports → Fees → Fee reminders given (date, student, how, round, what the parent
  said, who reminded). Table `fee_reminders`, migration `0013_fee_reminders.sql`; in the backup.
