import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatDate } from '../../../shared/dates';
import { amountInWords, MODE_LABELS, PAYMENT_MODES, type PaymentMode } from '../../../shared/fees';
import { formatINR as inr } from '../../../shared/format';
import {
  salaryFor,
  unitsAsDays,
  type SalaryAdvance,
  type SalarySheetRow,
  type SalarySlip,
} from '../../../shared/hr';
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
  SelectField,
  Sheet,
  TextField,
  useToast,
} from '../../components/ui';
import { monthLabel, monthOptions } from './shared';

interface Sheet_ {
  month: string;
  days: number;
  rows: SalarySheetRow[];
}
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 8);
const useRefresh = () => {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ['hr'] });
};

/** The month's salary sheet: what each person is due, who is paid, and advances. */
export function SalaryPage() {
  const boot = useBoot();
  const [month, setMonth] = useState(boot.today.slice(0, 7));
  const [open, setOpen] = useState<number | null>(null);
  const sheet = useQuery({
    queryKey: ['hr', 'salary', month, boot.user.branch_id],
    queryFn: () => api.get<Sheet_>(`/hr/salary/sheet${query({ month })}`),
  });
  const rows = sheet.data?.rows ?? [];
  const row = rows.find((r) => r.staff_id === open);
  const total = rows.reduce(
    (n, r) => ({
      due: n.due + (r.slip ? 0 : Math.max(0, r.monthly - r.deduction)),
      paid: n.paid + (r.slip?.net ?? 0),
    }),
    { due: 0, paid: 0 },
  );
  return (
    <div className="stack">
      <PageHead
        title={t('Salary')}
        sub={t('Tap a name to set the salary, give an advance or pay the month.')}
      >
        <Link to="/reports?r=hr.salary" className="btn">
          <Icon name="report" />
          {t('Salary register')}
        </Link>
      </PageHead>
      <div className="card no-print">
        <SelectField
          label={t('Month')}
          value={month}
          onChange={setMonth}
          options={monthOptions(boot.today)}
        />
      </div>
      <ErrorNote error={sheet.error} />
      {sheet.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Empty icon="staff">{t('No staff yet. Add them under Staff.')}</Empty>
      ) : (
        <>
          <p className="muted small">
            {t('Paid {paid} · still to pay about {due}', {
              paid: inr(total.paid),
              due: inr(total.due),
            })}
          </p>
          <ul className="list">
            {rows.map((r) => (
              <li key={r.staff_id}>
                <button type="button" className="item" onClick={() => setOpen(r.staff_id)}>
                  <span className="grow">
                    <span className="title" style={{ display: 'block' }}>
                      {r.name}
                    </span>
                    <span className="sub" style={{ display: 'block', whiteSpace: 'normal' }}>
                      {[
                        r.designation,
                        boot.branches.length > 1 ? boot.branchName(r.branch_id) : '',
                        r.monthly > 0
                          ? t('{amount} a month', { amount: inr(r.monthly) })
                          : t('Salary not set'),
                        r.unpaid_units > 0
                          ? t('{n} unpaid days', { n: unitsAsDays(r.unpaid_units) })
                          : '',
                        r.advance_due > 0
                          ? t('advance {amount}', { amount: inr(r.advance_due) })
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <span style={{ textAlign: 'right', flex: 'none' }}>
                    {r.slip ? (
                      <>
                        <strong>{inr(r.slip.net)}</strong>
                        <Badge tone="green">{t('Paid')}</Badge>
                      </>
                    ) : r.monthly > 0 ? (
                      <>
                        <strong>{inr(r.monthly - r.deduction)}</strong>
                        <span className="muted small" style={{ display: 'block' }}>
                          {t('to pay')}
                        </span>
                      </>
                    ) : (
                      <Badge tone="grey">{t('Set salary')}</Badge>
                    )}
                  </span>
                  <Icon name="chevron" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {row && sheet.data && (
        <StaffSalarySheet
          row={row}
          month={month}
          days={sheet.data.days}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

function StaffSalarySheet({
  row,
  month,
  days,
  onClose,
}: {
  row: SalarySheetRow;
  month: string;
  days: number;
  onClose: () => void;
}) {
  const boot = useBoot();
  const refresh = useRefresh();
  const toast = useToast();
  const [salary, setSalary] = useState(row.monthly ? String(row.monthly) : '');
  const [advance, setAdvance] = useState('');
  const [advanceNote, setAdvanceNote] = useState('');
  const suggested = Math.min(row.advance_due, Math.max(0, row.monthly - row.deduction));
  const [recover, setRecover] = useState(suggested ? String(suggested) : '');
  // The advance owed changes when one is given or cancelled in this sheet: follow it.
  useEffect(() => {
    setRecover(suggested ? String(suggested) : '');
  }, [suggested]);
  const recovering = Math.min(Number(recover) || 0, row.advance_due);
  const [other, setOther] = useState('');
  const [bonus, setBonus] = useState('');
  const [mode, setMode] = useState<PaymentMode>('cash');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [paidDate, setPaidDate] = useState(boot.today);
  const [reason, setReason] = useState('');
  const done = async (message: string) => {
    await refresh();
    toast(message);
  };
  const setPay = useMutation({
    mutationFn: () =>
      api.put(`/hr/salary/staff/${row.staff_id}`, { monthly_salary: Number(salary) || 0 }),
    onSuccess: () => done(t('Salary saved')),
  });
  const give = useMutation({
    mutationFn: () =>
      api.post('/hr/salary/advances', {
        staff_id: row.staff_id,
        date: boot.today,
        amount: Number(advance) || 0,
        note: advanceNote,
      }),
    onSuccess: async () => {
      setAdvance('');
      setAdvanceNote('');
      await done(t('Advance saved'));
    },
  });
  const pay = useMutation({
    mutationFn: () =>
      api.post<{ ok: true; id: number }>('/hr/salary/slips', {
        staff_id: row.staff_id,
        month,
        advance_recovered: recovering,
        other_deduction: Number(other) || 0,
        bonus: Number(bonus) || 0,
        paid_date: paidDate,
        mode,
        reference,
        note,
      }),
    onSuccess: () => done(t('Salary paid')),
  });
  const cancel = useMutation({
    mutationFn: () => api.post(`/hr/salary/slips/${row.slip!.id}/cancel`, { reason }),
    onSuccess: async () => {
      setReason('');
      await done(t('Payslip cancelled'));
    },
  });
  const advances = useQuery({
    queryKey: ['hr', 'advances', row.staff_id],
    queryFn: () => api.get<SalaryAdvance[]>(`/hr/salary/advances?staff_id=${row.staff_id}`),
  });
  // A preview only: the server works the amounts out again when paying.
  const preview = salaryFor({
    monthly: row.monthly,
    days,
    unpaid_units: row.unpaid_units,
    advance_recovered: recovering,
    other_deduction: Number(other) || 0,
    bonus: Number(bonus) || 0,
  });
  const err = fieldErrors(pay.error);
  return (
    <Sheet title={row.name} onClose={onClose}>
      <div className="grid2" style={{ alignItems: 'end' }}>
        <TextField
          label={t('Monthly salary (₹)')}
          value={salary}
          onChange={(v) => setSalary(digits(v))}
          inputMode="numeric"
          error={fieldErrors(setPay.error).monthly_salary}
        />
        <Button busy={setPay.isPending} disabled={salary === ''} onClick={() => setPay.mutate()}>
          {t('Set salary')}
        </Button>
      </div>
      <ErrorNote error={setPay.error} />

      <h3>{t('Salary for {month}', { month: monthLabel(month) })}</h3>
      {row.slip ? (
        <>
          <p className="note ok">
            {t('Paid {amount} on {date} by {mode}.', {
              amount: inr(row.slip.net),
              date: formatDate(row.slip.paid_date),
              mode: t(MODE_LABELS[row.slip.mode as PaymentMode]),
            })}
          </p>
          <Link to={`/hr/payslip/${row.slip.id}`} className="btn block">
            <Icon name="print" />
            {t('Open payslip')}
          </Link>
          <TextField
            label={t('To cancel this payslip, write why')}
            hint={t('It stays on record, struck through, and the month can be paid again.')}
            value={reason}
            onChange={setReason}
          />
          <ErrorNote error={cancel.error} />
          <Button
            variant="danger"
            block
            busy={cancel.isPending}
            disabled={reason.trim().length < 3}
            onClick={() => cancel.mutate()}
          >
            {t('Cancel this payslip')}
          </Button>
        </>
      ) : row.monthly <= 0 ? (
        <p className="muted">{t('Set the monthly salary above first.')}</p>
      ) : (
        <>
          <dl className="kv">
            <dt>{t('Salary')}</dt>
            <dd>{inr(row.monthly)}</dd>
            <dt>{t('Unpaid days')}</dt>
            <dd>
              {unitsAsDays(row.unpaid_units)} {t('of {n} days', { n: days })}
            </dd>
            <dt>{t('Cut for unpaid days')}</dt>
            <dd>{inr(preview.deduction)}</dd>
            {row.advance_due > 0 && (
              <>
                <dt>{t('Advance still owed')}</dt>
                <dd>{inr(row.advance_due)}</dd>
              </>
            )}
          </dl>
          {row.unmarked_days > 0 && (
            <p className="note warn">
              {t(
                '{n} working days of this month have no attendance mark for {name}. They are paid in full. Mark them first if anyone was absent.',
                { n: row.unmarked_days, name: row.name },
              )}
            </p>
          )}
          <div className="grid2">
            {row.advance_due > 0 && (
              <TextField
                label={t('Advance to take back (₹)')}
                value={recover}
                onChange={(v) => setRecover(digits(v))}
                inputMode="numeric"
                error={err.advance_recovered}
              />
            )}
            <TextField
              label={t('Other deduction (₹)')}
              value={other}
              onChange={(v) => setOther(digits(v))}
              inputMode="numeric"
            />
            <TextField
              label={t('Extra pay (₹)')}
              hint={t('Bonus or allowance')}
              value={bonus}
              onChange={(v) => setBonus(digits(v))}
              inputMode="numeric"
            />
            <TextField
              label={t('Paid on')}
              type="date"
              value={paidDate}
              onChange={setPaidDate}
              max={boot.today}
              error={err.paid_date}
            />
            <SelectField
              label={t('Paid by')}
              value={mode}
              onChange={(v) => setMode(v as PaymentMode)}
              options={PAYMENT_MODES.map((m) => ({ value: m, label: t(MODE_LABELS[m]) }))}
            />
            {mode !== 'cash' && (
              <TextField
                label={t('Reference number')}
                value={reference}
                onChange={setReference}
                error={err.reference}
              />
            )}
          </div>
          <TextField label={t('Note')} value={note} onChange={setNote} maxLength={200} />
          <p className="take">
            {t('Pay')}: <strong>{inr(Math.max(0, preview.net))}</strong>
          </p>
          <ErrorNote error={pay.error} />
          <Button
            variant="primary"
            block
            busy={pay.isPending}
            disabled={preview.net < 0}
            onClick={() => pay.mutate()}
          >
            {t('Pay salary for {month}', { month: monthLabel(month) })}
          </Button>
        </>
      )}

      <h3>{t('Advances')}</h3>
      <div className="grid2" style={{ alignItems: 'end' }}>
        <TextField
          label={t('Give an advance (₹)')}
          value={advance}
          onChange={(v) => setAdvance(digits(v))}
          inputMode="numeric"
          error={fieldErrors(give.error).amount}
        />
        <TextField
          label={t('Note')}
          value={advanceNote}
          onChange={setAdvanceNote}
          maxLength={200}
        />
      </div>
      <ErrorNote error={give.error} />
      <Button busy={give.isPending} disabled={!Number(advance)} onClick={() => give.mutate()}>
        {t('Save advance')}
      </Button>
      {(advances.data ?? []).length > 0 && (
        <ul className="list">
          {advances.data!.map((a) => (
            <AdvanceRow key={a.id} advance={a} />
          ))}
        </ul>
      )}
    </Sheet>
  );
}

function AdvanceRow({ advance: a }: { advance: SalaryAdvance }) {
  const refresh = useRefresh();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => api.post(`/hr/salary/advances/${a.id}/cancel`, { reason }),
    onSuccess: async () => {
      setAsking(false);
      await refresh();
      toast(t('Advance cancelled'));
    },
  });
  return (
    <li>
      <div className="item" style={{ cursor: 'default', flexWrap: 'wrap' }}>
        <span className="grow">
          <span className={`title ${a.cancelled_at ? 'strike' : ''}`} style={{ display: 'block' }}>
            {inr(a.amount)}
          </span>
          <span className="sub" style={{ display: 'block', whiteSpace: 'normal' }}>
            {formatDate(a.date)} · {a.given_by_name}
            {a.note ? ` · ${a.note}` : ''}
            {a.cancel_reason ? ` · ${t('Cancelled: {reason}', { reason: a.cancel_reason })}` : ''}
          </span>
        </span>
        {!a.cancelled_at && !asking && (
          <Button small variant="danger" onClick={() => setAsking(true)}>
            {t('Cancel')}
          </Button>
        )}
        {asking && (
          <div className="stack" style={{ flexBasis: '100%' }}>
            <TextField
              label={t('Why is this advance being cancelled?')}
              value={reason}
              onChange={setReason}
            />
            <ErrorNote error={cancel.error} />
            <Button
              variant="danger"
              busy={cancel.isPending}
              disabled={reason.trim().length < 3}
              onClick={() => cancel.mutate()}
            >
              {t('Cancel this advance')}
            </Button>
          </div>
        )}
      </div>
    </li>
  );
}

/** A printable payslip. */
export function PayslipPage() {
  const { id } = useParams();
  const slip = useQuery({
    queryKey: ['hr', 'payslip', id],
    queryFn: () => api.get<SalarySlip>(`/hr/salary/slips/${id}`),
  });
  if (slip.isPending) return <Loading />;
  if (slip.error) return <ErrorNote error={slip.error} />;
  return <PayslipView s={slip.data} back="/hr/salary" />;
}

/** A staff member's own payslip. */
export function MyPayslipPage() {
  const { id } = useParams();
  const slip = useQuery({
    queryKey: ['hr', 'my-payslip', id],
    queryFn: () => api.get<SalarySlip>(`/hr/me/payslips/${id}`),
  });
  if (slip.isPending) return <Loading />;
  if (slip.error) return <ErrorNote error={slip.error} />;
  return <PayslipView s={slip.data} back="/hr/my-pay" />;
}

function PayslipView({ s, back }: { s: SalarySlip; back: string }) {
  const boot = useBoot();
  const line = (label: string, value: string) => (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
  return (
    <div className="stack">
      <PageHead title={t('Payslip')} back={back}>
        <Button variant="primary" onClick={() => window.print()}>
          <Icon name="print" />
          {t('Print')}
        </Button>
      </PageHead>
      <article className={`receipt ${s.cancelled_at ? 'cancelled' : ''}`}>
        <header className="receipt-head">
          <img src={schoolLogo(boot.school.logo)} alt="" width={48} height={48} />
          <div>
            <strong>{boot.school.name}</strong>
            <span>{boot.branchName(s.branch_id)}</span>
          </div>
        </header>
        <div className="receipt-title">
          <strong>{t('Salary slip')}</strong>
          <span>{monthLabel(s.month)}</span>
        </div>
        {s.cancelled_at && (
          <p className="note danger">
            {t('Cancelled by {name}: {reason}', {
              name: s.cancelled_by_name ?? '',
              reason: s.cancel_reason ?? '',
            })}
          </p>
        )}
        <dl className="kv">
          {line(t('Name'), s.staff_name)}
          {s.designation && line(t('Post'), s.designation)}
          {line(t('Monthly salary'), inr(s.monthly_salary))}
          {line(
            t('Unpaid days'),
            `${unitsAsDays(s.unpaid_units)} ${t('of {n} days', { n: s.days_in_month })}`,
          )}
          {s.deduction > 0 && line(t('Cut for unpaid days'), `− ${inr(s.deduction)}`)}
          {s.advance_recovered > 0 &&
            line(t('Advance taken back'), `− ${inr(s.advance_recovered)}`)}
          {s.other_deduction > 0 && line(t('Other deduction'), `− ${inr(s.other_deduction)}`)}
          {s.bonus > 0 && line(t('Extra pay'), `+ ${inr(s.bonus)}`)}
          {line(
            t('Paid by'),
            `${t(MODE_LABELS[s.mode as PaymentMode])}${s.reference ? ` (${s.reference})` : ''}`,
          )}
          {line(t('Paid on'), formatDate(s.paid_date))}
          {s.note && line(t('Note'), s.note)}
        </dl>
        <div className="receipt-amount">
          <span>{t('Amount paid')}</span>
          <strong className={s.cancelled_at ? 'strike' : ''}>{inr(s.net)}</strong>
        </div>
        <p className="receipt-words">{amountInWords(s.net)}</p>
        <footer>
          <span>{t('Paid by: {name}', { name: s.paid_by_name })}</span>
          <span>{t('Signature')}</span>
        </footer>
      </article>
    </div>
  );
}
