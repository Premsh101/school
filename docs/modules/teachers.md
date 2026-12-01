# Teachers: logins, class teachers and subject teachers

Part of the core (owner's request, 2026-12-01). Tables `class_teachers`, `teacher_subjects`
(migration `0014_teachers.sql`); routes in `src/worker/core/teachers.ts`.

## Logins

- Role **Teacher**. Only the admin makes logins (Logins → Add login → Role Teacher). A teacher login
  is linked to one **staff member**; the staff member's phone number becomes the username, so the
  teacher signs in with their phone number. Numbers are read any way they are typed
  (`+91 98390-12345`, `098390 12345` and `9839012345` are the same).
- The first password is the admin's; the teacher must choose their own at the first sign-in. The
  admin resets a forgotten password the same way (a reset password is again a first password).
- **Teacher + accountant.** Tick "Also works the fee counter": the teacher then has an accountant's
  fee powers in their school(s) as well. Roles are stored as the main role plus `extra_roles`, and a
  permission is held if any role has it.
- The school(s) of a teacher login default to their staff member's school.
- Linking a login to a staff member is for the admin only (management can edit staff, but not
  change which login belongs to whom).

## Class teachers and subject teachers

More → **Class teachers** (admin and management): for each class-section of the session, a class
teacher and any number of subject teachers (subject + teacher). Set again each session.

## What a teacher can do

| Area               | Class teacher of the class                              | Subject teacher                        | Elsewhere |
| ------------------ | ------------------------------------------------------- | -------------------------------------- | --------- |
| Student attendance | mark **today**, see past days and reports               | —                                      | —         |
| Exams and marks    | see the class, enter **every** subject                  | see the class, enter **their subject** | —         |
| Report card        | yes                                                     | yes                                    | —         |
| Fee reminders      | the class's dues, WhatsApp and call                     | —                                      | —         |
| Timetable          | the whole school's (read only)                          |                                        |           |
| Leave              | ask for their own, see balance, take back while waiting |                                        |           |

- Attendance of an earlier day is corrected by management or the admin, not the teacher.
- A teacher does not open the student list, fees pages or staff pages, unless they are also an
  accountant (then the fee counter and student look-up, as for any accountant).
- Every limit is checked on the server (`sectionLimit()` in `src/worker/core/teachers.ts`): a
  permission that comes only from the teacher role is limited to the teacher's classes; the same
  permission from another role (management, accountant) is not.
- A staff member made inactive loses their classes at once; switch the login off too.

## Screens

**My class** (home tab for teachers): the class, today's attendance (tap to mark), links to exams
and marks, their timetable and their leave, then the students with fees due, each with WhatsApp and
Call, and the students with nothing due. **My leave**: balances, ask for leave, requests and answers.
**Class teachers** (office). **Logins** (role Teacher, staff member, fee counter).

## Not built yet

Staff self check-in for staff attendance, student leave notes from teachers, lecture log and
syllabus (phase 3b), and parents' logins.
