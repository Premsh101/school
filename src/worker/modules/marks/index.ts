import type { WorkerModule } from '../index';
import { routes } from './routes';

const ALL = ['marks.view', 'marks.enter', 'marks.setup'];

export const marksModule: WorkerModule = {
  id: 'marks',
  name: 'Exams and marks',
  routes,
  permissions: ALL,
  // The admin has everything; management sets up exams and enters marks. Teachers have no login yet.
  // A teacher sees their classes and enters marks of the subjects they teach (all subjects of
  // the class they are class teacher of).
  rolePermissions: { management: ALL, teacher: ['marks.view', 'marks.enter'] },
  backupTables: ['exams', 'exam_papers', 'exam_marks'],
};
