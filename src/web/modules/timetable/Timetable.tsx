import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  resolveDay,
  teachersOf,
  WEEKDAY_NAMES,
  WEEKDAYS,
  weeklyLoad,
  type Entry,
  type Period,
  type TimetableGrid,
} from '../../../shared/timetable';
import { api, ApiFailure, query } from '../../app/api';
import { useBoot } from '../../app/boot';
import { t } from '../../app/i18n';
import { Segmented } from '../../components/dash';
import { Icon } from '../../components/icons';
import {
  Button,
  Empty,
  ErrorNote,
  Loading,
  PageHead,
  SelectField,
  Sheet,
  TextField,
  useToast,
} from '../../components/ui';
import { useSchool } from '../hr/shared';

interface Cell {
  period: Period;
  section: TimetableGrid['sections'][number];
  entry: Entry | undefined;
}
const DAY_OPTIONS = WEEKDAY_NAMES.map((name, i) => ({
  value: String(i),
  label: i === 0 ? name : name.slice(0, 3),
}));
const periodTime = (p: Period) => (p.starts ? `${p.starts}${p.ends ? `–${p.ends}` : ''}` : '');

/** The school's timetable: by class (like the paper sheet) or by teacher. */
export function TimetablePage() {
  const boot = useBoot();
  const { branchId, field } = useSchool();
  const [weekday, setWeekday] = useState('0');
  // "My timetable" from a teacher's My class page opens their own week (?teacher=ID).
  const [params] = useSearchParams();
  const fromLink = params.get('teacher') ?? '';
  const [view, setView] = useState<'class' | 'teacher'>(fromLink ? 'teacher' : 'class');
  const [sectionId, setSectionId] = useState('');
  const [teacherId, setTeacherId] = useState(fromLink);
  const [editing, setEditing] = useState<Cell | null>(null);
  const canEdit = boot.can('timetable.edit');
  const grid = useQuery({
    queryKey: ['timetable', 'grid', branchId, boot.session?.id],
    queryFn: () =>
      api.get<TimetableGrid>(
        `/timetable/grid${query({ branch_id: branchId, session_id: boot.session?.id })}`,
      ),
    enabled: !!branchId,
  });
  const g = grid.data;
  const day = g ? resolveDay(g.entries, Number(weekday)) : [];
  const nameOf = (id: number | null) => g?.teachers.find((x) => x.id === id)?.name ?? '';
  const who = (e: Entry | undefined) => (e ? teachersOf(e).map(nameOf).join(' / ') : '');
  const cellOf = (period: Period, section: Cell['section']): Cell => ({
    period,
    section,
    entry: day.find((e) => e.period_id === period.id && e.section_id === section.section_id),
  });
  const section = g?.sections.find((s) => String(s.section_id) === sectionId);

  return (
    <div className="stack">
      <PageHead title={t('Timetable')} sub={t('Tap a period to set its subject and teacher.')}>
        {boot.can('timetable.arrange') && (
          <Link to="/timetable/arrangements" className="btn primary">
            <Icon name="users" />
            {t('Arrangements')}
          </Link>
        )}
        {canEdit && (
          <Link to="/timetable/periods" className="btn">
            <Icon name="clock" />
            {t('Periods')}
          </Link>
        )}
        <Button onClick={() => window.print()}>
          <Icon name="print" />
          {t('Print')}
        </Button>
      </PageHead>
      <div className="card stack no-print">
        {field}
        <Segmented
          label={t('View')}
          value={view}
          onChange={setView}
          options={[
            { value: 'class', label: t('By class') },
            { value: 'teacher', label: t('By teacher') },
          ]}
        />
        {view === 'class' ? (
          <>
            <Segmented
              label={t('Day')}
              value={weekday}
              onChange={setWeekday}
              options={DAY_OPTIONS.map((o) => ({ ...o, label: t(o.label) }))}
            />
            <SelectField
              label={t('Class')}
              value={sectionId}
              placeholder={t('All classes')}
              onChange={setSectionId}
              options={(g?.sections ?? []).map((s) => ({
                value: String(s.section_id),
                label: s.label,
              }))}
            />
            {weekday !== '0' && (
              <p className="muted small">
                {t('What you save here is for {day} only. Everything else follows "Every day".', {
                  day: t(WEEKDAY_NAMES[Number(weekday)]!),
                })}
              </p>
            )}
          </>
        ) : (
          <SelectField
            label={t('Teacher')}
            value={teacherId}
            placeholder={t('Choose a teacher')}
            onChange={setTeacherId}
            options={(g?.teachers ?? [])
              .filter((x) => x.is_teaching)
              .map((x) => ({ value: String(x.id), label: x.name }))}
          />
        )}
      </div>
      <ErrorNote error={grid.error} />
      <p className="print-only">
        <strong>
          {[
            boot.school.name,
            branchId ? boot.branchName(branchId) : '',
            t('Timetable {session}', { session: boot.session?.name ?? '' }),
            view === 'class' ? t(WEEKDAY_NAMES[Number(weekday)]!) : nameOf(Number(teacherId)),
            section?.label ?? '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </strong>
      </p>
      {!branchId ? (
        <Empty icon="branch">{t('Choose a school to see its timetable.')}</Empty>
      ) : grid.isPending || !g ? (
        <Loading />
      ) : view === 'teacher' ? (
        teacherId ? (
          <TeacherWeek grid={g} teacherId={Number(teacherId)} />
        ) : (
          <Empty icon="staff">{t('Choose a teacher to see their week.')}</Empty>
        )
      ) : section ? (
        <ul className="list">
          {g.periods.map((p) => {
            const cell = cellOf(p, section);
            return (
              <li key={p.id}>
                {p.is_break ? (
                  <div className="item tt-break">{p.label}</div>
                ) : (
                  <button
                    type="button"
                    className="item"
                    disabled={!canEdit}
                    onClick={() => setEditing(cell)}
                  >
                    <span className="tt-period">
                      <strong>{p.label}</strong>
                      <small>{periodTime(p)}</small>
                    </span>
                    <span className="grow">
                      <span className="title" style={{ display: 'block' }}>
                        {cell.entry?.subject || t('Free')}
                      </span>
                      <span className="sub" style={{ display: 'block' }}>
                        {who(cell.entry)}
                      </span>
                    </span>
                    {canEdit && <Icon name="chevron" />}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="table-wrap">
          <table className="tt-grid">
            <thead>
              <tr>
                <th>{t('Period')}</th>
                {g.sections.map((s) => (
                  <th key={s.section_id}>{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {g.periods.map((p) =>
                p.is_break ? (
                  <tr key={p.id} className="tt-break">
                    <th scope="row" colSpan={g.sections.length + 1}>
                      {p.label}
                    </th>
                  </tr>
                ) : (
                  <tr key={p.id}>
                    <th scope="row">
                      {p.label}
                      <small>{periodTime(p)}</small>
                    </th>
                    {g.sections.map((s) => {
                      const cell = cellOf(p, s);
                      return (
                        <td key={s.section_id}>
                          <button
                            type="button"
                            className="tt-cell"
                            disabled={!canEdit}
                            onClick={() => setEditing(cell)}
                            aria-label={t('{class}, period {period}', {
                              class: s.label,
                              period: p.label,
                            })}
                          >
                            <strong>{cell.entry?.subject ?? ''}</strong>
                            <span>{who(cell.entry)}</span>
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      {editing && g && (
        <EntrySheet
          grid={g}
          cell={editing}
          weekday={Number(weekday)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/** One teacher's week: periods down, Monday to Saturday across. */
function TeacherWeek({ grid: g, teacherId }: { grid: TimetableGrid; teacherId: number }) {
  const labelOf = (sectionId: number) =>
    g.sections.find((s) => s.section_id === sectionId)?.label ?? '';
  const days = WEEKDAYS.map((d) => resolveDay(g.entries, d));
  return (
    <>
      <p className="muted small">
        {t('{n} periods a week', { n: weeklyLoad(g.entries, teacherId) })}
      </p>
      <div className="table-wrap">
        <table className="tt-grid">
          <thead>
            <tr>
              <th>{t('Period')}</th>
              {WEEKDAYS.map((d) => (
                <th key={d}>{t(WEEKDAY_NAMES[d]!).slice(0, 3)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {g.periods
              .filter((p) => !p.is_break)
              .map((p) => (
                <tr key={p.id}>
                  <th scope="row">{p.label}</th>
                  {days.map((day, i) => {
                    const mine = day.filter(
                      (e) => e.period_id === p.id && teachersOf(e).includes(teacherId),
                    );
                    return (
                      <td key={i}>
                        <span className="tt-cell">
                          <strong>{mine.map((e) => labelOf(e.section_id)).join(', ')}</strong>
                          <span>{[...new Set(mine.map((e) => e.subject))].join(', ')}</span>
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function EntrySheet({
  grid: g,
  cell,
  weekday,
  onClose,
}: {
  grid: TimetableGrid;
  cell: Cell;
  weekday: number;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [subject, setSubject] = useState(cell.entry?.subject ?? '');
  // A teacher who has since left is not in the list: start empty so a hidden id is never re-sent.
  const known = (id: number | null | undefined) =>
    id && g.teachers.some((x) => x.id === id) ? String(id) : '';
  const [staff, setStaffRaw] = useState(known(cell.entry?.staff_id));
  const [staff2, setStaff2Raw] = useState(known(cell.entry?.staff2_id));
  const save = useMutation({
    mutationFn: (v: { clear?: boolean; allow_clash?: boolean; reset?: boolean }) =>
      api.put('/timetable/entries', {
        branch_id: g.branch_id,
        session_id: g.session_id,
        weekday,
        period_id: cell.period.id,
        section_id: cell.section.section_id,
        subject: v.clear ? '' : subject,
        staff_id: v.clear || !staff ? null : Number(staff),
        staff2_id: v.clear || !staff2 ? null : Number(staff2),
        allow_clash: !!v.allow_clash,
        reset: !!v.reset,
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['timetable'] });
      toast(t('Saved'));
      onClose();
    },
  });
  // Changing anything clears an earlier clash warning, so "Save anyway" never applies to a new choice.
  const setStaff = (v: string) => {
    save.reset();
    setStaffRaw(v);
  };
  const setStaff2 = (v: string) => {
    save.reset();
    setStaff2Raw(v);
  };
  const clash = save.error instanceof ApiFailure && save.error.status === 409;
  const own = !!cell.entry && cell.entry.weekday === weekday;
  const teachers = g.teachers.map((x) => ({ value: String(x.id), label: x.name }));
  return (
    <Sheet
      title={t('{class} · period {period}', {
        class: cell.section.label,
        period: cell.period.label,
      })}
      onClose={onClose}
    >
      <p className="muted small">
        {weekday === 0
          ? t('For every day (Monday to Saturday).')
          : t('For {day} only.', { day: t(WEEKDAY_NAMES[weekday]!) })}
      </p>
      <TextField
        label={t('Subject')}
        value={subject}
        onChange={(v) => {
          save.reset();
          setSubject(v);
        }}
        list="tt-subjects"
        maxLength={40}
      />
      <datalist id="tt-subjects">
        {g.subjects.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <SelectField
        label={t('Teacher')}
        value={staff}
        placeholder={t('No teacher')}
        onChange={setStaff}
        options={teachers}
      />
      <SelectField
        label={t('Second teacher')}
        hint={t('Only when the class splits in two, for example Hindi and Sanskrit')}
        value={staff2}
        placeholder={t('None')}
        onChange={setStaff2}
        options={teachers}
      />
      <ErrorNote error={save.error} />
      {clash ? (
        <Button
          variant="primary"
          block
          busy={save.isPending}
          onClick={() => save.mutate({ allow_clash: true })}
        >
          {t('Save anyway (the classes sit together)')}
        </Button>
      ) : (
        <Button variant="primary" block busy={save.isPending} onClick={() => save.mutate({})}>
          {t('Save')}
        </Button>
      )}
      {cell.entry && (
        <Button block onClick={() => save.mutate({ clear: true })}>
          {weekday === 0 ? t('Clear this period') : t('Free on this day')}
        </Button>
      )}
      {weekday > 0 && own && (
        <Button block onClick={() => save.mutate({ reset: true })}>
          {t('Same as every day')}
        </Button>
      )}
    </Sheet>
  );
}
