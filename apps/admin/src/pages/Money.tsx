/** Payments report (date range, by method, CSV), dues list with ageing, the verification queue and the printable receipt. */
import { type DueRow, methodId, type Payment, paymentKind, paymentStatus, rejectSchema } from '@gym/shared';
import { type FormEvent, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth, useSession } from '../auth';
import { downloadCsv, StatusPill, useFmt, useToday, useWhatsApp } from '../gym';
import { useForm } from '../form';
import { useT } from '../i18n';
import { Chips, Empty, Field, LoadError, Modal, Skeleton, TextField, useErrorText, useLoad, useReloadOnReturn, useToast } from '../ui';

/* ---------- payments ---------- */
export function PaymentsPage() {
  const t = useT(), fmt = useFmt(), today = useToday();
  // Empty = this month up to today, worked out each time: a page left open overnight still shows today's payments.
  const [fromSet, setFrom] = useState(''), [toSet, setTo] = useState('');
  const to = toSet || today, from = fromSet || `${to.slice(0, 8)}01`;
  const { data, error, reload } = useLoad(() => api('pay.list', { from, to }).then(r => r.payments), [from, to]);
  useReloadOnReturn(reload);
  const done = useMemo(() => (data ?? []).filter(p => paymentStatus(p) === 'completed'), [data]);
  const total = done.reduce((a, p) => a + p.amount, 0);
  const byMethod = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of done) m.set(methodId(p.method), (m.get(methodId(p.method)) ?? 0) + p.amount);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [done]);
  const exportCsv = () => downloadCsv(`payments-${from}-${to}.csv`, [
    ['date', 'invoice', 'member', 'for', 'plan', 'from', 'to', 'method', 'reference', 'amount', 'stillOwed', 'status', 'receivedBy'],
    ...(data ?? []).map(p => [p.day, p.invoiceNo ?? '', p.name, paymentKind(p), p.plan, p.from, p.to, fmt.method(p.method), p.reference ?? '', p.amount, p.dueAfter ?? '', paymentStatus(p), p.receivedByName ?? ''])
  ]);
  return (
    <div className="stack">
      <p className="muted">{t('payments.help')}</p>
      <div className="row">
        <Field label={t('common.from')}>{id => <input id={id} type="date" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} />}</Field>
        <Field label={t('common.to')}>{id => <input id={id} type="date" value={to} min={from} max={today} onChange={e => e.target.value && setTo(e.target.value)} />}</Field>
        <button type="button" className="btn ghost" disabled={!data?.length} onClick={exportCsv}>{t('common.export')}</button>
      </div>
      {error ? <LoadError error={error} retry={reload} /> : !data ? <Skeleton rows={5} /> : (
        <>
          <section className="kpis">
            <div className="kpi"><small>{t('common.total')}</small><b>{fmt.money(total)}</b><small className="muted">{t('payments.count', { n: done.length })}</small></div>
            {byMethod.map(([m, n]) => <div className="kpi" key={m}><small>{fmt.method(m)}</small><b>{fmt.money(n)}</b></div>)}
          </section>
          {data.length === 0 ? <Empty text={t('common.none')} /> : (
            <div className="tablewrap"><table>
              <thead><tr><th>{t('payments.colDate')}</th><th>{t('payments.colMember')}</th><th>{t('payments.colFor')}</th><th>{t('payments.colMethod')}</th><th className="num">{t('payments.colAmount')}</th><th>{t('payments.colBy')}</th></tr></thead>
              <tbody>{data.map(p => (
                <tr key={p.id} className={paymentStatus(p) === 'completed' ? '' : 'off'}>
                  <td className="nowrap">{fmt.day(p.day)}</td>
                  <td><Link to={`/members/${p.memberId}`}>{p.name}</Link></td>
                  <td>{t(`kind.${paymentKind(p)}`)}{p.plan ? ` · ${p.plan}` : ''}{paymentStatus(p) !== 'completed' && <span className="pill tone-warn">{t(`pstatus.${paymentStatus(p)}`)}</span>}</td>
                  <td>{fmt.method(p.method)}{p.reference ? <small className="muted">{p.reference}</small> : null}</td>
                  <td className={`num${p.amount < 0 ? ' bad' : ''}`}><a href={`/app/receipt/p/${p.id}`} target="_blank" rel="noopener">{fmt.money(p.amount)}</a></td>
                  <td>{p.receivedByName ?? ''}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </>
      )}
    </div>
  );
}

/* ---------- dues ---------- */
export function DuesPage() {
  const t = useT(), fmt = useFmt(), wa = useWhatsApp(), toast = useToast();
  const { data, error, reload } = useLoad(() => Promise.all([api('pay.duesList'), api('members.list')]));
  const [bucket, setBucket] = useState<('all' | DueRow['bucket'])[]>(['all']);
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={5} />;
  const [{ rows }, { templates, members }] = data;
  const shown = rows.filter(r => bucket.includes('all') || bucket.includes(r.bucket));
  const sum = (b: string) => rows.filter(r => b === 'all' || r.bucket === b).reduce((a, r) => a + r.amount, 0);
  function remind(r: DueRow) {
    const m = members.find(x => x.id === r.memberId);
    const link = m ? wa(m, templates, 'remind', { amount: r.amount }) : '';
    if (!link) return toast(t('mp.noPhone'), 'bad');
    window.open(link, '_blank', 'noopener');
    void api('members.reminded', { id: r.memberId, kind: 'remind' });
  }
  return (
    <div className="stack">
      <p className="muted">{t('dues.help')}</p>
      <section className="kpis">
        {(['all', '0-7', '8-30', '30+'] as const).map(b => (
          <div className="kpi" key={b}><small>{b === 'all' ? t('common.total') : t('dues.bucket', { range: b })}</small><b className={b === '30+' ? 'bad' : ''}>{fmt.money(sum(b))}</b></div>
        ))}
      </section>
      <Chips label={t('nav.dues')} value={bucket} onChange={v => setBucket(v.length ? v : ['all'])}
        options={[{ value: 'all' as const, label: t('common.all') }, ...(['0-7', '8-30', '30+'] as const).map(b => ({ value: b, label: t('dues.bucket', { range: b }) }))]} />
      {shown.length === 0 ? <Empty text={t('dues.none')} /> : (
        <ul className="list">{shown.map(r => (
          <li key={`${r.memberId}-${r.kind}`}>
            <div className="grow">
              <Link to={`/members/${r.memberId}`}><b>{r.name}</b></Link> {r.code && <span className="tag">{r.code}</span>} <StatusPill status={r.status} />
              <small className="muted">{t(r.kind === 'partial' ? 'dues.partial' : 'dues.renewal')} · {fmt.day(r.since)} · {t('dues.daysLate', { n: r.days })}</small>
            </div>
            <b className={r.bucket === '30+' ? 'bad' : ''}>{fmt.money(r.amount)}</b>
            <button type="button" className="btn ghost sm" onClick={() => remind(r)}>💬 {t('dues.remind')}</button>
            <Link className="btn primary sm" to={`/members/${r.memberId}?pay=1`}>{t('dues.take')}</Link>
          </li>
        ))}</ul>
      )}
    </div>
  );
}

/* ---------- verification queue ---------- */
export function VerifyPage() {
  const t = useT(), fmt = useFmt(), toast = useToast(), errText = useErrorText();
  const { data, error, reload, setData } = useLoad(() => api('pay.pending').then(r => r.payments));
  const [rejecting, setRejecting] = useState<Payment | null>(null), [busy, setBusy] = useState('');
  const drop = (id: string) => setData(l => (l ?? []).filter(p => p.id !== id));
  async function approve(p: Payment) {
    setBusy(p.id);
    try { await api('pay.approve', { paymentId: p.id }); drop(p.id); toast(t('verify.approved')); } catch (e) { toast(errText(e).text, 'bad'); } finally { setBusy(''); }
  }
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={3} />;
  return (
    <div className="stack">
      <p className="muted">{t('verify.help')}</p>
      {data.length === 0 ? <Empty text={t('verify.none')} /> : (
        <ul className="list">{data.map(p => (
          <li key={p.id}>
            <div className="grow">
              <Link to={`/members/${p.memberId}`}><b>{p.name}</b></Link> · {t(`kind.${paymentKind(p)}`)}{p.plan ? ` · ${p.plan}` : ''}
              <small className="muted">{fmt.day(p.day)} · {fmt.method(p.method)}{p.reference ? ` · ${t('verify.ref')} ${p.reference}` : ''}{p.notes ? ` · ${p.notes}` : ''}</small>
            </div>
            <b>{fmt.money(p.amount)}</b>
            <button type="button" className="btn ghost sm" disabled={busy === p.id} onClick={() => setRejecting(p)}>{t('verify.reject')}</button>
            <button type="button" className="btn primary sm" disabled={busy === p.id} onClick={() => void approve(p)}>{t('verify.approve')}</button>
          </li>
        ))}</ul>
      )}
      {rejecting && <RejectDialog payment={rejecting} onClose={() => setRejecting(null)} onDone={() => { drop(rejecting.id); setRejecting(null); toast(t('verify.rejected')); }} />}
    </div>
  );
}

function RejectDialog({ payment, onClose, onDone }: { payment: Payment; onClose(): void; onDone(): void }) {
  const t = useT();
  const f = useForm({ paymentId: payment.id, reason: '' });
  const [err, setErr] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(rejectSchema); if (!v) return;
    setErr(await f.submit(async () => { await api('pay.reject', v); onDone(); }));
  }
  return (
    <Modal title={`${t('verify.reject')} · ${payment.name}`} onClose={onClose}>
      <form noValidate onSubmit={e => void save(e)}>
        <TextField form={f.form} set={f.set} errors={f.errors} name="reason" label={t('verify.rejectReason')} maxLength={300} autoFocus />
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button><button className="btn danger" disabled={f.busy}>{t('verify.reject')}</button></div>
      </form>
    </Modal>
  );
}

/* ---------- printable receipt / invoice (opens in its own tab) ---------- */
export function ReceiptPage() {
  const { kind = 'p', id = '' } = useParams(), t = useT(), fmt = useFmt(), { settings } = useSession(), auth = useAuth();
  const { data, error, reload } = useLoad(() => api('receipt.get', kind === 'i' ? { invoiceId: id } : { paymentId: id }), [kind, id]);
  if (!auth.can('payments.record')) return <p className="banner warn">{t('error.forbidden')}</p>;
  if (error) return <main className="receipt"><LoadError error={error} retry={reload} /></main>;
  if (!data) return <main className="receipt"><Skeleton rows={4} /></main>;
  const { payment: p, invoice: inv, member } = data;
  const refund = !!p && p.amount < 0;
  return (
    <main className="receipt">
      <div className="row noprint"><button type="button" className="btn primary" onClick={() => window.print()}>{t('pay.printReceipt')}</button></div>
      <article className="paper">
        <header>
          <div><h1>{settings.name}</h1><p>{[settings.address || settings.city, settings.phone, settings.email].filter(Boolean).join(' · ')}</p></div>
          <div className="doc"><h2>{refund ? t('kind.refund') : inv ? t('rc.invoice') : t('rc.receipt')}</h2><p>{t('rc.no')} {inv?.number ?? p?.id}<br />{t('rc.date')} {fmt.day(inv?.day ?? p?.day ?? '')}</p></div>
        </header>
        <p><b>{t('rc.member')}:</b> {member.name}{member.code ? ` (${member.code})` : ''}{member.phone ? ` · ${member.phone}` : ''}</p>
        {inv ? (
          <table>
            <thead><tr><th>{t('rc.item')}</th><th className="num">{t('rc.amount')}</th></tr></thead>
            <tbody>
              {inv.items.map((it, i) => <tr key={i}><td>{it.label === 'admission' ? t('item.admission') : it.label === 'credit' ? t('item.credit') : it.label}</td><td className="num">{fmt.money(it.amount)}</td></tr>)}
              {inv.discount > 0 && <tr><td>{t('rc.discount')} {inv.discountLabel && inv.discountLabel !== 'discount' ? `(${inv.discountLabel})` : ''}</td><td className="num">− {fmt.money(inv.discount)}</td></tr>}
              {inv.tax > 0 && <tr><td>{inv.taxLabel} {inv.taxPercent}% {inv.taxInclusive ? t('pay.taxIncl') : ''}</td><td className="num">{fmt.money(inv.tax)}</td></tr>}
            </tbody>
            <tfoot>
              <tr><th>{t('rc.total')}</th><th className="num">{fmt.money(inv.total)}</th></tr>
              <tr><td>{t('rc.paid')}</td><td className="num">{fmt.money(inv.paid)}</td></tr>
              {inv.due > 0 && <tr><td><b>{t('rc.due')}</b></td><td className="num"><b>{fmt.money(inv.due)}</b></td></tr>}
            </tfoot>
          </table>
        ) : p ? (
          <table><tbody>
            <tr><td>{t(`kind.${paymentKind(p)}`)}{p.notes ? ` — ${p.notes}` : ''}</td><td className="num">{fmt.money(p.amount)}</td></tr>
            {(p.dueAfter ?? 0) > 0 && <tr><td>{t('rc.due')}</td><td className="num">{fmt.money(p.dueAfter ?? 0)}</td></tr>}
          </tbody></table>
        ) : null}
        {p && (
          <dl className="lines">
            <div><dt>{t('rc.method')}</dt><dd>{fmt.method(p.method)}{p.reference ? ` · ${t('rc.ref')} ${p.reference}` : ''}</dd></div>
            {p.to && <div><dt>{t('rc.period')}</dt><dd>{fmt.day(p.from)} → {fmt.day(p.to)}</dd></div>}
            {p.receivedByName && <div><dt>{t('rc.receivedBy')}</dt><dd>{p.receivedByName}</dd></div>}
          </dl>
        )}
        <footer>{t('rc.thanks')}</footer>
      </article>
    </main>
  );
}
