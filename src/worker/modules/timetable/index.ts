import type { WorkerModule } from '../index';
import { routes } from './routes';

export const timetableModule: WorkerModule = {
  id: 'timetable',
  name: 'Timetable and arrangements',
  routes,
  permissions: ['timetable.view', 'timetable.edit', 'timetable.arrange'],
  // The admin has everything; management runs the timetable too.
  rolePermissions: {
    management: ['timetable.view', 'timetable.edit', 'timetable.arrange'],
    teacher: ['timetable.view'],
  },
  backupTables: ['tt_periods', 'tt_entries', 'tt_arrangements', 'tt_away'],
};
