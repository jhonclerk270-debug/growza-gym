/** Add / edit a member (modal). New members can go straight on to "take fee". */
import { GENDERS, memberSchema, type MemberView, SOURCES } from '@gym/shared';
import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { useSession } from '../auth';
import { useForm } from '../form';
import { useGym, useToday } from '../gym';
import { useT } from '../i18n';
import { Field, Modal, TextField } from '../ui';

const splitTags = (s: string) => [...new Set(s.split(',').map(x => x.trim()).filter(Boolean))].slice(0, 10);

/** `initial` fills a new member from somewhere else (e.g. a website trial request). */
export function MemberForm({ member, initial, onClose, onSaved }: { member?: MemberView; initial?: { name: string; phone: string; email: string; source: string; note: string }; onClose(): void; onSaved(m: MemberView, pay: boolean): void }) {
  const t = useT(), { branches } = useSession(), gym = useGym(), today = useToday();
  const plans = (gym.plans ?? []).filter(p => p.active || p.id === member?.planId);
  const firstPlan = plans[0];
  const f = useForm({
    name: member?.name ?? initial?.name ?? '', phone: member?.phone ?? initial?.phone ?? '', email: member?.email ?? initial?.email ?? '', gender: member?.gender ?? '', dob: member?.dob ?? '',
    address: member?.address ?? '', emergencyName: member?.emergencyName ?? '', emergencyPhone: member?.emergencyPhone ?? '', health: member?.health ?? '',
    goal: member?.goal ?? '', source: member?.source ?? initial?.source ?? '', planId: member?.planId ?? firstPlan?.id ?? '', fee: String(member?.fee ?? firstPlan?.price ?? 0),
    joined: member?.joined || today, dueDate: member?.dueDate ?? '', trainerId: member?.trainerId ?? '', branchId: member?.branchId ?? branches.find(b => b.active)?.id ?? 'main',
    tags: member?.tags ?? [], note: member?.note ?? initial?.note ?? '', waiverSigned: member?.waiverSigned ?? false, consentWhatsapp: member?.consentWhatsapp ?? true
  });
  const [tagsText, setTagsText] = useState((member?.tags ?? []).join(', '));
  const [err, setErr] = useState('');
  const tf = { form: f.form, set: f.set, errors: f.errors };

  async function save(e: FormEvent, pay = false) {
    e.preventDefault(); setErr('');
    const v = f.check(memberSchema);
    if (!v) return;
    setErr(await f.submit(async () => {
      const r = await api('members.save', { ...v, ...(member ? { id: member.id } : {}) });
      onSaved(r.member, pay);
    }));
  }
  const pickPlan = (id: string) => {
    f.set('planId', id);
    const p = plans.find(x => x.id === id);
    if (p && !member) f.set('fee', String(p.price));
  };
  const trainers = gym.trainers.filter(x => x.branchIds.includes(f.form.branchId) || x.uid === f.form.trainerId);

  return (
    <Modal title={member ? t('mf.titleEdit') : t('mf.titleNew')} onClose={onClose}>
      <form noValidate onSubmit={e => void save(e)}>
        <h3>{t('mf.sectionBasic')}</h3>
        <TextField {...tf} name="name" label={t('mf.name')} maxLength={60} autoFocus autoComplete="off" />
        <div className="grid2">
          <TextField {...tf} name="phone" label={t('mf.phone')} type="tel" maxLength={30} inputMode="tel" />
          <TextField {...tf} name="email" label={t('mf.email')} type="email" maxLength={120} />
        </div>

        <h3>{t('mf.sectionMembership')}</h3>
        <div className="grid2">
          <Field label={t('mf.plan')} error={f.errors.planId}>
            {(id, d) => <select id={id} aria-describedby={d} value={f.form.planId} onChange={e => pickPlan(e.target.value)}>{plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
          </Field>
          <TextField {...tf} name="fee" label={t('mf.fee')} type="number" min={0} inputMode="numeric" />
          <TextField {...tf} name="joined" label={t('mf.joined')} type="date" />
          <TextField {...tf} name="dueDate" label={t('mf.dueDate')} type="date" help={member ? undefined : t('mf.dueDateHelp')} />
          {branches.length > 1 && (
            <Field label={t('mf.branch')} error={f.errors.branchId}>
              {id => <select id={id} value={f.form.branchId} onChange={e => f.set('branchId', e.target.value)}>{branches.filter(b => b.active || b.id === f.form.branchId).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
            </Field>
          )}
          <Field label={t('mf.trainer')} error={f.errors.trainerId}>
            {id => <select id={id} value={f.form.trainerId} onChange={e => f.set('trainerId', e.target.value)}><option value="">{t('mf.noTrainer')}</option>{trainers.map(x => <option key={x.uid} value={x.uid}>{x.name}</option>)}</select>}
          </Field>
        </div>

        <details open={!!member && !!(member.dob || member.address || member.health || member.emergencyName)}>
          <summary><h3 className="inline">{t('mf.sectionMore')}</h3></summary>
          <div className="grid2">
            <Field label={t('mf.gender')}>{id => <select id={id} value={f.form.gender} onChange={e => f.set('gender', e.target.value)}>{GENDERS.map(g => <option key={g} value={g}>{t(g ? `gender.${g}` : 'gender.none')}</option>)}</select>}</Field>
            <TextField {...tf} name="dob" label={t('mf.dob')} type="date" />
            <TextField {...tf} name="emergencyName" label={t('mf.emergencyName')} maxLength={60} />
            <TextField {...tf} name="emergencyPhone" label={t('mf.emergencyPhone')} type="tel" maxLength={30} />
            <TextField {...tf} name="goal" label={t('mf.goal')} maxLength={100} />
            <Field label={t('mf.source')}>{id => <select id={id} value={f.form.source} onChange={e => f.set('source', e.target.value)}><option value="">{t('source.none')}</option>{SOURCES.map(s => <option key={s} value={s}>{t(`source.${s}`)}</option>)}</select>}</Field>
          </div>
          <TextField {...tf} name="address" label={t('mf.address')} maxLength={200} />
          <Field label={t('mf.health')} error={f.errors.health}>{id => <textarea id={id} rows={2} maxLength={500} value={f.form.health} onChange={e => f.set('health', e.target.value)} />}</Field>
          <Field label={t('mf.tags')}>{id => <input id={id} value={tagsText} maxLength={250} onChange={e => { setTagsText(e.target.value); f.set('tags', splitTags(e.target.value)); }} />}</Field>
          <TextField {...tf} name="note" label={t('mf.note')} maxLength={200} />
          <label className="check"><input type="checkbox" checked={f.form.waiverSigned} onChange={e => f.set('waiverSigned', e.target.checked)} />{t('mf.waiver')}</label>
          <label className="check"><input type="checkbox" checked={f.form.consentWhatsapp} onChange={e => f.set('consentWhatsapp', e.target.checked)} />{t('mf.consent')}</label>
        </details>

        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className={`btn ${member ? 'primary' : 'ghost'}`} disabled={f.busy}>{f.busy ? t('common.saving') : t('common.save')}</button>
          {!member && <button type="button" className="btn primary" disabled={f.busy} onClick={e => void save(e, true)}>{t('mf.saveAndPay')}</button>}
        </div>
      </form>
    </Modal>
  );
}
