import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { SectionTeachers, TeacherClasses, TeacherLoad } from '../../shared/teachers';
import { api, query } from '../app/api';
import { useBoot } from '../app/boot';
import { t } from '../app/i18n';
import { Segmented } from '../components/dash';
import { Icon } from '../components/icons';
import {
  Badge,
  Button,
  Empty,
  ErrorNote,
  Loading,
  PageHead,
  SelectField,
  Sheet,
  TextField,
  useToast,
} from '../components/ui';
import { useSchool } from '../modules/hr/shared';

/** Each class's class teacher and subject teachers for the session. */
export function ClassTeachersPage() {
  const boot = useBoot();
  const { branchId, field } = useSchool();
  const [editing, setEditing] = useState<SectionTeachers | null>(null);
  const [view, setView] = useState<'class' | 'teacher'>('class');
  const list = useQuery({
    queryKey: ['teachers', 'classes', branchId, boot.session?.id],
    queryFn: () =>
      api.get<TeacherClasses>(
        `/teachers/classes${query({ branch_id: branchId, session_id: boot.session?.id })}`,
      ),
    enabled: !!branchId,
  });
  const d = list.data;
  const noLogin = d?.teachers.filter((x) => x.is_teaching && !x.has_login).length ?? 0;
  return (
    <div className="stack">
      <PageHead
        title={t('Class teachers')}
        sub={t(
          'The class teacher marks attendance, enters marks and reminds parents about fees for their class. A subject teacher enters that subject’s marks.',
        )}
      />
      <div className="card stack">
        {field}
        <Segmented
          label={t('Show')}
          value={view}
          onChange={setView}
          options={[
            { value: 'class', label: t('By class') },
            { value: 'teacher', label: t('By teacher') },
          ]}
        />
      </div>
      <ErrorNote error={list.error} />
      {!branchId ? (
        <Empty icon="branch">{t('Choose a school to see its classes.')}</Empty>
      ) : list.isPending || !d ? (
        <Loading />
      ) : view === 'teacher' ? (
        <ByTeacher data={d} />
      ) : (
        <>
          {noLogin > 0 && boot.can('users.manage') && (
            <p className="note info">
              {t(
                '{n} teachers have no login yet. Add one under Logins (role Teacher) so they can use the app with their phone number.',
                { n: noLogin },
              )}
            </p>
          )}
          <ul className="list">
            {d.sections.map((s) => (
              <li key={s.section_id}>
                <button
                  type="button"
                  className="item"
                  onClick={() => setEditing(s)}
                  disabled={!boot.can('staff.edit')}
                >
                  <span className="grow">
                    <span className="title" style={{ display: 'block' }}>
                      {s.label}
                    </span>
                    <span className="sub" style={{ display: 'block', whiteSpace: 'normal' }}>
                      {[
                        s.class_teacher
                          ? t('Class teacher: {name}', { name: s.class_teacher.name })
                          : '',
                        s.subjects.length
                          ? s.subjects.map((x) => `${x.subject}: ${x.name}`).join(', ')
                          : '',
                        t('{n} students', { n: s.students }),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  {!s.class_teacher && <Badge>{t('No class teacher')}</Badge>}
                  <Icon name="chevron" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {editing && d && (
        <TeachersSheet section={editing} data={d} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function TeachersSheet({
  section,
  data,
  onClose,
}: {
  section: SectionTeachers;
  data: TeacherClasses;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [classTeacher, setClassTeacher] = useState(
    section.class_teacher ? String(section.class_teacher.staff_id) : '',
  );
  const [rows, setRows] = useState(
    section.subjects.map((s) => ({ subject: s.subject, staff: String(s.staff_id) })),
  );
  const options = data.teachers.map((x) => ({
    value: String(x.id),
    label: `${x.name}${x.designation ? ` · ${x.designation}` : ''}${x.has_login ? '' : ` (${t('no login')})`}`,
  }));
  const change = (i: number, patch: Partial<(typeof rows)[number]>) =>
    setRows((old) => old.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  const save = useMutation({
    mutationFn: () =>
      api.put(`/teachers/classes/${section.section_id}`, {
        session_id: data.session_id,
        class_teacher_id: classTeacher ? Number(classTeacher) : null,
        subjects: rows
          .filter((r) => r.subject.trim() && r.staff)
          .map((r) => ({ subject: r.subject, staff_id: Number(r.staff) })),
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['teachers'] });
      toast(t('Teachers saved'));
      onClose();
    },
  });
  return (
    <Sheet title={t('Teachers of {class}', { class: section.label })} onClose={onClose}>
      <SelectField
        label={t('Class teacher')}
        value={classTeacher}
        placeholder={t('No class teacher')}
        onChange={setClassTeacher}
        options={options}
      />
      <h3 style={{ margin: '8px 0 0' }}>{t('Subject teachers')}</h3>
      <p className="muted small" style={{ margin: 0 }}>
        {t(
          'The class teacher can already enter every subject. Add others who teach a subject here.',
        )}
      </p>
      <datalist id="teacher-subjects">
        {data.suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      {rows.map((r, i) => (
        <div className="subject-row" key={i}>
          <TextField
            label={t('Subject')}
            value={r.subject}
            onChange={(v) => change(i, { subject: v })}
            list="teacher-subjects"
            maxLength={40}
          />
          <SelectField
            label={t('Teacher')}
            value={r.staff}
            placeholder={t('Choose')}
            onChange={(v) => change(i, { staff: v })}
            options={options}
          />
          <Button
            small
            aria-label={t('Remove {subject}', { subject: r.subject || t('this row') })}
            onClick={() => setRows((old) => old.filter((_, n) => n !== i))}
          >
            <Icon name="close" />
          </Button>
        </div>
      ))}
      <Button onClick={() => setRows((old) => [...old, { subject: '', staff: '' }])}>
        <Icon name="plus" />
        {t('Add a subject teacher')}
      </Button>
      <ErrorNote error={save.error} />
      <Button variant="primary" block busy={save.isPending} onClick={() => save.mutate()}>
        {t('Save')}
      </Button>
    </Sheet>
  );
}

/** One teacher at a time: their classes as class teacher, and the subjects they teach in each class. */
function ByTeacher({ data }: { data: TeacherClasses }) {
  const boot = useBoot();
  const [staffId, setStaffId] = useState('');
  const load = useQuery({
    queryKey: ['teachers', 'staff', staffId, data.session_id],
    queryFn: () =>
      api.get<TeacherLoad>(`/teachers/staff/${staffId}${query({ session_id: data.session_id })}`),
    enabled: !!staffId,
  });
  return (
    <div className="stack">
      <SelectField
        label={t('Teacher')}
        value={staffId}
        placeholder={t('Choose a teacher')}
        onChange={setStaffId}
        options={data.teachers.map((x) => ({
          value: String(x.id),
          label: `${x.name}${x.designation ? ` · ${x.designation}` : ''}`,
        }))}
      />
      <ErrorNote error={load.error} />
      {!staffId ? (
        <Empty icon="staff">
          {t('Choose a teacher to set the classes and subjects they teach.')}
        </Empty>
      ) : load.isPending || !load.data ? (
        <Loading />
      ) : (
        <TeacherSubjects
          key={`${staffId}-${load.dataUpdatedAt}`}
          load={load.data}
          data={data}
          canEdit={boot.can('staff.edit')}
        />
      )}
    </div>
  );
}

function TeacherSubjects({
  load,
  data,
  canEdit,
}: {
  load: TeacherLoad;
  data: TeacherClasses;
  canEdit: boolean;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [rows, setRows] = useState(
    load.subjects.map((s) => ({ section: String(s.section_id), subject: s.subject })),
  );
  const change = (i: number, patch: Partial<(typeof rows)[number]>) =>
    setRows((old) => old.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  // Who teaches each subject now, to say when one moves to this teacher.
  const holder = (section: string, subject: string) =>
    data.sections
      .find((s) => String(s.section_id) === section)
      ?.subjects.find(
        (x) =>
          x.subject.toLowerCase() === subject.trim().toLowerCase() && x.staff_id !== load.staff.id,
      )?.name;
  const save = useMutation({
    mutationFn: () =>
      api.put(`/teachers/staff/${load.staff.id}/subjects`, {
        session_id: data.session_id,
        subjects: rows
          .filter((r) => r.section && r.subject.trim())
          .map((r) => ({ section_id: Number(r.section), subject: r.subject })),
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['teachers'] });
      toast(t('Subjects saved'));
    },
  });
  const classes = data.sections.map((s) => ({ value: String(s.section_id), label: s.label }));
  return (
    <div className="card stack">
      <p style={{ margin: 0 }}>
        <strong>{load.staff.name}</strong>
        {' · '}
        {load.class_teacher_of.length
          ? t('Class teacher of {list}', {
              list: load.class_teacher_of.map((x) => x.label).join(', '),
            })
          : t('Not a class teacher (set that in By class)')}
      </p>
      <h3 style={{ margin: 0 }}>{t('Subjects taught')}</h3>
      <p className="muted small" style={{ margin: 0 }}>
        {t('In these classes the teacher marks attendance and enters marks for the subject.')}
      </p>
      <datalist id="teacher-load-subjects">
        {data.suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      {rows.length === 0 && <p className="muted small">{t('No subjects yet.')}</p>}
      {rows.map((r, i) => {
        const other = r.section && r.subject ? holder(r.section, r.subject) : undefined;
        return (
          <div key={i} className="stack" style={{ gap: 4 }}>
            <div className="subject-row class-first">
              <SelectField
                label={t('Class')}
                value={r.section}
                placeholder={t('Choose')}
                onChange={(v) => change(i, { section: v })}
                options={classes}
                disabled={!canEdit}
              />
              <TextField
                label={t('Subject')}
                value={r.subject}
                onChange={(v) => change(i, { subject: v })}
                list="teacher-load-subjects"
                maxLength={40}
                disabled={!canEdit}
              />
              {canEdit && (
                <Button
                  small
                  aria-label={t('Remove this row')}
                  onClick={() => setRows((old) => old.filter((_, n) => n !== i))}
                >
                  <Icon name="close" />
                </Button>
              )}
            </div>
            {other && (
              <span className="muted small">
                {t('{name} teaches this now; saving moves it to {who}.', {
                  name: other,
                  who: load.staff.name,
                })}
              </span>
            )}
          </div>
        );
      })}
      {canEdit && (
        <>
          <Button onClick={() => setRows((old) => [...old, { section: '', subject: '' }])}>
            <Icon name="plus" />
            {t('Add a class and subject')}
          </Button>
          <ErrorNote error={save.error} />
          <Button variant="primary" block busy={save.isPending} onClick={() => save.mutate()}>
            {t('Save')}
          </Button>
        </>
      )}
    </div>
  );
}
