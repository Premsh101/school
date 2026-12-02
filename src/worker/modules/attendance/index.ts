import type { WorkerModule } from '../index';
import { routes } from './routes';

export const attendanceModule: WorkerModule = {
  id: 'attendance',
  name: 'Student attendance',
  routes,
  permissions: ['attendance.view', 'attendance.mark'],
  // The admin has everything; management marks and sees attendance. Teachers have no login yet.
  // A teacher marks the classes they teach (class teacher or subject teacher), on the day only.
  rolePermissions: {
    management: ['attendance.view', 'attendance.mark'],
    teacher: ['attendance.view', 'attendance.mark'],
  },
  backupTables: ['att_days', 'att_marks'],
};
