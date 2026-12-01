import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatDate } from '../../../shared/dates';
import {
  unitsAsDays,
  type LeaveBalance,
  type LeaveRequest,
  type LeaveStatus,
  type LeaveType,
} from '../../../shared/hr';
import type { StaffRow } from '../../../shared/types';
import { api, query } from '../../app/api';
import { useBoot } from '../../app/boot';
import { t } from '../../app/i18n';
import { Segmented } from '../../components/dash';
import { Icon } from '../../components/icons';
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
  Sheet,
  TextField,
  useToast,
} from '../../components/ui';

type Tab = 'requests' | 'balances' | 'types';
export const STATUS_TONE: Record<LeaveStatus, 'green' | 'red' | 'grey' | undefined> = {
  pending: undefined,
  approved: 'green',
  rejected: 'red',
  cancelled: 'grey',
};
export const STATUS_LABEL: Record<LeaveStatus, string> = {
  pending: 'Waiting',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};
const useRefresh = () => {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ['hr'] });
};

/** Staff leave: enter it, approve or reject it, and see what each person has left. */
export function LeavePage() {
  const boot = useBoot();
  const [tab, setTab] = useState<Tab>('requests');
  const [adding, setAdding] = useState(false);
  return (
    <div className="stack">
      <PageHead
        title={t('Staff leave')}
        sub={t('Approved leave goes into the attendance register by itself.')}
      >
        <Button variant="primary" onClick={() => setAdding(true)}>
          <Icon name="plus" />
          {t('Enter leave')}
        </Button>
      </PageHead>
      <Segmented
        label={t('View')}
        value={tab}
        onChange={setTab}
        options={[
          { value: 'requests', label: t('Leave') },
          { value: 'balances', label: t('Balances') },
          ...(boot.can('hr.settings')
            ? [{ value: 'types' as const, label: t('Leave types') }]
            : []),
        ]}
      />
      {tab === 'requests' && <Requests />}
      {tab === 'balances' && <Balances />}
      {tab === 'types' && <Types />}
      {adding && <LeaveSheet onClose={() => setAdding(false)} />}
    </div>
  );
}

function Requests() {
  const boot = useBoot();
  const [cancelling, setCancelling] = useState<LeaveRequest | null>(null);
  const [deciding, setDeciding] = useState<LeaveRequest | null>(null);
  const list = useQuery({
    queryKey: ['hr', 'leave', 'requests', boot.session?.id],
    queryFn: () =>
      api.get<LeaveRequest[]>(`/hr/leave/requests${query({ session_id: boot.session?.id })}`),
  });
  if (list.isPending) return <Loading />;
  if (list.error) return <ErrorNote error={list.error} />;
  if (list.data.length === 0)
    return <Empty icon="calendar">{t('No leave in this session yet. Tap Enter leave.')}</Empty>;
  return (
    <>
      <ul className="list">
        {list.data.map((r) => (
          <li key={r.id}>
            <div className="item" style={{ cursor: 'default', flexWrap: 'wrap' }}>
              <span className="grow">
                <span className="title" style={{ display: 'block' }}>
                  {r.staff_name}
                </span>
                <span className="sub" style={{ display: 'block', whiteSpace: 'normal' }}>
                  {r.leave_type} ·{' '}
                  {r.from_date === r.to_date
                    ? formatDate(r.from_date)
                    : `${formatDate(r.from_date)} – ${formatDate(r.to_date)}`}{' '}
                  · {t('{n} days', { n: unitsAsDays(r.units) })}
                  {r.paid ? '' : ` · ${t('without pay')}`}
                </span>
                {(r.reason || r.decision_note) && (
                  <span className="sub" style={{ display: 'block', whiteSpace: 'normal' }}>
                    {[r.reason, r.decision_note].filter(Boolean).join(' · ')}
                  </span>
                )}
              </span>
              <Badge tone={STATUS_TONE[r.status]}>{t(STATUS_LABEL[r.status])}</Badge>
              {r.status === 'pending' && (
                <Button small variant="primary" onClick={() => setDeciding(r)}>
                  {t('Approve or reject')}
                </Button>
              )}
              {(r.status === 'pending' || r.status === 'approved') && (
                <Button small variant="danger" onClick={() => setCancelling(r)}>
                  {t('Cancel')}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {cancelling && <CancelLeaveSheet request={cancelling} onClose={() => setCancelling(null)} />}
      {deciding && <DecideSheet request={deciding} onClose={() => setDeciding(null)} />}
    </>
  );
}

function CancelLeaveSheet({ request, onClose }: { request: LeaveRequest; onClose: () => void }) {
  const refresh = useRefresh();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => api.post(`/hr/leave/requests/${request.id}/cancel`, { reason }),
    onSuccess: async () => {
      await refresh();
      toast(t('Leave cancelled'));
      onClose();
    },
  });
  return (
    <Sheet title={t('Cancel leave')} onClose={onClose}>
      <p>
        {t(
          'The leave of {name} is cancelled, the days go back to their balance and the register is cleared for those days.',
          { name: request.staff_name },
        )}
      </p>
      <TextField label={t('Why is it being cancelled?')} value={reason} onChange={setReason} />
      <ErrorNote error={cancel.error} />
      <Button
        variant="danger"
        block
        busy={cancel.isPending}
        disabled={reason.trim().length < 3}
        onClick={() => cancel.mutate()}
      >
        {t('Cancel this leave')}
      </Button>
    </Sheet>
  );
}

function LeaveSheet({ onClose }: { onClose: () => void }) {
  const boot = useBoot();
  const refresh = useRefresh();
  const toast = useToast();
  const staff = useQuery({ queryKey: ['staff', ''], queryFn: () => api.get<StaffRow[]>('/staff') });
  const types = useQuery({
    queryKey: ['hr', 'leave', 'types'],
    queryFn: () => api.get<LeaveType[]>('/hr/leave/types'),
  });
  const [f, setF] = useState({
    staff_id: '',
    leave_type_id: '',
    from_date: boot.today,
    to_date: boot.today,
    half_day: false,
    reason: '',
    approve: true,
  });
  const set = <K extends keyof typeof f>(key: K, value: (typeof f)[K]) =>
    setF((old) => ({ ...old, [key]: value }));
  const save = useMutation({
    mutationFn: () =>
      api.post('/hr/leave/requests', {
        ...f,
        staff_id: Number(f.staff_id),
        leave_type_id: Number(f.leave_type_id),
        to_date: f.half_day ? f.from_date : f.to_date,
      }),
    onSuccess: async () => {
      await refresh();
      toast(f.approve ? t('Leave saved and approved') : t('Leave saved, waiting for approval'));
      onClose();
    },
  });
  const err = fieldErrors(save.error);
  return (
    <Sheet title={t('Enter leave')} onClose={onClose}>
      <SelectField
        label={t('Staff member')}
        value={f.staff_id}
        placeholder={t('Choose')}
        onChange={(v) => set('staff_id', v)}
        error={err.staff_id}
        options={(staff.data ?? [])
          .filter((s) => s.active)
          .map((s) => ({ value: String(s.id), label: s.name }))}
      />
      <SelectField
        label={t('Leave type')}
        value={f.leave_type_id}
        placeholder={t('Choose')}
        onChange={(v) => set('leave_type_id', v)}
        error={err.leave_type_id}
        options={(types.data ?? [])
          .filter((x) => x.active)
          .map((x) => ({
            value: String(x.id),
            label: `${x.name}${x.paid ? '' : ` (${t('without pay')})`}`,
          }))}
      />
      <Check label={t('Half day only')} checked={f.half_day} onChange={(v) => set('half_day', v)} />
      <div className="grid2">
        <TextField
          label={f.half_day ? t('Date') : t('From')}
          type="date"
          value={f.from_date}
          onChange={(v) =>
            setF((old) => ({ ...old, from_date: v, to_date: v > old.to_date ? v : old.to_date }))
          }
          error={err.from_date}
        />
        {!f.half_day && (
          <TextField
            label={t('To')}
            type="date"
            value={f.to_date}
            onChange={(v) => set('to_date', v)}
            error={err.to_date}
            min={f.from_date}
          />
        )}
      </div>
      <TextField
        label={t('Reason')}
        value={f.reason}
        onChange={(v) => set('reason', v)}
        maxLength={200}
      />
      <Check label={t('Approve it now')} checked={f.approve} onChange={(v) => set('approve', v)} />
      <p className="muted small">
        {t('Sundays and holidays inside the dates are not counted as leave.')}
      </p>
      <ErrorNote error={save.error} />
      <Button
        variant="primary"
        block
        busy={save.isPending}
        disabled={!f.staff_id || !f.leave_type_id}
        onClick={() => save.mutate()}
      >
        {t('Save leave')}
      </Button>
    </Sheet>
  );
}

function Balances() {
  const boot = useBoot();
  const list = useQuery({
    queryKey: ['hr', 'leave', 'balances', boot.session?.id],
    queryFn: () =>
      api.get<LeaveBalance[]>(`/hr/leave/balances${query({ session_id: boot.session?.id })}`),
  });
  if (list.isPending) return <Loading />;
  if (list.error) return <ErrorNote error={list.error} />;
  if (list.data.length === 0) return <Empty icon="staff">{t('No staff yet.')}</Empty>;
  const types = list.data[0]!.types;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>{t('Name')}</th>
            {types.map((x) => (
              <th key={x.leave_type_id} className="num">
                {x.code}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {list.data.map((s) => (
            <tr key={s.staff_id}>
              <th scope="row">{s.name}</th>
              {s.types.map((x) => (
                <td key={x.leave_type_id} className="num">
                  {x.quota_units > 0
                    ? t('{used} of {quota}', {
                        used: unitsAsDays(x.used_units),
                        quota: unitsAsDays(x.quota_units),
                      })
                    : unitsAsDays(x.used_units)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small" style={{ padding: '8px 12px' }}>
        {t('Days taken in session {name}, of the days allowed.', {
          name: boot.session?.name ?? '',
        })}
      </p>
    </div>
  );
}

function Types() {
  const [editing, setEditing] = useState<LeaveType | 'new' | null>(null);
  const types = useQuery({
    queryKey: ['hr', 'leave', 'types'],
    queryFn: () => api.get<LeaveType[]>('/hr/leave/types'),
  });
  if (types.isPending) return <Loading />;
  if (types.error) return <ErrorNote error={types.error} />;
  return (
    <>
      <ul className="list">
        {types.data.map((x) => (
          <li key={x.id}>
            <button type="button" className="item" onClick={() => setEditing(x)}>
              <span className="grow">
                <span className="title" style={{ display: 'block' }}>
                  {x.name} ({x.code})
                </span>
                <span className="sub" style={{ display: 'block' }}>
                  {x.yearly_days > 0
                    ? t('{n} days a year', { n: x.yearly_days })
                    : t('No yearly limit')}{' '}
                  · {x.paid ? t('Paid') : t('Without pay')}
                </span>
              </span>
              {!x.active && <Badge tone="grey">{t('Not in use')}</Badge>}
              <Icon name="chevron" />
            </button>
          </li>
        ))}
      </ul>
      <Button onClick={() => setEditing('new')}>
        <Icon name="plus" />
        {t('Add leave type')}
      </Button>
      {editing && (
        <TypeSheet type={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

function TypeSheet({ type, onClose }: { type: LeaveType | null; onClose: () => void }) {
  const refresh = useRefresh();
  const toast = useToast();
  const [f, setF] = useState({
    code: type?.code ?? '',
    name: type?.name ?? '',
    yearly_days: type ? String(type.yearly_days) : '',
    paid: type ? !!type.paid : true,
    active: type ? !!type.active : true,
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...f, yearly_days: Number(f.yearly_days) || 0 };
      return type ? api.put(`/hr/leave/types/${type.id}`, body) : api.post('/hr/leave/types', body);
    },
    onSuccess: async () => {
      await refresh();
      toast(t('Saved'));
      onClose();
    },
  });
  const err = fieldErrors(save.error);
  return (
    <Sheet title={type ? t('Edit leave type') : t('Add leave type')} onClose={onClose}>
      <TextField
        label={t('Name')}
        value={f.name}
        onChange={(v) => setF((o) => ({ ...o, name: v }))}
        error={err.name}
      />
      <TextField
        label={t('Short code')}
        hint={t('2 to 5 letters, for example CL')}
        value={f.code}
        onChange={(v) => setF((o) => ({ ...o, code: v.toUpperCase() }))}
        error={err.code}
        maxLength={5}
      />
      <TextField
        label={t('Days allowed in a year')}
        hint={t('0 = no limit')}
        value={f.yearly_days}
        onChange={(v) => setF((o) => ({ ...o, yearly_days: v.replace(/\D/g, '') }))}
        inputMode="numeric"
      />
      <Check
        label={t('Paid leave (no cut in salary)')}
        checked={f.paid}
        onChange={(v) => setF((o) => ({ ...o, paid: v }))}
      />
      {type && (
        <Check
          label={t('In use')}
          checked={f.active}
          onChange={(v) => setF((o) => ({ ...o, active: v }))}
        />
      )}
      <ErrorNote error={save.error} />
      <Button variant="primary" block busy={save.isPending} onClick={() => save.mutate()}>
        {t('Save')}
      </Button>
    </Sheet>
  );
}

/** Approve or reject a request, with a comment the staff member sees in My leave. */
function DecideSheet({ request: r, onClose }: { request: LeaveRequest; onClose: () => void }) {
  const refresh = useRefresh();
  const toast = useToast();
  const [note, setNote] = useState('');
  const decide = useMutation({
    mutationFn: (approve: boolean) =>
      api.post(`/hr/leave/requests/${r.id}/decide`, { approve, note }),
    onSuccess: async (_d, approve) => {
      await refresh();
      toast(approve ? t('Leave approved') : t('Leave rejected'));
      onClose();
    },
  });
  return (
    <Sheet title={t('Leave of {name}', { name: r.staff_name })} onClose={onClose}>
      <p style={{ margin: 0 }}>
        {r.leave_type} ·{' '}
        {r.from_date === r.to_date
          ? formatDate(r.from_date)
          : `${formatDate(r.from_date)} – ${formatDate(r.to_date)}`}{' '}
        · {t('{n} days', { n: unitsAsDays(r.units) })}
      </p>
      {r.reason && (
        <p className="muted" style={{ margin: 0 }}>
          {t('Reason: {reason}', { reason: r.reason })}
        </p>
      )}
      <TextField
        label={t('Comment (optional)')}
        hint={t('The staff member sees this in My leave.')}
        value={note}
        onChange={setNote}
        maxLength={200}
      />
      <ErrorNote error={decide.error} />
      <div className="grid2">
        <Button
          variant="primary"
          block
          busy={decide.isPending && decide.variables}
          onClick={() => decide.mutate(true)}
        >
          {t('Approve')}
        </Button>
        <Button
          variant="danger"
          block
          busy={decide.isPending && !decide.variables}
          onClick={() => decide.mutate(false)}
        >
          {t('Reject')}
        </Button>
      </div>
    </Sheet>
  );
}
