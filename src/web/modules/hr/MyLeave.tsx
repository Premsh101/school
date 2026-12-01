import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatDate } from '../../../shared/dates';
import { unitsAsDays, type LeaveRequest, type LeaveType } from '../../../shared/hr';
import { api, query } from '../../app/api';
import { useBoot } from '../../app/boot';
import { t } from '../../app/i18n';
import {
  Badge,
  Button,
  Check,
  Empty,
  ErrorNote,
  fieldErrors,
  Loading,
  PageHead,
  SelectField,
  TextField,
  useToast,
} from '../../components/ui';
import { STATUS_LABEL, STATUS_TONE } from './Leave';

interface MyLeave {
  staff: { id: number; name: string };
  types: LeaveType[];
  requests: LeaveRequest[];
  balance: {
    leave_type_id: number;
    code: string;
    quota_units: number;
    used_units: number;
    waiting_units: number;
  }[];
}

/** A teacher's own leave: what is left, asking for leave, and the answer from the office. */
export function MyLeavePage() {
  const boot = useBoot();
  const client = useQueryClient();
  const toast = useToast();
  const [type, setType] = useState('');
  const [from, setFrom] = useState(boot.today);
  const [to, setTo] = useState(boot.today);
  const [half, setHalf] = useState(false);
  const [reason, setReason] = useState('');
  const mine = useQuery({
    queryKey: ['hr', 'my-leave', boot.session?.id],
    queryFn: () => api.get<MyLeave>(`/hr/leave/mine${query({ session_id: boot.session?.id })}`),
  });
  const refresh = () => client.invalidateQueries({ queryKey: ['hr', 'my-leave'] });
  const ask = useMutation({
    mutationFn: () =>
      api.post('/hr/leave/mine', {
        leave_type_id: Number(type),
        from_date: from,
        to_date: half ? from : to,
        half_day: half,
        reason,
      }),
    onSuccess: async () => {
      setReason('');
      await refresh();
      toast(t('Leave asked for. The office will approve it.'));
    },
  });
  const takeBack = useMutation({
    mutationFn: (id: number) => api.post(`/hr/leave/mine/${id}/cancel`, {}),
    onSuccess: async () => {
      await refresh();
      toast(t('Request taken back'));
    },
  });
  const err = fieldErrors(ask.error);
  const m = mine.data;
  return (
    <div className="stack">
      <PageHead title={t('My leave')} sub={t('Ask for leave here. The office approves it.')} />
      <ErrorNote error={mine.error} />
      {mine.isPending || !m ? (
        mine.error ? null : (
          <Loading />
        )
      ) : (
        <>
          <div className="chips">
            {m.balance
              .filter((b) => b.quota_units > 0)
              .map((b) => (
                <span key={b.leave_type_id} className="chip">
                  {t('{code}: {left} of {all} days left', {
                    code: b.code,
                    left: unitsAsDays(Math.max(0, b.quota_units - b.used_units - b.waiting_units)),
                    all: unitsAsDays(b.quota_units),
                  })}
                  {b.waiting_units > 0 &&
                    ` (${t('{n} waiting', { n: unitsAsDays(b.waiting_units) })})`}
                </span>
              ))}
          </div>
          <form
            className="card stack"
            onSubmit={(e) => {
              e.preventDefault();
              ask.mutate();
            }}
          >
            <h2>{t('Ask for leave')}</h2>
            <SelectField
              label={t('Leave type')}
              value={type}
              placeholder={t('Choose')}
              onChange={setType}
              options={m.types.map((x) => ({ value: String(x.id), label: x.name }))}
              error={err.leave_type_id}
            />
            <Check label={t('Half a day only')} checked={half} onChange={setHalf} />
            <div className="stack">
              <TextField
                label={half ? t('Date') : t('From')}
                type="date"
                value={from}
                onChange={(v) => {
                  if (!v) return;
                  setFrom(v);
                  if (to < v) setTo(v);
                }}
                error={err.from_date}
              />
              {!half && (
                <TextField
                  label={t('To')}
                  type="date"
                  value={to}
                  min={from}
                  onChange={(v) => v && setTo(v)}
                  error={err.to_date}
                />
              )}
            </div>
            <TextField label={t('Reason')} value={reason} onChange={setReason} maxLength={200} />
            <ErrorNote error={ask.error} />
            <Button
              variant="primary"
              block
              busy={ask.isPending}
              disabled={!type}
              onClick={() => ask.mutate()}
            >
              {t('Ask for leave')}
            </Button>
          </form>
          <h2>{t('My requests')}</h2>
          <ErrorNote error={takeBack.error} />
          {m.requests.length === 0 ? (
            <Empty icon="calendar">{t('No leave asked for yet.')}</Empty>
          ) : (
            <ul className="list">
              {m.requests.map((r) => (
                <li key={r.id}>
                  <div className="item" style={{ cursor: 'default' }}>
                    <span className="grow">
                      <span className="title" style={{ display: 'block' }}>
                        {r.leave_type} ·{' '}
                        {r.units === 2 ? t('1 day') : t('{n} days', { n: unitsAsDays(r.units) })}
                      </span>
                      <span className="sub" style={{ display: 'block', whiteSpace: 'normal' }}>
                        {r.from_date === r.to_date
                          ? formatDate(r.from_date)
                          : `${formatDate(r.from_date)} – ${formatDate(r.to_date)}`}
                        {r.reason ? ` · ${r.reason}` : ''}
                        {r.decision_note ? ` · ${r.decided_by_name}: ${r.decision_note}` : ''}
                      </span>
                    </span>
                    <Badge tone={STATUS_TONE[r.status]}>{t(STATUS_LABEL[r.status])}</Badge>
                    {r.status === 'pending' && (
                      <Button
                        small
                        busy={takeBack.isPending && takeBack.variables === r.id}
                        onClick={() => takeBack.mutate(r.id)}
                      >
                        {t('Take back')}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
