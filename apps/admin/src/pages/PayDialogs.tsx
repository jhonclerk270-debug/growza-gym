/** Money dialogs on a member: take fee, change plan, pay dues, refund; plus freeze and cancel. */
import {
  type Invoice, type MemberView, type Payment, type PaymentMethod, type Templates, type UpgradeQuote,
  bill, cancelSchema, duesSchema, freezeSchema, isDay, planEnd, refundSchema, renewStart, saleSchema, upgradeSchema
} from '@gym/shared';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { api } from '../api';
import { useForm } from '../form';
import { useFmt, useGym, useToday, useWhatsApp } from '../gym';
import { useT } from '../i18n';
import { Chips, Field, Modal, TextField, useErrorText, useToast } from '../ui';

type Done = { member: MemberView; payment: Payment; invoice?: Invoice };

/** Payment chips: only the methods the gym switched on. */
function MethodChips({ value, onChange, error }: { value: string; onChange(m: PaymentMethod): void; error?: string }) {
  const t = useT(), fmt = useFmt();
  return (
    <Field label={t('pay.method')} error={error}>
      {() => <Chips label={t('pay.method')} value={[value as PaymentMethod]} onChange={v => v[0] && onChange(v[0])} options={fmt.methods.map(m => ({ value: m, label: fmt.method(m) }))} />}
    </Field>
  );
}

function Lines({ rows }: { rows: [ReactNode, ReactNode, string?][] }) {
  return <dl className="lines">{rows.map(([k, v, cls], i) => <div key={i} className={cls}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

/** After a payment: receipt on WhatsApp, print. */
function PaidView({ done, templates, onClose }: { done: Done; templates: Templates; onClose(): void }) {
  const t = useT(), fmt = useFmt(), wa = useWhatsApp(), errText = useErrorText();
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const m = done.member;
  async function send() {
    setBusy(true); setErr('');
    try {
      const token = (await api('members.card', { id: m.id })).token;
      const link = wa({ name: m.name, phone: m.phone, fee: m.fee, dueDate: m.dueDate }, templates, 'receipt', { token, amount: done.payment.amount, method: done.payment.method });
      if (!link) { setErr(t('mp.noPhone')); return; }
      window.open(link, '_blank', 'noopener');
      void api('members.reminded', { id: m.id, kind: 'receipt' });
    } catch (e) { setErr(errText(e).text); } finally { setBusy(false); }
  }
  return (
    <div className="stack">
      <p className="banner ok" role="status">✓ {t('pay.recorded')}</p>
      <Lines rows={[
        [t('pay.amount'), <b key="a">{fmt.money(done.payment.amount)}</b>],
        [t('rc.method'), fmt.method(done.payment.method)],
        ...(done.payment.kind !== 'dues' && done.payment.kind !== 'refund' ? [[t('pay.validTill'), fmt.day(m.dueDate)] as [string, string]] : []),
        ...((m.dueAmount ?? 0) > 0 ? [[t('pay.owesNow'), <b key="o" className="bad">{fmt.money(m.dueAmount ?? 0)}</b>] as [string, ReactNode]] : [])
      ]} />
      {err && <p className="banner bad" role="alert">{err}</p>}
      <div className="row end">
        <a className="btn ghost" href={`/app/receipt/p/${done.payment.id}`} target="_blank" rel="noopener">{t('pay.printReceipt')}</a>
        {done.payment.amount > 0 && <button type="button" className="btn ghost" disabled={busy} onClick={() => void send()}>💬 {t('pay.sendReceipt')}</button>}
        <button type="button" className="btn primary" onClick={onClose}>{t('common.close')}</button>
      </div>
    </div>
  );
}

/* ---------- take fee (new period) ---------- */
export function SaleDialog({ member, templates, onClose, onDone }: { member: MemberView; templates: Templates; onClose(): void; onDone(d: Done): void }) {
  const t = useT(), fmt = useFmt(), gym = useGym(), today = useToday();
  const plans = (gym.plans ?? []).filter(p => p.active);
  const startPlan = plans.find(p => p.id === member.planId) ?? plans[0];
  const isNew = !member.periodFrom && !member.visits;
  const f = useForm({
    memberId: member.id, planId: startPlan?.id ?? '', start: (isNew ? 'today' : 'continue') as 'continue' | 'today' | 'date', startDay: today,
    admission: isNew && (startPlan?.admissionFee ?? 0) > 0, discount: '0', promoCode: '', method: (fmt.methods[0] ?? 'cash') as PaymentMethod,
    amount: '', reference: '', notes: ''
  });
  const toast = useToast();
  // Closing without recording says so: the fee is NOT taken yet.
  const leave = () => { toast(t('pay.notRecorded'), 'bad'); onClose(); };
  const [promo, setPromo] = useState<{ code: string; off: number } | null>(null), [promoErr, setPromoErr] = useState('');
  const [err, setErr] = useState(''), [done, setDone] = useState<Done | null>(null);
  const plan = plans.find(p => p.id === f.form.planId);
  let from = f.form.start === 'continue' ? renewStart(member, today) : f.form.start === 'today' ? today : f.form.startDay;
  if (f.form.start === 'continue' && member.freeze && member.freeze.to > from) from = member.dueDate;
  const to = plan && isDay(from) ? planEnd(from, plan) : '';
  const promoOff = promo && promo.code === f.form.promoCode.trim().toUpperCase() ? promo.off : 0;
  const subtotal = (plan?.price ?? 0) + (f.form.admission && plan ? plan.admissionFee : 0);
  const b = bill(subtotal, (Number(f.form.discount) || 0) + promoOff, fmt.settings);
  const owed = member.dueAmount ?? 0;
  const amount = f.form.amount === '' ? b.total : Number(f.form.amount) || 0;
  const willOwe = Math.max(0, owed + b.total - amount);

  async function checkPromo() {
    setPromoErr('');
    const code = f.form.promoCode.trim().toUpperCase();
    if (!code || !plan) return;
    try { const r = await api('promos.check', { code, planId: plan.id }); if (r.valid) setPromo({ code, off: r.discount }); else { setPromo(null); setPromoErr(t('pay.promoInvalid')); } } catch { setPromoErr(t('common.error')); }
  }
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(saleSchema);
    if (!v) return;
    setErr(await f.submit(async () => { const r = await api('pay.sale', { ...v, amount }); setDone(r); onDone(r); }));
  }
  if (done) return <Modal title={t('pay.titleSale')} onClose={onClose}><PaidView done={done} templates={templates} onClose={onClose} /></Modal>;
  const tf = { form: f.form, set: f.set, errors: f.errors };
  return (
    <Modal title={`${t('pay.titleSale')} · ${member.name}`} onClose={leave}>
      <form noValidate onSubmit={e => void save(e)}>
        <Field label={t('pay.plan')} error={f.errors.planId}>
          {() => <Chips label={t('pay.plan')} value={[f.form.planId]} onChange={v => { f.set('planId', v[0] ?? ''); f.set('amount', ''); setPromo(null); }} options={plans.map(p => ({ value: p.id, label: `${p.name} · ${fmt.money(p.price)}` }))} />}
        </Field>
        <Field label={t('pay.start')} error={f.errors.startDay}>
          {() => <Chips label={t('pay.start')} value={[f.form.start]} onChange={v => v[0] && f.set('start', v[0])}
            options={[{ value: 'continue' as const, label: t('pay.startContinue', { date: fmt.day(renewStart(member, today)) }) }, { value: 'today' as const, label: t('pay.startToday') }, { value: 'date' as const, label: t('pay.startDate') }]} />}
        </Field>
        {f.form.start === 'date' && <TextField {...tf} name="startDay" label={t('pay.startDate')} type="date" />}
        {plan && plan.admissionFee > 0 && <label className="check"><input type="checkbox" checked={f.form.admission} onChange={e => f.set('admission', e.target.checked)} />{t('pay.admission', { amount: fmt.money(plan.admissionFee) })}</label>}
        <div className="grid2">
          <TextField {...tf} name="discount" label={t('pay.discount')} type="number" min={0} inputMode="numeric" />
          <Field label={t('pay.promo')} error={promoErr || f.errors.promoCode} help={promoOff ? t('pay.promoOk', { amount: fmt.money(promoOff) }) : undefined}>
            {id => <div className="row nowrap"><input id={id} className="grow" value={f.form.promoCode} maxLength={20} onChange={e => { f.set('promoCode', e.target.value.toUpperCase()); setPromoErr(''); }} /><button type="button" className="btn ghost sm" onClick={() => void checkPromo()}>{t('pay.promoCheck')}</button></div>}
          </Field>
        </div>
        <MethodChips value={f.form.method} onChange={m => f.set('method', m)} error={f.errors.method} />
        <div className="grid2">
          <Field label={t('pay.amount')} error={f.errors.amount}>
            {id => <div className="row nowrap"><input id={id} className="grow" type="number" min={0} inputMode="numeric" value={f.form.amount === '' ? String(b.total) : f.form.amount} onChange={e => f.set('amount', e.target.value)} /><button type="button" className="btn ghost sm" onClick={() => f.set('amount', String(b.total + owed))}>{t('pay.full')}</button></div>}
          </Field>
          <TextField {...tf} name="reference" label={t('pay.reference')} maxLength={80} />
        </div>
        <TextField {...tf} name="notes" label={t('pay.notes')} maxLength={300} />
        <Lines rows={[
          [t('pay.subtotal'), fmt.money(b.subtotal)],
          ...(b.discount ? [[t('pay.discount'), `− ${fmt.money(b.discount)}`] as [string, string]] : []),
          ...(b.tax ? [[`${t('pay.tax', { label: fmt.settings.taxLabel, percent: fmt.settings.taxPercent })} ${fmt.settings.taxInclusive ? t('pay.taxIncl') : ''}`, fmt.money(b.tax)] as [string, string]] : []),
          [t('pay.total'), <b key="t">{fmt.money(b.total)}</b>, 'strong'],
          ...(owed ? [[t('pay.oldDues'), fmt.money(owed)] as [string, string]] : []),
          ...(willOwe ? [[t('pay.willOwe'), <b key="w" className="bad">{fmt.money(willOwe)}</b>] as [string, ReactNode]] : []),
          [t('pay.validTill'), to ? fmt.day(to) : '—']
        ]} />
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end">
          <small className="muted grow">{t('pay.pressRecord')}</small>
          <button type="button" className="btn ghost" onClick={leave}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={f.busy || !plan}>{f.busy ? t('common.saving') : `${t('pay.record')} · ${fmt.money(amount)}`}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- change plan (pro-rated) ---------- */
export function UpgradeDialog({ member, templates, onClose, onDone }: { member: MemberView; templates: Templates; onClose(): void; onDone(d: Done): void }) {
  const t = useT(), fmt = useFmt(), gym = useGym(), errText = useErrorText();
  const plans = (gym.plans ?? []).filter(p => p.active && p.id !== member.planId);
  const f = useForm({ memberId: member.id, planId: plans[0]?.id ?? '', discount: '0', method: (fmt.methods[0] ?? 'cash') as PaymentMethod, amount: '', reference: '', notes: '' });
  const [q, setQ] = useState<UpgradeQuote | null>(null), [err, setErr] = useState(''), [done, setDone] = useState<Done | null>(null);
  useEffect(() => {
    if (!f.form.planId) return;
    let live = true;
    setQ(null);
    api('pay.upgradeQuote', { memberId: member.id, planId: f.form.planId }).then(r => { if (live) setQ(r.quote); }, e => { if (live) setErr(errText(e).text); });
    return () => { live = false; };
  }, [f.form.planId, member.id, errText]);
  const b = bill(q?.charge ?? 0, Number(f.form.discount) || 0, fmt.settings);
  const amount = f.form.amount === '' ? b.total : Number(f.form.amount) || 0;
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(upgradeSchema); if (!v) return;
    setErr(await f.submit(async () => { const r = await api('pay.upgrade', { ...v, amount }); setDone(r); onDone(r); }));
  }
  if (done) return <Modal title={t('pay.titleUpgrade')} onClose={onClose}><PaidView done={done} templates={templates} onClose={onClose} /></Modal>;
  const tf = { form: f.form, set: f.set, errors: f.errors };
  return (
    <Modal title={`${t('pay.titleUpgrade')} · ${member.name}`} onClose={onClose}>
      <form noValidate onSubmit={e => void save(e)}>
        <Field label={t('pay.plan')} error={f.errors.planId}>
          {() => <Chips label={t('pay.plan')} value={[f.form.planId]} onChange={v => { f.set('planId', v[0] ?? ''); f.set('amount', ''); }} options={plans.map(p => ({ value: p.id, label: `${p.name} · ${fmt.money(p.price)}` }))} />}
        </Field>
        {q && <Lines rows={[
          [t('pay.subtotal'), fmt.money(q.price)],
          [t('pay.credit'), `− ${fmt.money(Math.min(q.credit, q.price))}`],
          ...(q.extraDays ? [[t('pay.extraDays', { n: q.extraDays }), '']] as [string, string][] : []),
          ...(b.tax ? [[t('pay.tax', { label: fmt.settings.taxLabel, percent: fmt.settings.taxPercent }), fmt.money(b.tax)] as [string, string]] : []),
          [t('pay.charge'), <b key="c">{fmt.money(b.total)}</b>, 'strong'],
          [t('pay.validTill'), fmt.day(q.to)]
        ]} />}
        <TextField {...tf} name="discount" label={t('pay.discount')} type="number" min={0} inputMode="numeric" />
        <MethodChips value={f.form.method} onChange={m => f.set('method', m)} error={f.errors.method} />
        <div className="grid2">
          <Field label={t('pay.amount')} error={f.errors.amount}>{id => <input id={id} type="number" min={0} inputMode="numeric" value={f.form.amount === '' ? String(b.total) : f.form.amount} onChange={e => f.set('amount', e.target.value)} />}</Field>
          <TextField {...tf} name="reference" label={t('pay.reference')} maxLength={80} />
        </div>
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={f.busy || !q}>{f.busy ? t('common.saving') : `${t('pay.record')} · ${fmt.money(amount)}`}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- dues ---------- */
export function DuesDialog({ member, templates, onClose, onDone }: { member: MemberView; templates: Templates; onClose(): void; onDone(d: Done): void }) {
  const t = useT(), fmt = useFmt();
  const f = useForm({ memberId: member.id, method: (fmt.methods[0] ?? 'cash') as PaymentMethod, amount: String(member.dueAmount ?? 0), reference: '', notes: '' });
  const [err, setErr] = useState(''), [done, setDone] = useState<Done | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(duesSchema); if (!v) return;
    setErr(await f.submit(async () => { const r = await api('pay.dues', v); setDone(r); onDone(r); }));
  }
  if (done) return <Modal title={t('pay.titleDues')} onClose={onClose}><PaidView done={done} templates={templates} onClose={onClose} /></Modal>;
  const tf = { form: f.form, set: f.set, errors: f.errors };
  return (
    <Modal title={`${t('pay.titleDues')} · ${member.name}`} onClose={onClose}>
      <form noValidate onSubmit={e => void save(e)}>
        <Lines rows={[[t('mp.owes'), <b key="o" className="bad">{fmt.money(member.dueAmount ?? 0)}</b>, 'strong']]} />
        <MethodChips value={f.form.method} onChange={m => f.set('method', m)} error={f.errors.method} />
        <div className="grid2">
          <TextField {...tf} name="amount" label={t('pay.amount')} type="number" min={1} max={member.dueAmount ?? 0} inputMode="numeric" />
          <TextField {...tf} name="reference" label={t('pay.reference')} maxLength={80} />
        </div>
        <TextField {...tf} name="notes" label={t('pay.notes')} maxLength={300} />
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={f.busy}>{f.busy ? t('common.saving') : t('pay.record')}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- refund ---------- */
export function RefundDialog({ member, payments, onClose, onDone }: { member: MemberView; payments: Payment[]; onClose(): void; onDone(d: Done): void }) {
  const t = useT(), fmt = useFmt();
  const paid = payments.filter(p => p.amount > 0 && (p.status ?? 'completed') === 'completed');
  const f = useForm({ memberId: member.id, paymentId: paid[0]?.id ?? '', method: (fmt.methods[0] ?? 'cash') as PaymentMethod, amount: '', reason: '' });
  const [err, setErr] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(refundSchema); if (!v) return;
    setErr(await f.submit(async () => { onDone(await api('pay.refund', v)); }));
  }
  const tf = { form: f.form, set: f.set, errors: f.errors };
  return (
    <Modal title={`${t('pay.titleRefund')} · ${member.name}`} onClose={onClose}>
      <form noValidate onSubmit={e => void save(e)}>
        <Field label={t('pay.refundOf')} error={f.errors.paymentId}>
          {id => <select id={id} value={f.form.paymentId} onChange={e => f.set('paymentId', e.target.value)}>
            <option value="">{t('pay.refundNone')}</option>
            {paid.map(p => <option key={p.id} value={p.id}>{`${fmt.day(p.day)} · ${fmt.money(p.amount)} · ${fmt.method(p.method)}${p.plan ? ` · ${p.plan}` : ''}`}</option>)}
          </select>}
        </Field>
        <MethodChips value={f.form.method} onChange={m => f.set('method', m)} error={f.errors.method} />
        <TextField {...tf} name="amount" label={t('pay.amount')} type="number" min={1} inputMode="numeric" />
        <TextField {...tf} name="reason" label={t('pay.reason')} maxLength={300} />
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn danger" disabled={f.busy}>{f.busy ? t('common.saving') : t('mp.refund')}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- freeze & cancel ---------- */
export function FreezeDialog({ member, onClose, onDone }: { member: MemberView; onClose(): void; onDone(m: MemberView): void }) {
  const t = useT(), today = useToday(), fmt = useFmt();
  const used = (member.freezeHistory ?? []).filter(h => !member.periodFrom || h.from >= member.periodFrom).reduce((a, h) => a + h.days, 0);
  const left = Math.max(0, fmt.settings.maxFreezeDays - used);
  const f = useForm({ memberId: member.id, from: today, days: String(Math.min(7, left) || 1), reason: '' });
  const [err, setErr] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(freezeSchema); if (!v) return;
    setErr(await f.submit(async () => onDone((await api('members.freeze', v)).member)));
  }
  const tf = { form: f.form, set: f.set, errors: f.errors };
  return (
    <Modal title={`${t('mp.freeze')} · ${member.name}`} onClose={onClose}>
      <form noValidate onSubmit={e => void save(e)}>
        <p className="muted">{t('members.freezeLimit', { days: left })}</p>
        <div className="grid2">
          <TextField {...tf} name="from" label={t('common.from')} type="date" min={today} />
          <TextField {...tf} name="days" label={t('plans.unitDays')} type="number" min={1} max={left} inputMode="numeric" />
        </div>
        <TextField {...tf} name="reason" label={t('pay.reason')} maxLength={200} />
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={f.busy || left === 0}>{f.busy ? t('common.saving') : t('mp.freeze')}</button>
        </div>
      </form>
    </Modal>
  );
}

export function CancelDialog({ member, onClose, onDone }: { member: MemberView; onClose(): void; onDone(m: MemberView): void }) {
  const t = useT();
  const f = useForm({ memberId: member.id, reason: '' });
  const [err, setErr] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(cancelSchema); if (!v) return;
    setErr(await f.submit(async () => onDone((await api('members.cancel', v)).member)));
  }
  return (
    <Modal title={`${t('mp.cancel')} · ${member.name}`} onClose={onClose}>
      <form noValidate onSubmit={e => void save(e)}>
        <TextField form={f.form} set={f.set} errors={f.errors} name="reason" label={t('mp.cancelReason')} maxLength={300} autoFocus />
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn danger" disabled={f.busy}>{f.busy ? t('common.saving') : t('mp.cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}
