// Roles are fixed sets of permissions. Modules add their own permissions to roles
// (for example 'fees.collect') through their manifest.
//
//   admin       everything, in every school; the only role that creates logins
//   management  the daily work of every school: students, staff, promotion, fees
//   accountant  fees in the schools they are assigned to
//   teacher     their own classes: attendance, marks and fee reminders, and their own leave
//
// A teacher may also be given the accountant role (extra_roles), to work the fee counter too.

export const ROLES = ['admin', 'management', 'accountant', 'teacher'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Admin',
  management: 'Management',
  accountant: 'Accountant',
  teacher: 'Teacher',
};

/** Roles that can be added on top of the main role (only to a teacher). */
export const EXTRA_ROLES = ['accountant'] as const;
export type ExtraRole = (typeof EXTRA_ROLES)[number];

/** The main role and any extra roles, from the users table. */
export function rolesOf(role: Role, extra: string | null | undefined): Role[] {
  const more = (extra ?? '')
    .split(',')
    .map((r) => r.trim())
    .filter((r): r is Role => isRole(r) && r !== role);
  return [role, ...more];
}

export const ROLE_HINTS: Record<Role, string> = {
  admin: 'Everything in every school, including logins and settings',
  management: 'Students, staff and fees in every school',
  accountant: 'Fees in the schools you tick below',
  teacher:
    'Their own classes: attendance, marks and fee reminders; their own leave. Signs in with their phone number.',
};

export const CORE_PERMISSIONS = [
  'students.view',
  'students.edit',
  'students.import',
  'students.promote',
  'staff.view',
  'staff.edit',
  'structure.edit', // sections
  'users.manage', // logins: admin only
  'school.manage', // branches, sessions, subjects, settings, modules
  'audit.view',
  'backup.manage',
  'teaching.mine', // "My class": a teacher's own classes and subjects
] as const;
export type CorePermission = (typeof CORE_PERMISSIONS)[number];
export type Permission = CorePermission | (string & {});

const ROLE_PERMISSIONS: Record<Role, readonly Permission[] | '*'> = {
  admin: '*',
  management: [
    'students.view',
    'students.edit',
    'students.import',
    'students.promote',
    'staff.view',
    'staff.edit',
    'structure.edit',
  ],
  accountant: ['students.view'],
  teacher: ['teaching.mine'],
};

/** Extra permissions granted to roles by modules, e.g. fees → accountant. */
const modulePermissions: Partial<Record<Role, Permission[]>> = {};

export function grantModulePermissions(role: Role, permissions: Permission[]): void {
  modulePermissions[role] = [...(modulePermissions[role] ?? []), ...permissions];
}

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

/** True when the role, or any of the roles in a list, has the permission. */
export function can(role: Role | readonly Role[], permission: Permission): boolean {
  if (typeof role !== 'string') return role.some((r) => can(r, permission));
  if (!isRole(role)) return false;
  const own = ROLE_PERMISSIONS[role];
  if (own === '*') return true;
  return own.includes(permission) || (modulePermissions[role] ?? []).includes(permission);
}

/** Admin and management work in every school; an accountant only in their assigned schools. */
export function seesAllBranches(role: Role): boolean {
  return role === 'admin' || role === 'management';
}
