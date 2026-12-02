import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDate } from '../../../shared/dates';
import {
  CALL_OUTCOMES,
  OUTCOME_LABELS,
  reminderText,
  STAGE_LABELS,
  whatsappLink,
  whatsappNumber,
  type CallOutcome,
  type ReminderList,
  type ReminderRow,
} from '../../../shared/reminders';
import { api, query } from '../../app/api';
import { useBoot } from '../../app/boot';
import { t } from '../../app/i18n';
import { Kpi } from '../../components/dash';
import { Icon } from '../../components/icons';
import {
  Badge,
  Button,
  Empty,
  ErrorNote,
  Loading,
  PageHead,
  Pager,
  SelectField,
  Sheet,
  TextField,
  useToast,
} from '../../components/ui';
import { monthLabel } from '../hr/shared';
import { inr } from './shared';

const ROUND_HELP: Record<string, string> = {
  before: 'The fee is due by {date}. Remind every parent who has not paid yet.',
  due: 'Today or tomorrow is the last day to pay without a late fee ({date}).',
  after: 'The fee was due by {date}. These parents are late; the late fee is growing.',
};

function useReminders(branchId: string, page: number) {
  const boot = useBoot();
  const params = { session_id: boot.session?.id, branch_id: branchId, page };
  return useQuery({
    queryKey: ['fees', 'reminders', params],
    queryFn: () => api.get<ReminderList>(`/fees/reminders${query(params)}`),
    enabled: !!boot.session,
    placeholderData: keepPreviousData,
  });
}

/** Today's fee reminders: send each on WhatsApp or call, and note what the parent said. */
export function RemindersPage() {
  const boot = useBoot();
  const [branchId, setBranchId] = useState('');
  const [page, setPage] = useState(1);
  const [calling, setCalling] = useState<ReminderRow | null>(null);
  const list = useReminders(branchId, page);
  const d = list.data;
  return (
    <div className="stack">
      <PageHead
        title={t('Fee reminders')}
        sub={t(
          'Free: messages go from this phone’s WhatsApp. Tap WhatsApp, then press send there.',
        )}
      >
        <Link to="/reports?r=fees.reminders" className="btn">
          <Icon name="report" />
          {t('Report')}
        </Link>
      </PageHead>
      {boot.branches.length > 1 && (
        <div className="filters">
          <SelectField
            label={t('School')}
            value={branchId}
            placeholder={t('All my schools')}
            onChange={(v) => {
              setBranchId(v);
              setPage(1);
            }}
            options={boot.branches.map((b) => ({ value: String(b.id), label: b.name }))}
          />
        </div>
      )}
      <ErrorNote error={list.error} />
      {list.isPending || !d ? (
        <Loading />
      ) : (
        <>
          <div className="card stack">
            <div className="row">
              <strong className="grow">
                {t('{round} · {month}', {
                  round: t(STAGE_LABELS[d.round.stage]),
                  month: monthLabel(d.round.month),
                })}
              </strong>
              <Badge tone={d.total && d.reminded >= d.total ? 'green' : undefined}>
                {t('{n} of {all} reminded', { n: d.reminded, all: d.total })}
              </Badge>
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              {t(ROUND_HELP[d.round.stage]!, { date: formatDate(d.round.due_date) })}{' '}
              {t(
                'Reminders go out on the 18th, the 20th and the 22nd; a list stays open until the next round.',
              )}
            </p>
          </div>
          {d.rows.length === 0 ? (
            <Empty icon="collect">{t('Nobody to remind: every fee due so far is paid.')}</Empty>
          ) : (
            <ul className="remind-list">
              {d.rows.map((r) => (
                <ReminderItem key={r.enrolment_id} row={r} list={d} onCall={() => setCalling(r)} />
              ))}
            </ul>
          )}
          <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
        </>
      )}
      {calling && d && <CallSheet row={calling} onClose={() => setCalling(null)} />}
    </div>
  );
}

export function ReminderItem({
  row: r,
  list,
  onCall,
}: {
  row: ReminderRow;
  list: ReminderList;
  onCall: () => void;
}) {
  const boot = useBoot();
  const client = useQueryClient();
  const toast = useToast();
  const phone = whatsappNumber(r.phone) ? r.phone : r.phone2;
  const text = reminderText({
    stage: list.round.stage,
    school: boot.school.name,
    branch: boot.branchName(r.branch_id),
    student: r.name,
    class_label: r.class_label,
    amount: r.overdue,
    late_fee: r.late_fee,
    due_date: list.round.due_date,
  });
  const link = whatsappLink(phone, text);
  const sent = useMutation({
    mutationFn: () =>
      api.post('/fees/reminders', { enrolment_id: r.enrolment_id, channel: 'whatsapp' }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['fees', 'reminders'] });
    },
    onError: () =>
      toast(t('The message opened, but it could not be noted here. Check the internet.')),
  });
  const last = r.done[0];
  return (
    <li className={`remind-item ${r.done.length ? 'done' : ''}`}>
      <Link
        to={boot.can('fees.view') ? `/fees/student/${r.enrolment_id}` : '#'}
        className="who"
        onClick={(e) => {
          if (!boot.can('fees.view')) e.preventDefault();
        }}
      >
        <strong>
          {r.roll_no ? `${r.roll_no}. ` : ''}
          {r.name}
        </strong>
        <span className="sub">
          {[
            r.class_label,
            r.father_name && t('F: {name}', { name: r.father_name }),
            phone || t('No phone number'),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </Link>
      <div className="owe">
        <strong>{inr(r.overdue)}</strong>
        {r.late_fee > 0 && (
          <span className="sub">{t('+ {n} late fee', { n: inr(r.late_fee) })}</span>
        )}
      </div>
      {last && (
        <p className="sub last">
          <Icon name="clock" />
          {last.channel === 'whatsapp'
            ? t('WhatsApp sent by {name}', { name: last.by_name })
            : t('Called by {name}: {outcome}', {
                name: last.by_name,
                outcome: t(OUTCOME_LABELS[last.outcome as CallOutcome] ?? last.outcome),
              })}
          {last.promised_date
            ? ` · ${t('will pay on {date}', { date: formatDate(last.promised_date) })}`
            : ''}
          {last.note ? ` · ${last.note}` : ''}
        </p>
      )}
      <div className="actions">
        {link ? (
          <a
            className="btn whatsapp"
            href={link}
            target="_blank"
            rel="noreferrer"
            onClick={() => sent.mutate()}
          >
            <Icon name="phone" />
            {r.done.some((x) => x.channel === 'whatsapp') ? t('Send again') : t('WhatsApp')}
          </a>
        ) : (
          <span className="muted small">{t('No mobile number for WhatsApp')}</span>
        )}
        {phone && (
          <a className="btn" href={`tel:${phone.replace(/[^\d+]/g, '')}`} onClick={onCall}>
            <Icon name="phone" />
            {t('Call')}
          </a>
        )}
      </div>
    </li>
  );
}

/** Opens with the phone call: afterwards, note what the parent said. */
export function CallSheet({ row, onClose }: { row: ReminderRow; onClose: () => void }) {
  const boot = useBoot();
  const client = useQueryClient();
  const toast = useToast();
  const [outcome, setOutcome] = useState<CallOutcome | ''>('');
  const [promised, setPromised] = useState('');
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api.post('/fees/reminders', {
        enrolment_id: row.enrolment_id,
        channel: 'call',
        outcome,
        promised_date: outcome === 'will_pay' ? promised || null : null,
        note,
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['fees', 'reminders'] });
      toast(t('Call noted'));
      onClose();
    },
  });
  return (
    <Sheet title={t('Call to {name}', { name: row.name })} onClose={onClose}>
      <p className="muted small">{t('After the call, note what the parent said.')}</p>
      <div className="outcomes" role="group" aria-label={t('What did the parent say?')}>
        {CALL_OUTCOMES.map((o) => (
          <button
            key={o}
            type="button"
            className={`btn ${outcome === o ? 'primary' : ''}`}
            aria-pressed={outcome === o}
            onClick={() => setOutcome(o)}
          >
            {t(OUTCOME_LABELS[o])}
          </button>
        ))}
      </div>
      {outcome === 'will_pay' && (
        <TextField
          label={t('Will pay on (optional)')}
          type="date"
          min={boot.today}
          value={promised}
          onChange={setPromised}
        />
      )}
      <TextField label={t('Note (optional)')} value={note} onChange={setNote} maxLength={200} />
      <ErrorNote error={save.error} />
      <Button
        variant="primary"
        block
        busy={save.isPending}
        disabled={!outcome}
        onClick={() => save.mutate()}
      >
        {t('Save')}
      </Button>
    </Sheet>
  );
}

/** Home page: how many parents are still to be reminded today. */
export function RemindersHomeWidget() {
  const list = useReminders('', 1);
  const d = list.data;
  if (!d || d.total === 0) return null;
  return (
    <div className="kpis" style={{ marginTop: 14 }}>
      <Kpi
        label={t('Fee reminders')}
        icon="phone"
        value={String(d.total - d.reminded)}
        sub={t('{round}: {n} of {all} reminded', {
          round: t(STAGE_LABELS[d.round.stage]),
          n: d.reminded,
          all: d.total,
        })}
        to="/fees/reminders"
      />
    </div>
  );
}

/** A class teacher's whole class: who owes, with WhatsApp and call buttons, and who is paid up. */
export function ClassReminders({ sectionId }: { sectionId: number }) {
  const boot = useBoot();
  const [calling, setCalling] = useState<ReminderRow | null>(null);
  const params = { session_id: boot.session?.id, section_id: sectionId, everyone: 1 };
  const list = useQuery({
    queryKey: ['fees', 'reminders', params],
    queryFn: () => api.get<ReminderList>(`/fees/reminders${query(params)}`),
    enabled: !!boot.session,
  });
  const d = list.data;
  if (list.error) return <ErrorNote error={list.error} />;
  if (!d) return <Loading />;
  // From the 1st to the 17th this month's fee is not due yet: only those owing a past month.
  const owing = d.rows.filter((r) => r.owing_now);
  const paid = d.rows.filter((r) => !r.owing_now);
  return (
    <div className="stack">
      <div className="row">
        <h2 className="grow">{t('Fees due')}</h2>
        <Badge tone={d.total && d.reminded >= d.total ? 'green' : undefined}>
          {t('{n} of {all} reminded', { n: d.reminded, all: d.total })}
        </Badge>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        {t('{round} · {month}', {
          round: t(STAGE_LABELS[d.round.stage]),
          month: monthLabel(d.round.month),
        })}
        {' · '}
        {t(ROUND_HELP[d.round.stage]!, { date: formatDate(d.round.due_date) })}
      </p>
      {owing.length === 0 ? (
        <Empty icon="collect">{t('Nobody in this class owes fees right now.')}</Empty>
      ) : (
        <ul className="remind-list">
          {owing.map((r) => (
            <ReminderItem key={r.enrolment_id} row={r} list={d} onCall={() => setCalling(r)} />
          ))}
        </ul>
      )}
      {paid.length > 0 && (
        <details className="card">
          <summary>
            {paid.length === 1
              ? t('1 student with nothing late')
              : t('{n} students with nothing late', { n: paid.length })}
          </summary>
          <ul className="plain-list">
            {paid.map((r) => (
              <li key={r.enrolment_id}>
                {r.roll_no ? `${r.roll_no}. ` : ''}
                {r.name}
                {r.father_name ? <span className="muted"> · {r.father_name}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      )}
      {calling && <CallSheet row={calling} onClose={() => setCalling(null)} />}
    </div>
  );
}
