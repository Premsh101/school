import type { WorkerModule } from '../index';
import { HR_PERMISSIONS, HR_ROLE_PERMISSIONS } from './permissions';
import { routes } from './routes';

export const hrModule: WorkerModule = {
  id: 'hr',
  name: 'Staff attendance, leave and salary',
  routes,
  permissions: HR_PERMISSIONS,
  rolePermissions: HR_ROLE_PERMISSIONS,
  backupTables: [
    'holidays',
    'leave_types',
    'leave_requests',
    'staff_attendance',
    'staff_checkins',
    'staff_pay',
    'salary_advances',
    'salary_slips',
  ],
};
