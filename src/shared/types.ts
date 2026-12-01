import type { Role } from './permissions';

export interface Branch {
  id: number;
  name: string;
  code: string;
  address: string;
  phone: string;
  active: number;
  /** 1 = sample data only; left out of "All schools". */
  is_demo: number;
}
export interface AcademicSession {
  id: number;
  name: string;
  start_year: number;
  start_month: number;
  is_current: number;
}
export interface SchoolClass {
  id: number;
  name: string;
  sort_order: number;
}
export interface Section {
  id: number;
  branch_id: number;
  class_id: number;
  name: string;
  active: number;
}
export interface Subject {
  id: number;
  name: string;
  code: string;
  active: number;
}
export interface Me {
  id: number;
  username: string;
  name: string;
  role: Role;
  /** The main role and any extra ones. */
  roles: Role[];
  permissions: string[];
  /** The school chosen at sign-in; null = all schools (admin and management only). */
  branch_id: number | null;
  /** True for roles that may choose "All schools". */
  all_schools: boolean;
  /** Must set a new password before doing anything else. */
  must_change_password: boolean;
}
export interface Bootstrap {
  /** True only when no login exists at all (an unfinished restore); the app then offers restore. */
  needs_setup: boolean;
  user: Me | null;
  /** Schools shown on the sign-in screen. */
  login_branches: { id: number; name: string }[];
  school: { name: string; address: string; logo: string };
  /** The schools in view right now: the chosen school, or every school the user may see. */
  branches: Branch[];
  /** Every school the user may switch to (for admin: all schools). */
  my_branches: Branch[];
  sessions: AcademicSession[];
  classes: SchoolClass[];
  sections: Section[];
  modules: Record<string, boolean>;
  today: string;
}
export interface UserRow {
  id: number;
  username: string;
  name: string;
  role: Role;
  extra_roles: Role[];
  staff_id: number | null;
  active: number;
  must_change_password: number;
  branch_ids: number[];
}
export interface StudentListRow {
  enrolment_id: number;
  student_id: number;
  admission_no: string;
  name: string;
  father_name: string;
  phone: string;
  branch_id: number;
  class_id: number;
  section_id: number;
  section_name: string;
  roll_no: number | null;
  admission_type: 'new' | 'old';
  status: 'studying' | 'left';
  result: 'pass' | 'fail' | null;
}
export interface Paged<T> {
  rows: T[];
  page: number;
  page_size: number;
  total: number;
}
export interface Student {
  id: number;
  admission_no: string;
  name: string;
  father_name: string;
  mother_name: string;
  phone: string;
  phone2: string;
  address: string;
  dob: string | null;
  gender: '' | 'male' | 'female' | 'other';
}
export interface Enrolment {
  id: number;
  student_id: number;
  session_id: number;
  session_name: string;
  branch_id: number;
  class_id: number;
  section_id: number;
  section_name: string;
  roll_no: number | null;
  admission_type: 'new' | 'old';
  status: 'studying' | 'left';
  left_date: string | null;
  result: 'pass' | 'fail' | null;
  /** Set when the registration was cancelled; the student is then also marked as left. */
  cancel_reason: string | null;
}
export interface StudentDetail {
  student: Student;
  /** Newest session first. */
  enrolments: Enrolment[];
}
export interface StaffRow {
  id: number;
  name: string;
  phone: string;
  designation: string;
  branch_id: number;
  joining_date: string | null;
  is_teaching: number;
  user_id: number | null;
  username: string | null;
  active: number;
}
export interface AuditRow {
  id: number;
  at: string;
  user_name: string;
  action: string;
  entity: string;
  entity_id: number | null;
  branch_id: number | null;
  summary: string;
}
export interface ImportRowError {
  line: number;
  message: string;
}
export interface ImportResult {
  errors: ImportRowError[];
  valid: number;
  imported: number;
}
export interface PromotionCandidate {
  enrolment_id: number;
  student_id: number;
  admission_no: string;
  name: string;
  father_name: string;
  section_name: string;
  roll_no: number | null;
  status: 'studying' | 'left';
  result: 'pass' | 'fail' | null;
  /** Already has an enrolment in the target session. */
  already_moved: number;
}
export interface PromotionResult {
  promoted: number;
  repeating: number;
  passed_out: number;
  left: number;
  skipped: number;
}
export interface HomeSummary {
  /** Students studying in the session, per school. */
  students: { branch_id: number; count: number }[];
  staff: { branch_id: number; count: number }[];
  /** Students studying, per class, with boys and girls. */
  by_class: { class_id: number; count: number; boys: number; girls: number }[];
  new_admissions: number;
  old_students: number;
  /** Marked as left during the session. */
  left: number;
}
export interface ApiError {
  error: string;
  fields?: Record<string, string>;
}
