// Class teachers and subject teachers: API shapes shared by the server and the web app.

export interface TeacherOption {
  id: number;
  name: string;
  designation: string;
  is_teaching: number;
  /** True when the staff member has a login (they can then use "My class"). */
  has_login: number;
}
export interface SectionTeachers {
  section_id: number;
  class_id: number;
  label: string;
  students: number;
  class_teacher: { staff_id: number; name: string } | null;
  subjects: { subject: string; staff_id: number; name: string }[];
}
export interface TeacherClasses {
  branch_id: number;
  session_id: number;
  sections: SectionTeachers[];
  teachers: TeacherOption[];
  /** Subject names to offer. */
  suggestions: string[];
}
/** One teacher's classes for a session: where they are class teacher, and what they teach. */
export interface TeacherLoad {
  staff: { id: number; name: string; branch_id: number };
  class_teacher_of: { section_id: number; label: string }[];
  subjects: { section_id: number; label: string; subject: string }[];
}

export interface MyTeaching {
  /** The staff member this login belongs to; null when it is not linked to one. */
  staff: { id: number; name: string; branch_id: number } | null;
  /** Classes the person is class teacher of. */
  classes: {
    section_id: number;
    class_id: number;
    label: string;
    branch_id: number;
    students: number;
  }[];
  /** Subjects the person teaches, by class. */
  subjects: { section_id: number; label: string; subject: string }[];
}
