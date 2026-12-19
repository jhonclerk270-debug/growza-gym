/** Plans (price, length, admission fee, type, website) and promo codes. */
import { type Plan, PLAN_TYPES, planSchema, type Promo, promoSchema } from '@gym/shared';
import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useForm } from '../form';
import { useFmt, useGym } from '../gym';
import { useT } from '../i18n';
import { Chips, Empty, Field, LoadError, Modal, Skeleton, TextField, useLoad, useToast } from '../ui';

export function PlansPage() {
  const t = useT(), auth = useAuth(), gym = useGym(), fmt = useFmt(), toast = useToast();
  const manage = auth.can('plans.manage');
  const [editing, setEditing] = useState<Plan | 'new' | null>(null);
  const plans = gym.plans;
  if (!plans) return <Skeleton />;
  return (
    <div className="stack">
      {manage && <div className="row end"><button type="button" className="btn primary" onClick={() => setEditing('new')}>+ {t('plans.add')}</button></div>}
      <ul className="list">
        {plans.map(p => (
          <li key={p.id} className={p.active ? '' : 'off'}>
            <div className="grow">
              <b>{p.name}</b> {!p.active && <span className="pill">{t('plans.off')}</span>} {p.type !== 'regular' && <span className="pill">{t(`ptype.${p.type}`)}</span>}
              <small className="muted">
                {t('plans.duration', { n: p.days || p.months, unit: t(p.days ? 'plans.unitDays' : 'plans.unitMonths') })} · {fmt.money(p.price)}
                {p.admissionFee ? ` · ${t('plans.admission')} ${fmt.money(p.admissionFee)}` : ''}{p.visibleOnWebsite ? ' · 🌐' : ''}{p.hours ? ` · ${p.hours}` : ''}
              </small>
            </div>
            {manage && <button type="button" className="btn ghost sm" onClick={() => setEditing(p)}>{t('common.edit')}</button>}
          </li>
        ))}
      </ul>
      {manage && <Promos />}
      {editing && <PlanForm plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast(t('common.saved')); void gym.reloadPlans(); }} />}
    </div>
  );
}

function PlanForm({ plan, onClose, onSaved }: { plan: Plan | null; onClose(): void; onSaved(): void }) {
  const t = useT();
  const f = useForm({
    name: plan?.name ?? '', unit: (plan?.days ? 'days' : 'months') as 'days' | 'months', length: String(plan ? plan.days || plan.months : 1),
    price: String(plan?.price ?? 0), admissionFee: String(plan?.admissionFee ?? 0), type: plan?.type ?? 'regular', hours: plan?.hours ?? '',
    description: plan?.description ?? '', visibleOnWebsite: plan?.visibleOnWebsite ?? true, active: plan?.active ?? true
  });
  const [err, setErr] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(planSchema); if (!v) return;
    setErr(await f.submit(async () => { await api('plans.save', { ...v, ...(plan ? { id: plan.id } : {}) }); onSaved(); }));
  }
  const tf = { form: f.form, set: f.set, errors: f.errors };
  return (
    <Modal title={plan ? t('plans.edit') : t('plans.add')} onClose={onClose}>
      <form noValidate onSubmit={e => void save(e)}>
        <TextField {...tf} name="name" label={t('plans.name')} maxLength={40} autoFocus />
        <div className="grid2">
          <TextField {...tf} name="length" label={t('plans.length')} type="number" min={1} inputMode="numeric" />
          <Field label={'\u00a0'}>{() => <Chips label={t('plans.length')} value={[f.form.unit]} onChange={v => v[0] && f.set('unit', v[0])} options={[{ value: 'months' as const, label: t('plans.unitMonths') }, { value: 'days' as const, label: t('plans.unitDays') }]} />}</Field>
          <TextField {...tf} name="price" label={t('plans.price')} type="number" min={0} inputMode="numeric" />
          <TextField {...tf} name="admissionFee" label={t('plans.admission')} type="number" min={0} inputMode="numeric" />
          <Field label={t('plans.type')}>{id => <select id={id} value={f.form.type} onChange={e => f.set('type', e.target.value)}>{PLAN_TYPES.map(x => <option key={x} value={x}>{t(`ptype.${x}`)}</option>)}</select>}</Field>
          <TextField {...tf} name="hours" label={t('plans.hours')} maxLength={100} placeholder="6 AM – 4 PM" />
        </div>
        <TextField {...tf} name="description" label={t('plans.description')} maxLength={300} />
        <label className="check"><input type="checkbox" checked={f.form.visibleOnWebsite} onChange={e => f.set('visibleOnWebsite', e.target.checked)} />{t('plans.website')}</label>
        <label className="check"><input type="checkbox" checked={f.form.active} onChange={e => f.set('active', e.target.checked)} />{t('plans.active')}</label>
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={f.busy}>{f.busy ? t('common.saving') : t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}

function Promos() {
  const t = useT(), fmt = useFmt(), gym = useGym(), toast = useToast();
  const { data, error, reload } = useLoad(() => api('promos.list').then(r => r.promos));
  const [editing, setEditing] = useState<Promo | 'new' | null>(null);
  return (
    <section className="stack">
      <div className="row"><h2 className="grow">{t('promos.title')}</h2><button type="button" className="btn ghost sm" onClick={() => setEditing('new')}>+ {t('promos.add')}</button></div>
      {error ? <LoadError error={error} retry={reload} /> : !data ? <Skeleton rows={2} /> : data.length === 0 ? <Empty text={t('common.none')} /> : (
        <ul className="list">{data.map(p => (
          <li key={p.code} className={p.active ? '' : 'off'}>
            <div className="grow">
              <b className="mono">{p.code}</b> · {p.kind === 'percent' ? `${p.value}%` : fmt.money(p.value)} {!p.active && <span className="pill">{t('common.inactive')}</span>}
              <small className="muted">{[t('promos.uses', { n: p.uses }) + (p.maxUses ? ` / ${p.maxUses}` : ''), p.validTo ? `→ ${fmt.day(p.validTo)}` : '', p.planIds.map(id => gym.planName(id)).join(', ')].filter(Boolean).join(' · ')}</small>
            </div>
            <button type="button" className="btn ghost sm" onClick={() => setEditing(p)}>{t('common.edit')}</button>
          </li>
        ))}</ul>
      )}
      {editing && <PromoForm promo={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast(t('common.saved')); reload(); }} />}
    </section>
  );
}

function PromoForm({ promo, onClose, onSaved }: { promo: Promo | null; onClose(): void; onSaved(): void }) {
  const t = useT(), gym = useGym();
  const f = useForm({ code: promo?.code ?? '', kind: promo?.kind ?? 'percent' as 'percent' | 'flat', value: String(promo?.value ?? 10), validTo: promo?.validTo ?? '', maxUses: String(promo?.maxUses ?? 0), planIds: promo?.planIds ?? [] as string[], active: promo?.active ?? true });
  const [err, setErr] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(promoSchema); if (!v) return;
    setErr(await f.submit(async () => { await api('promos.save', v); onSaved(); }));
  }
  const tf = { form: f.form, set: f.set, errors: f.errors };
  return (
    <Modal title={promo ? t('promos.edit') : t('promos.add')} onClose={onClose}>
      <form noValidate onSubmit={e => void save(e)}>
        <TextField {...tf} name="code" label={t('promos.code')} maxLength={20} readOnly={!!promo} autoFocus={!promo} onChange={e => f.set('code', e.target.value.toUpperCase())} />
        <Field label={t('promos.kind')}>{() => <Chips label={t('promos.kind')} value={[f.form.kind]} onChange={v => v[0] && f.set('kind', v[0])} options={[{ value: 'percent' as const, label: t('promos.percent') }, { value: 'flat' as const, label: t('promos.flat') }]} />}</Field>
        <div className="grid2">
          <TextField {...tf} name="value" label={t('promos.value')} type="number" min={1} inputMode="numeric" />
          <TextField {...tf} name="validTo" label={t('promos.validTo')} type="date" />
          <TextField {...tf} name="maxUses" label={t('promos.maxUses')} type="number" min={0} inputMode="numeric" />
        </div>
        <Field label={t('promos.plans')}>{() => <Chips multi label={t('promos.plans')} value={f.form.planIds} onChange={v => f.set('planIds', v)} options={(gym.plans ?? []).map(p => ({ value: p.id, label: p.name }))} />}</Field>
        <label className="check"><input type="checkbox" checked={f.form.active} onChange={e => f.set('active', e.target.checked)} />{t('common.active')}</label>
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={f.busy}>{f.busy ? t('common.saving') : t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}
