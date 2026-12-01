import type { Permission, Role } from '../../../shared/permissions';

export const HR_PERMISSIONS: Permission[] = [
  'hr.attendance', // staff attendance and holidays
  'hr.leave', // enter, approve and cancel leave; balances
  'hr.salary', // salaries, payslips and advances
  'hr.settings', // leave types
  'hr.leave.own', // ask for one's own leave (teachers)
  'hr.me', // check in and out; one's own attendance, holidays and payslips
];

/** The admin has everything. Management runs attendance and leave; salaries are for the admin only. */
export const HR_ROLE_PERMISSIONS: Partial<Record<Role, Permission[]>> = {
  management: ['hr.attendance', 'hr.leave'],
  teacher: ['hr.leave.own', 'hr.me'],
};
