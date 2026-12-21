/** Phase 3C, member side (Profile tab): ask for a freeze or for new details, and see what the gym answered. */
import { type PortalHome, type PortalRequest, portalFreezeSchema, portalProfileSchema, REQUEST_FIELDS } from '@gym/shared';
import { type FormEvent, useState } from 'react';
import { useForm } from '../form';
import { useFmt, useToday } from '../gym';
import { useT } from '../i18n';
import { Confirm, Modal, TextField, useErrorText, useToast } from '../ui';
import { portal } from './api';

const TONE: Record<PortalRequest['status'], string> = { pending: 'warn', approved: 'ok', rejected: 'bad', withdrawn: 'mute' };

export function MyRequests({ home, reload }: { home: PortalHome; reload(): Promise<void> }) {
  const t = useT(), fmt = useFmt(), toast = useToast(), errText = useErrorText(), today = useToday();
  const [open, setOpen] = useState<'freeze' | 'profile' | null>(null), [asking, setAsking] = useState('');
  const m = home.member, list = home.requests;
  const waiting = (k: PortalRequest['kind']) => list.some(r => r.kind === k && r.status === 'pending');
  const canFreeze = m.key !== 'expired' && m.key !== 'left' && !(m.freeze && m.freeze.to > today) && m.freezeLeft > 0 && !waiting('freeze');
  const sent = () => { setOpen(null); toast(t('req.sent')); void reload(); };
  async function takeBack() {
    try { await portal('portal.cancelRequest', { id: asking }); toast(t('portal.takenBack')); } catch (e) { toast(errText(e).text, 'bad'); } finally { setAsking(''); await reload(); }
  }
  return (
    <>
      {!waiting('profile') && <button type="button" className="btn ghost" onClick={() => setOpen('profile')}>{t('req.askProfile')}</button>}
      {canFreeze && <button type="button" className="btn ghost" onClick={() => setOpen('freeze')}>{t('req.askFreeze')}</button>}
      {list.length > 0 && (
        <section className="card stack">
          <h2>{t('req.mine')}</h2>
          <ul className="list">{list.map(r => (
            <li key={r.id}>
              <div className="grow">
                <b>{t(`req.${r.kind}`)}</b> <span className={`pill tone-${TONE[r.status]}`}>{t(`req.st.${r.status}`)}</span>
                <small className="block muted">{r.kind === 'freeze' ? t('req.freezeLine', { days: r.days, from: fmt.day(r.from) }) : REQUEST_FIELDS.filter(k => r.changes[k] !== undefined).map(k => `${t(`mf.${k}`)}: ${r.changes[k] || t('req.empty')}`).join(' · ')}</small>
                {r.reason && <small className="block err">{r.reason}</small>}
              </div>
              {r.status === 'pending' && <button type="button" className="btn ghost sm" onClick={() => setAsking(r.id)}>{t('portal.takeBack')}</button>}
            </li>
          ))}</ul>
        </section>
      )}
      {open === 'freeze' && <FreezeForm left={m.freezeLeft} today={today} onClose={() => setOpen(null)} onDone={sent} />}
      {open === 'profile' && <ProfileForm home={home} onClose={() => setOpen(null)} onDone={sent} />}
      {asking && <Confirm text={t('req.takeBackAsk')} onYes={takeBack} onNo={() => setAsking('')} />}
    </>
  );
}

function FreezeForm({ left, today, onClose, onDone }: { left: number; today: string; onClose(): void; onDone(): void }) {
  const t = useT(), f = useForm({ from: today, days: String(Math.min(7, left)), note: '' });
  const [err, setErr] = useState('');
  async function send(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(portalFreezeSchema); if (!v) return;
    setErr(await f.submit(async () => { await portal('portal.askFreeze', v); onDone(); }));
  }
  return (
    <Modal title={t('req.askFreeze')} onClose={onClose}>
      <form className="stack" noValidate onSubmit={e => void send(e)}>
        <p className="muted sm">{t('req.freezeHelp', { n: left })}</p>
        <TextField form={f.form} set={f.set} errors={f.errors} name="from" label={t('req.from')} type="date" min={today} />
        <TextField form={f.form} set={f.set} errors={f.errors} name="days" label={t('req.days')} type="number" inputMode="numeric" min={1} max={left} />
        <TextField form={f.form} set={f.set} errors={f.errors} name="note" label={t('req.why')} maxLength={200} />
        {err && <p className="banner bad" role="alert">{err}</p>}
        <button className="btn primary block" disabled={f.busy}>{f.busy ? t('common.saving') : t('req.send')}</button>
      </form>
    </Modal>
  );
}

function ProfileForm({ home, onClose, onDone }: { home: PortalHome; onClose(): void; onDone(): void }) {
  const t = useT(), m = home.member;
  const f = useForm({ name: m.name, phone: m.phone, address: m.address, emergencyName: m.emergencyName, emergencyPhone: m.emergencyPhone });
  const [err, setErr] = useState('');
  async function send(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(portalProfileSchema); if (!v) return;
    setErr(await f.submit(async () => { await portal('portal.askProfile', v); onDone(); }));
  }
  return (
    <Modal title={t('req.askProfile')} onClose={onClose}>
      <form className="stack" noValidate onSubmit={e => void send(e)}>
        <p className="muted sm">{t('req.profileHelp')}</p>
        <TextField form={f.form} set={f.set} errors={f.errors} name="name" label={t('mf.name')} maxLength={60} autoComplete="name" />
        <TextField form={f.form} set={f.set} errors={f.errors} name="phone" label={t('mf.phone')} type="tel" maxLength={30} autoComplete="tel" />
        <TextField form={f.form} set={f.set} errors={f.errors} name="address" label={t('mf.address')} maxLength={200} />
        <TextField form={f.form} set={f.set} errors={f.errors} name="emergencyName" label={t('mf.emergencyName')} maxLength={60} />
        <TextField form={f.form} set={f.set} errors={f.errors} name="emergencyPhone" label={t('mf.emergencyPhone')} type="tel" maxLength={30} />
        {err && <p className="banner bad" role="alert">{err}</p>}
        <button className="btn primary block" disabled={f.busy}>{f.busy ? t('common.saving') : t('req.send')}</button>
      </form>
    </Modal>
  );
}
