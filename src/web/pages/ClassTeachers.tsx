import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { SectionTeachers, TeacherClasses } from '../../shared/teachers';
import { api, query } from '../app/api';
import { useBoot } from '../app/boot';
import { t } from '../app/i18n';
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
      {field && <div className="card stack">{field}</div>}
      <ErrorNote error={list.error} />
      {!branchId ? (
        <Empty icon="branch">{t('Choose a school to see its classes.')}</Empty>
      ) : list.isPending || !d ? (
        <Loading />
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
