# Exams and marks

Exams, marks entry, results and report cards. Module id `marks`.

## Who can do what

Admin and management add exams, set subjects, enter marks and print results in the school
chosen at sign-in. Accountants: nothing. Teachers have no login yet, so the office enters marks.

## Rules

Pure rules in `src/shared/marks.ts`, tested in `tests/marks.test.ts`.

- An **exam** (Half yearly, Annual, Unit test 1...) belongs to one school and one session. Its
  name is used once per school and session.
- Each **class** has its own subjects in an exam, each with **full marks** and **pass marks**.
  They apply to every section of the class. A new exam offers the class's subjects from the
  school's last exam, so they are typed once.
- **Marks** are entered one subject at a time for a class-section: a number for each student
  (half marks such as 17.5 are allowed), or **AB** for absent. Marks cannot be more than the
  full marks. An empty box means "not entered yet".
- **Result of a student in an exam**
  - Total = sum of the marks. Absent counts as 0.
  - Percent = total ÷ full marks of all the class's subjects, to one decimal place.
  - **Pass** when every subject has at least its pass marks. **Fail** when any subject is below
    its pass marks or absent. **Marks awaited** while any subject has no entry.
  - Grade by percent: A1 91+, A2 81+, B1 71+, B2 61+, C1 51+, C2 41+, D 33+, E below 33.
  - **Rank** is within the class-section, by total, among students who passed. Equal totals share
    a rank and the next rank is skipped (1, 1, 3).
- A subject with marks cannot be removed, and its full marks cannot go below a mark already
  given. An exam with marks cannot be removed. Clear the marks first.
- A student who left stays in the result of an exam they have marks in.

## Screens

Exams and marks (the school's exams, add one) · an exam (every class: Not set up / n of N
marks / Marks complete) · a class in an exam (Subjects button, a row per subject to enter
marks, the result table with Excel and Print) · marks entry (roll, name, a marks box and AB
per student) · report card (every exam of the session with marks, percent, grade, rank and
result, signature lines when printed; also linked from the student's page).

## Tables

`exams`, `exam_papers` (subject, full and pass marks per class), `exam_marks` (one row per
student per paper). Migration `0012_marks.sql`. All three are in the backup.

## Not built yet

Teacher logins (a teacher entering only their own subject), weightage across exams for a final
result, co-scholastic grades, and sending results to parents.
