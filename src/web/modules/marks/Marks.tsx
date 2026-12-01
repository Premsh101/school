import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toCsv } from '../../../shared/csv';
import { formatDate } from '../../../shared/dates';
import {
  showMarks,
  type Exam,
  type ExamDetail,
  type ExamSheet,
  type ReportCard,
  type ResultStatus,
} from '../../../shared/marks';
import { api, query } from '../../app/api';
import { schoolLogo, useBoot } from '../../app/boot';
import { t } from '../../app/i18n';
import { Icon } from '../../components/icons';
import {
  Badge,
  Button,
  Empty,
  ErrorNote,
  fieldErrors,
  Loading,
  PageHead,
  Sheet,
  TextField,
  useToast,
} from '../../components/ui';
import { downloadFile } from '../../pages/Backup';
import { useSchool } from '../hr/shared';

const RESULT_LABELS: Record<ResultStatus, string> = {
  pass: 'Pass',
  fail: 'Fail',
  pending: 'Marks awaited',
};
const resultTone = (r: ResultStatus) => (r === 'pass' ? 'green' : r === 'fail' ? 'red' : undefined);

function useSheet(examId: string | undefined, sectionId: string | undefined) {
  return useQuery({
    queryKey: ['marks', 'sheet', examId, sectionId],
    queryFn: () =>
      api.get<ExamSheet>(`/marks/exams/${examId}/sheet${query({ section_id: sectionId })}`),
  });
}

/** The exams of a school in the session. */
export function ExamsPage() {
  const boot = useBoot();
  const client = useQueryClient();
  const toast = useToast();
  const { branchId, field } = useSchool();
  const canSetup = boot.can('marks.setup');
  const [name, setName] = useState('');
  const [start, setStart] = useState('');
  const exams = useQuery({
    queryKey: ['marks', 'exams', branchId, boot.session?.id],
    queryFn: () =>
      api.get<{ exams: Exam[] }>(
        `/marks/exams${query({ branch_id: branchId, session_id: boot.session?.id })}`,
      ),
    enabled: !!branchId,
  });
  const add = useMutation({
    mutationFn: () =>
      api.post('/marks/exams', {
        branch_id: branchId,
        session_id: boot.session?.id,
        name,
        start_date: start || null,
      }),
    onSuccess: async () => {
      setName('');
      setStart('');
      await client.invalidateQueries({ queryKey: ['marks'] });
      toast(t('Exam added'));
    },
  });
  const errors = fieldErrors(add.error);
  return (
    <div className="stack">
      <PageHead
        title={t('Exams and marks')}
        sub={t('Add an exam, set each class’s subjects, enter marks, then print results.')}
      />
      {field && <div className="card stack no-print">{field}</div>}
      <ErrorNote error={exams.error} />
      {!branchId ? (
        <Empty icon="branch">{t('Choose a school to see its exams.')}</Empty>
      ) : exams.isPending ? (
        <Loading />
      ) : (
        <>
          {exams.data?.exams.length === 0 ? (
            <Empty icon="report">{t('No exam yet in this session.')}</Empty>
          ) : (
            <ul className="list">
              {exams.data?.exams.map((x) => (
                <li key={x.id}>
                  <Link to={`/marks/exam/${x.id}`} className="item">
                    <span className="grow">
                      <span className="title" style={{ display: 'block' }}>
                        {x.name}
                      </span>
                      <span className="sub" style={{ display: 'block' }}>
                        {[
                          x.start_date ? t('From {date}', { date: formatDate(x.start_date) }) : '',
                          t('{n} classes set up', { n: x.classes }),
                          t('{n} marks entered', { n: x.marks }),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    <Icon name="chevron" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {canSetup && (
            <form
              className="card stack"
              onSubmit={(e) => {
                e.preventDefault();
                add.mutate();
              }}
            >
              <h2>{t('Add an exam')}</h2>
              <TextField
                label={t('Exam name')}
                hint={t('For example: Half yearly, Annual, Unit test 1')}
                value={name}
                onChange={setName}
                error={errors.name}
                maxLength={60}
              />
              <TextField
                label={t('Starts on (optional)')}
                type="date"
                value={start}
                onChange={setStart}
                error={errors.start_date}
              />
              <ErrorNote error={add.error} />
              <Button
                variant="primary"
                busy={add.isPending}
                disabled={name.trim().length < 2}
                onClick={() => add.mutate()}
              >
                {t('Add exam')}
              </Button>
            </form>
          )}
        </>
      )}
    </div>
  );
}

/** One exam: every class with how far its marks have got. */
export function ExamPage() {
  const { id } = useParams();
  const boot = useBoot();
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [start, setStart] = useState('');
  const detail = useQuery({
    queryKey: ['marks', 'exam', id],
    queryFn: () => api.get<ExamDetail>(`/marks/exams/${id}`),
  });
  const done = async (message: string) => {
    await client.invalidateQueries({ queryKey: ['marks'] });
    toast(message);
  };
  const rename = useMutation({
    mutationFn: () => api.put(`/marks/exams/${id}`, { name, start_date: start || null }),
    onSuccess: async () => {
      setEditing(false);
      await done(t('Exam saved'));
    },
  });
  const remove = useMutation({
    mutationFn: () => api.del(`/marks/exams/${id}`),
    onSuccess: async () => {
      navigate('/marks', { replace: true });
      await done(t('Exam removed'));
    },
  });
  if (detail.isPending) return <Loading />;
  if (detail.error) return <ErrorNote error={detail.error} />;
  const d = detail.data;
  const canSetup = boot.can('marks.setup');
  return (
    <div className="stack">
      <PageHead
        title={d.exam.name}
        sub={[
          boot.branchName(d.exam.branch_id),
          d.exam.start_date ? t('From {date}', { date: formatDate(d.exam.start_date) }) : '',
        ]
          .filter(Boolean)
          .join(' · ')}
        back="/marks"
      >
        {canSetup && (
          <Button
            onClick={() => {
              setName(d.exam.name);
              setStart(d.exam.start_date ?? '');
              rename.reset();
              remove.reset();
              setEditing(true);
            }}
          >
            {t('Edit')}
          </Button>
        )}
      </PageHead>
      {d.sections.length === 0 ? (
        <Empty icon="students">{t('No class has students in this session yet.')}</Empty>
      ) : (
        <ul className="list">
          {d.sections.map((s) => {
            const all = s.students * s.papers;
            return (
              <li key={s.section_id}>
                <Link to={`/marks/exam/${id}/section/${s.section_id}`} className="item">
                  <span className="grow">
                    <span className="title" style={{ display: 'block' }}>
                      {s.label}
                    </span>
                    <span className="sub" style={{ display: 'block' }}>
                      {s.papers
                        ? t('{n} students · {p} subjects', { n: s.students, p: s.papers })
                        : t('{n} students · subjects not set', { n: s.students })}
                    </span>
                  </span>
                  {s.papers === 0 ? (
                    <Badge>{t('Not set up')}</Badge>
                  ) : s.entered >= all ? (
                    <Badge tone="green">{t('Marks complete')}</Badge>
                  ) : (
                    <Badge tone={s.entered ? 'grey' : undefined}>
                      {t('{n} of {all} marks', { n: s.entered, all })}
                    </Badge>
                  )}
                  <Icon name="chevron" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <Sheet title={t('Edit exam')} onClose={() => setEditing(false)}>
          <TextField label={t('Exam name')} value={name} onChange={setName} maxLength={60} />
          <TextField
            label={t('Starts on (optional)')}
            type="date"
            value={start}
            onChange={setStart}
          />
          <ErrorNote error={rename.error ?? remove.error} />
          <Button
            variant="primary"
            block
            busy={rename.isPending}
            disabled={name.trim().length < 2}
            onClick={() => rename.mutate()}
          >
            {t('Save')}
          </Button>
          {d.exam.marks === 0 && (
            <Button variant="danger" block busy={remove.isPending} onClick={() => remove.mutate()}>
              {t('Remove this exam')}
            </Button>
          )}
        </Sheet>
      )}
    </div>
  );
}

interface PaperDraft {
  id?: number;
  subject: string;
  max: string;
  pass: string;
}

/** Subjects of one class in an exam, with full and pass marks. */
function PapersSheet({
  sheet,
  examId,
  onClose,
}: {
  sheet: ExamSheet;
  examId: string;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [rows, setRows] = useState<PaperDraft[]>(() =>
    sheet.papers.length
      ? sheet.papers.map((p) => ({
          id: p.id,
          subject: p.subject,
          max: String(p.max_marks),
          pass: String(p.pass_marks),
        }))
      : sheet.previous.length
        ? sheet.previous.map((p) => ({
            subject: p.subject,
            max: String(p.max_marks),
            pass: String(p.pass_marks),
          }))
        : [{ subject: '', max: '100', pass: '33' }],
  );
  const change = (i: number, patch: Partial<PaperDraft>) =>
    setRows((old) => old.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  const filled = rows.filter((r) => r.subject.trim());
  const save = useMutation({
    mutationFn: () =>
      api.put(`/marks/exams/${examId}/papers`, {
        class_id: sheet.class_id,
        papers: filled.map((r) => ({
          id: r.id,
          subject: r.subject,
          max_marks: Number(r.max) || 0,
          pass_marks: Number(r.pass) || 0,
        })),
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['marks'] });
      toast(t('Subjects saved'));
      onClose();
    },
  });
  return (
    <Sheet title={t('Subjects of {class}', { class: sheet.label })} onClose={onClose}>
      <p className="muted small">
        {sheet.papers.length === 0 && sheet.previous.length > 0
          ? t('Started from this class’s last exam. Change what is different, then save.')
          : t('One row for each subject. These apply to every section of the class.')}
      </p>
      <datalist id="marks-subjects">
        {sheet.suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      {rows.map((r, i) => (
        <div className="paper-row" key={i}>
          <TextField
            label={t('Subject')}
            value={r.subject}
            onChange={(v) => change(i, { subject: v })}
            list="marks-subjects"
            maxLength={40}
          />
          <TextField
            label={t('Full marks')}
            inputMode="numeric"
            value={r.max}
            onChange={(v) => change(i, { max: v.replace(/\D/g, '') })}
          />
          <TextField
            label={t('Pass marks')}
            inputMode="numeric"
            value={r.pass}
            onChange={(v) => change(i, { pass: v.replace(/\D/g, '') })}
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
      <Button
        onClick={() =>
          setRows((old) => [
            ...old,
            {
              subject: '',
              max: old[old.length - 1]?.max ?? '100',
              pass: old[old.length - 1]?.pass ?? '33',
            },
          ])
        }
      >
        <Icon name="plus" />
        {t('Add a subject')}
      </Button>
      <ErrorNote error={save.error} />
      <Button variant="primary" block busy={save.isPending} onClick={() => save.mutate()}>
        {t('Save subjects')}
      </Button>
    </Sheet>
  );
}

/** One class in an exam: its subjects, marks entry for each, and the result table. */
export function ExamSectionPage() {
  const { id, sectionId } = useParams();
  const boot = useBoot();
  const [papersOpen, setPapersOpen] = useState(false);
  const sheet = useSheet(id, sectionId);
  if (sheet.isPending) return <Loading />;
  if (sheet.error) return <ErrorNote error={sheet.error} />;
  const s = sheet.data;
  const canSetup = boot.can('marks.setup');
  const entered = (paperId: number) =>
    s.students.filter((x) => x.marks[paperId] !== undefined).length;
  const cell = (x: ExamSheet['students'][number], paperId: number) => {
    const m = x.marks[paperId];
    return !m ? '' : m.absent ? t('AB') : showMarks(m.marks ?? 0);
  };
  const download = () =>
    downloadFile(
      `${s.exam.name}-${s.label}.csv`.replace(/\s+/g, '-'),
      '﻿' +
        toCsv([
          [
            t('Roll'),
            t('Student'),
            t('Father'),
            ...s.papers.map((p) => `${p.subject} (${p.max_marks})`),
            t('Total'),
            t('Out of'),
            '%',
            t('Grade'),
            t('Rank'),
            t('Result'),
          ],
          ...s.students.map((x) => [
            x.roll_no,
            x.name,
            x.father_name,
            ...s.papers.map((p) => cell(x, p.id)),
            x.total,
            x.max,
            x.percent,
            x.grade,
            x.rank,
            t(RESULT_LABELS[x.result]),
          ]),
        ]),
      'text/csv',
    );
  const anyMarks = s.students.some((x) => Object.keys(x.marks).length > 0);
  return (
    <div className="stack">
      <PageHead title={s.label} sub={s.exam.name} back={`/marks/exam/${id}`}>
        {canSetup && (
          <Button className="no-print" onClick={() => setPapersOpen(true)}>
            {t('Subjects')}
          </Button>
        )}
      </PageHead>
      <p className="print-only">
        <strong>
          {[boot.school.name, boot.branchName(s.exam.branch_id), s.exam.name, s.label].join(' · ')}
        </strong>
      </p>
      {s.papers.length === 0 ? (
        <Empty icon="report">
          {canSetup
            ? t('Set the subjects of this class first: tap Subjects.')
            : t('The subjects of this class are not set yet.')}
        </Empty>
      ) : s.students.length === 0 ? (
        <Empty icon="students">{t('No students in this class.')}</Empty>
      ) : (
        <>
          <section className="stack no-print">
            <h2>{t('Enter marks')}</h2>
            {s.my_papers !== null && s.my_papers.length < s.papers.length && (
              <p className="muted small" style={{ margin: 0 }}>
                {s.my_papers.length
                  ? t('You can enter marks for the subjects you teach in this class.')
                  : t('You do not teach a subject in this class, so you can only see its marks.')}
              </p>
            )}
            <ul className="list">
              {s.papers
                .filter((p) => s.my_papers === null || s.my_papers.includes(p.id))
                .map((p) => {
                  const n = entered(p.id);
                  return (
                    <li key={p.id}>
                      <Link
                        to={`/marks/exam/${id}/section/${sectionId}/paper/${p.id}`}
                        className="item"
                      >
                        <span className="grow">
                          <span className="title" style={{ display: 'block' }}>
                            {p.subject}
                          </span>
                          <span className="sub" style={{ display: 'block' }}>
                            {t('Full marks {max} · pass {pass}', {
                              max: p.max_marks,
                              pass: p.pass_marks,
                            })}
                          </span>
                        </span>
                        {n >= s.students.length ? (
                          <Badge tone="green">{t('Done')}</Badge>
                        ) : (
                          <Badge tone={n ? 'grey' : undefined}>
                            {t('{n} of {all}', { n, all: s.students.length })}
                          </Badge>
                        )}
                        <Icon name="chevron" />
                      </Link>
                    </li>
                  );
                })}
            </ul>
          </section>
          {anyMarks && (
            <section className="stack">
              <div className="row">
                <h2 className="grow">{t('Result')}</h2>
                <Button className="no-print" onClick={download}>
                  <Icon name="download" />
                  {t('Excel')}
                </Button>
                <Button className="no-print" onClick={() => window.print()}>
                  <Icon name="print" />
                  {t('Print')}
                </Button>
              </div>
              <div className="table-wrap report-table">
                <table className="marks-table">
                  <thead>
                    <tr>
                      <th>{t('Roll')}</th>
                      <th>{t('Student')}</th>
                      {s.papers.map((p) => (
                        <th key={p.id} className="num">
                          {p.subject}
                          <small> ({p.max_marks})</small>
                        </th>
                      ))}
                      <th className="num">{t('Total')}</th>
                      <th className="num">%</th>
                      <th>{t('Grade')}</th>
                      <th className="num">{t('Rank')}</th>
                      <th>{t('Result')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.students.map((x) => (
                      <tr key={x.enrolment_id}>
                        <td>{x.roll_no ?? '–'}</td>
                        <td>
                          <Link to={`/marks/card/${x.enrolment_id}`}>{x.name}</Link>
                        </td>
                        {s.papers.map((p) => {
                          const m = x.marks[p.id];
                          const low = !!m && (m.absent || (m.marks ?? 0) < p.pass_marks);
                          return (
                            <td key={p.id} className={`num ${low ? 'low' : ''}`}>
                              {cell(x, p.id)}
                            </td>
                          );
                        })}
                        <td className="num">
                          <strong>{showMarks(x.total)}</strong>
                        </td>
                        <td className="num">{x.percent ?? ''}</td>
                        <td>{x.grade}</td>
                        <td className="num">{x.rank ?? ''}</td>
                        <td>
                          <Badge tone={resultTone(x.result)}>{t(RESULT_LABELS[x.result])}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted small no-print">
                {t(
                  'Red marks are below the pass marks. Rank is among students who passed. Tap a name for the report card.',
                )}
              </p>
            </section>
          )}
        </>
      )}
      {papersOpen && <PapersSheet sheet={s} examId={id!} onClose={() => setPapersOpen(false)} />}
    </div>
  );
}

interface Entry {
  value: string;
  absent: boolean;
}

/** Marks of one subject for a class: a number beside each student, or AB for absent. */
export function EnterMarksPage() {
  const { id, sectionId, paperId } = useParams();
  const boot = useBoot();
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const sheet = useSheet(id, sectionId);
  const [entries, setEntries] = useState<Record<number, Entry>>({});
  const s = sheet.data;
  const paper = s?.papers.find((p) => p.id === Number(paperId));
  useEffect(() => {
    if (!s) return;
    setEntries(
      Object.fromEntries(
        s.students.map((x) => {
          const m = x.marks[Number(paperId)];
          return [
            x.enrolment_id,
            { value: m && m.marks !== null ? showMarks(m.marks) : '', absent: !!m?.absent },
          ];
        }),
      ),
    );
  }, [s, paperId]);
  const back = `/marks/exam/${id}/section/${sectionId}`;
  const bad = (e: Entry | undefined) => {
    if (!e || e.absent || e.value === '' || !paper) return false;
    const n = Number(e.value);
    return !Number.isFinite(n) || n < 0 || n > paper.max_marks || (n * 2) % 1 !== 0;
  };
  const save = useMutation({
    mutationFn: () =>
      api.put(`/marks/exams/${id}/marks`, {
        section_id: Number(sectionId),
        paper_id: Number(paperId),
        marks: Object.entries(entries).map(([enrolment, e]) => ({
          enrolment_id: Number(enrolment),
          marks: e.absent || e.value === '' ? null : Number(e.value),
          absent: e.absent,
        })),
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['marks'] });
      toast(t('Marks saved'));
      navigate(back);
    },
  });
  if (sheet.isPending) return <Loading />;
  if (sheet.error) return <ErrorNote error={sheet.error} />;
  if (!s || !paper)
    return (
      <Empty icon="report">{t('This subject was not found. It may have been removed.')}</Empty>
    );
  const canEnter = boot.can('marks.enter');
  const wrong = Object.values(entries).filter(bad).length;
  const filled = Object.values(entries).filter((e) => e.absent || e.value !== '').length;
  return (
    <div className="stack">
      <PageHead
        title={paper.subject}
        sub={`${s.label} · ${s.exam.name} · ${t('Full marks {max} · pass {pass}', {
          max: paper.max_marks,
          pass: paper.pass_marks,
        })}`}
        back={back}
      />
      <ul className="marks-entry">
        {s.students.map((x) => {
          const e = entries[x.enrolment_id] ?? { value: '', absent: false };
          const set = (patch: Partial<Entry>) =>
            setEntries((old) => ({ ...old, [x.enrolment_id]: { ...e, ...patch } }));
          return (
            <li key={x.enrolment_id}>
              <span className="roll">{x.roll_no ?? '–'}</span>
              <span className="grow">
                <strong>{x.name}</strong>
                {x.father_name && <small>{t('F: {name}', { name: x.father_name })}</small>}
              </span>
              <input
                inputMode="decimal"
                aria-label={t('Marks of {name}', { name: x.name })}
                aria-invalid={bad(e) || undefined}
                value={e.absent ? '' : e.value}
                placeholder={e.absent ? t('AB') : ''}
                disabled={!canEnter || e.absent}
                onChange={(ev) => set({ value: ev.target.value.replace(/[^\d.]/g, '') })}
              />
              <button
                type="button"
                className={`btn small ${e.absent ? 'danger' : ''}`}
                aria-pressed={e.absent}
                aria-label={t('{name} was absent', { name: x.name })}
                disabled={!canEnter}
                onClick={() => set({ absent: !e.absent, value: '' })}
              >
                {t('AB')}
              </button>
            </li>
          );
        })}
      </ul>
      {canEnter && (
        <div className="att-save no-print">
          <span className="muted small">
            {wrong
              ? t('{n} marks are not between 0 and {max} (half marks like 17.5 are fine).', {
                  n: wrong,
                  max: paper.max_marks,
                })
              : t('{n} of {all} entered. AB = absent.', { n: filled, all: s.students.length })}
          </span>
          <ErrorNote error={save.error} />
          <Button
            variant="primary"
            block
            busy={save.isPending}
            disabled={wrong > 0}
            onClick={() => save.mutate()}
          >
            {t('Save marks')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** A student's report card: every exam of the session. */
export function ReportCardPage() {
  const { enrolmentId } = useParams();
  const boot = useBoot();
  const card = useQuery({
    queryKey: ['marks', 'card', enrolmentId],
    queryFn: () => api.get<ReportCard>(`/marks/card/${enrolmentId}`),
  });
  if (card.isPending) return <Loading />;
  if (card.error) return <ErrorNote error={card.error} />;
  const { student: st, exams } = card.data;
  return (
    <div className="stack">
      <PageHead title={t('Report card')} sub={st.name} back="/marks">
        {exams.length > 0 && (
          <Button variant="primary" onClick={() => window.print()}>
            <Icon name="print" />
            {t('Print')}
          </Button>
        )}
      </PageHead>
      {exams.length === 0 ? (
        <Empty icon="report">{t('No marks have been entered for this student yet.')}</Empty>
      ) : (
        <article className="report-card">
          <header className="card-head">
            <img src={schoolLogo(boot.school.logo)} alt="" width={48} height={48} />
            <div>
              <strong>{boot.school.name}</strong>
              <span>
                {boot.branchName(st.branch_id)} ·{' '}
                {t('Report card {session}', { session: st.session })}
              </span>
            </div>
          </header>
          <dl className="kv">
            <dt>{t('Student')}</dt>
            <dd>{st.name}</dd>
            {st.father_name && (
              <>
                <dt>{t('Father')}</dt>
                <dd>{st.father_name}</dd>
              </>
            )}
            {st.mother_name && (
              <>
                <dt>{t('Mother')}</dt>
                <dd>{st.mother_name}</dd>
              </>
            )}
            <dt>{t('Class')}</dt>
            <dd>
              {st.label}
              {st.roll_no ? ` · ${t('Roll {n}', { n: st.roll_no })}` : ''}
            </dd>
            <dt>{t('Admission no.')}</dt>
            <dd>{st.admission_no}</dd>
            {st.dob && (
              <>
                <dt>{t('Date of birth')}</dt>
                <dd>{formatDate(st.dob)}</dd>
              </>
            )}
          </dl>
          {exams.map((x) => (
            <section key={x.id} className="stack">
              <h2>{x.name}</h2>
              <div className="table-wrap">
                <table className="marks-table">
                  <thead>
                    <tr>
                      <th>{t('Subject')}</th>
                      <th className="num">{t('Full')}</th>
                      <th className="num">{t('Pass')}</th>
                      <th className="num">{t('Marks')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {x.papers.map((p) => (
                      <tr key={p.subject}>
                        <td>{p.subject}</td>
                        <td className="num">{p.max_marks}</td>
                        <td className="num">{p.pass_marks}</td>
                        <td
                          className={`num ${p.absent || (p.marks !== null && p.marks < p.pass_marks) ? 'low' : ''}`}
                        >
                          {p.absent ? t('AB') : p.marks === null ? '–' : showMarks(p.marks)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th>{t('Total')}</th>
                      <th className="num">{x.max}</th>
                      <th />
                      <th className="num">{showMarks(x.total)}</th>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="card-result">
                <span>
                  {t('Percent')}: <strong>{x.percent ?? '–'}%</strong>
                </span>
                <span>
                  {t('Grade')}: <strong>{x.grade || '–'}</strong>
                </span>
                {x.rank !== null && (
                  <span>
                    {t('Rank in class')}: <strong>{x.rank}</strong>
                  </span>
                )}
                <span>
                  {t('Result')}: <strong>{t(RESULT_LABELS[x.result])}</strong>
                </span>
              </p>
            </section>
          ))}
          <footer className="card-signs">
            <span>{t('Class teacher')}</span>
            <span>{t('Principal')}</span>
            <span>{t('Parent')}</span>
          </footer>
        </article>
      )}
    </div>
  );
}
