import type { WorkerModule } from '../index';
import { routes } from './routes';

const ALL = ['marks.view', 'marks.enter', 'marks.setup'];

export const marksModule: WorkerModule = {
  id: 'marks',
  name: 'Exams and marks',
  routes,
  permissions: ALL,
  // The admin has everything; management sets up exams and enters marks. Teachers have no login yet.
  rolePermissions: { management: ALL },
  backupTables: ['exams', 'exam_papers', 'exam_marks'],
};
