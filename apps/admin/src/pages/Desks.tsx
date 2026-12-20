/**
 * The counter screen (/reception) for receptionists / cashiers.
 * - DesksPage: the owner's page in the admin: the screen link and every counter person's own PIN.
 * - DeskLogin: what the screen shows before someone types their PIN.
 */
import { deskAddSchema, DESK_ROLE, DESK_SCREENS, type DeskPin, type DeskScreen, deskOf, formatDateTime, LANGUAGE_NAMES, LANGUAGES, type StaffView } from '@gym/shared';
import { type FormEvent, useState } from 'react';
import { api, ApiError } from '../api';
import { useAuth, useSession } from '../auth';
import { useForm } from '../form';
import { QrCode } from '../gym';
import { usePrefs, useT } from '../i18n';
import { Chips, Confirm, Empty, LoadError, Modal, Skeleton, TextField, useErrorText, useLoad, useToast } from '../ui';

const ICON: Record<DeskScreen, string> = { reception: '🛎️' };

export function DesksPage() {
  const t = useT(), toast = useToast(), errText = useErrorText(), { settings, branches } = useSession();
  const { data, error, reload, setData } = useLoad(async () => {
    const [s, p] = await Promise.all([api('staff.list'), api('desk.pins')]);
    return { staff: s.staff.filter(u => deskOf(u.role)), pins: p.pins };
  });
  const [adding, setAdding] = useState(false);
  const [ask, setAsk] = useState<{ kind: 'new' | 'off'; user: StaffView } | null>(null);
  const [busy, setBusy] = useState(false);
  const branchName = (id: string) => branches.find(b => b.id === id)?.name ?? id;

  async function copy(link: string) {
    try { await navigator.clipboard.writeText(link); toast(t('desk.copied')); } catch { /* the link is on screen anyway */ }
  }
  const setPin = (pin: DeskPin) => setData(d => d && { ...d, pins: [...d.pins.filter(p => p.uid !== pin.uid), pin] });
  async function newPin(u: StaffView) {
    setAsk(null); setBusy(true);
    try { setPin((await api('desk.newPin', { uid: u.uid })).pin); toast(t('desk.made', { name: u.name })); }
    catch (e) { toast(errText(e).text, 'bad'); } finally { setBusy(false); }
  }
  async function pinOff(u: StaffView) {
    setAsk(null); setBusy(true);
    try { await api('desk.pinOff', { uid: u.uid }); setData(d => d && { ...d, pins: d.pins.filter(p => p.uid !== u.uid) }); toast(t('common.saved')); }
    catch (e) { toast(errText(e).text, 'bad'); } finally { setBusy(false); }
  }

  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={5} />;
  return (
    <div className="stack">
      <p className="muted">{t('desk.help')}</p>
      <div className="desk-screens">
        {DESK_SCREENS.map(s => {
          const link = `${location.origin}/${s}`;
          const people = data.staff.filter(u => u.role === DESK_ROLE[s] && u.active && data.pins.some(p => p.uid === u.uid)).length;
          return (
            <section key={s} className="card desk-screen">
              <div className="row">
                <span className="desk-ico" aria-hidden="true">{ICON[s]}</span>
                <div className="grow"><h2>{t(`desk.${s}`)}</h2><small className="muted">{t(`desk.${s}Help`)}</small></div>
                <span className="pill">{people} 🔑</span>
              </div>
              <div className="row desk-link">
                <QrCode text={link} size={96} label={link} />
                <div className="stack grow">
                  <p className="mono">{link}</p>
                  <div className="row">
                    <a className="btn primary sm" href={`/${s}`} target="_blank" rel="noopener">{t('desk.open')}</a>
                    <button type="button" className="btn ghost sm" onClick={() => void copy(link)}>{t('desk.copy')}</button>
                  </div>
                </div>
              </div>
            </section>
          );
        })}
      </div>

      <div className="row">
        <h2 className="grow">{t('desk.people')}</h2>
        <button type="button" className="btn primary" onClick={() => setAdding(true)}>+ {t('desk.add')}</button>
      </div>
      {data.staff.length === 0 ? <Empty text={t('desk.none')} /> : (
        <ul className="list">
          {data.staff.map(u => {
            const pin = data.pins.find(p => p.uid === u.uid), screen = deskOf(u.role)!;
            return (
              <li key={u.uid} className={u.active ? '' : 'off'}>
                <div className="grow">
                  <b>{u.name}</b> <span className="pill role">{ICON[screen]} {t(`desk.${screen}`)}</span> {!u.active && <span className="pill">{t('common.inactive')}</span>}
                  <small className="muted">{[u.email, u.branchIds.map(branchName).join(', ')].filter(Boolean).join(' · ')}</small>
                </div>
                <div className="desk-pin">
                  {pin ? <>
                    <span className="mono bigpin sm" aria-label={pin.pin.split('').join(' ')}>{pin.pin}</span>
                    <small className="muted">{formatDateTime(pin.at, settings)}</small>
                  </> : <span className="muted">{t('desk.noPin')}</span>}
                </div>
                <div className="row">
                  <button type="button" className="btn ghost sm" disabled={busy} onClick={() => (pin ? setAsk({ kind: 'new', user: u }) : void newPin(u))}>{pin ? t('desk.newPin') : t('desk.givePin')}</button>
                  {pin && <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setAsk({ kind: 'off', user: u })}>{t('desk.pinOff')}</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {adding && <AddPerson onClose={() => setAdding(false)} onSaved={(u, pin) => {
        setAdding(false); setData(d => d && { staff: [...d.staff, u], pins: [...d.pins, pin] }); toast(t('desk.made', { name: u.name }));
      }} />}
      {ask && <Confirm danger={ask.kind === 'off'} text={t(ask.kind === 'new' ? 'desk.newPinAsk' : 'desk.pinOffAsk', { name: ask.user.name })}
        onNo={() => setAsk(null)} onYes={() => void (ask.kind === 'new' ? newPin(ask.user) : pinOff(ask.user))} />}
    </div>
  );
}

function AddPerson({ onClose, onSaved }: { onClose(): void; onSaved(u: StaffView, pin: DeskPin): void }) {
  const t = useT(), { branches } = useSession();
  const open = branches.filter(b => b.active);
  const f = useForm({ name: '', phone: '', branchIds: open.length === 1 ? [open[0]!.id] : [] as string[] });
  const [err, setErr] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(deskAddSchema); if (!v) return;
    setErr(await f.submit(async () => { const r = await api('desk.add', v); onSaved(r.user, r.pin); }));
  }
  const tf = { form: f.form, set: f.set, errors: f.errors };
  return (
    <Modal title={t('desk.add')} onClose={onClose}>
      <form noValidate onSubmit={save}>
        <p className="muted">{t('desk.addHelp')}</p>
        <TextField {...tf} name="name" label={t('staff.name')} maxLength={60} autoFocus />
        <TextField {...tf} name="phone" label={t('staff.phone')} type="tel" maxLength={30} />
        <p className="muted sm">{ICON.reception} {t('desk.receptionHelp')}</p>
        <Chips multi label={t('staff.branches')} value={f.form.branchIds} onChange={v => f.set('branchIds', v)} options={open.map(b => ({ value: b.id, label: b.name }))} />
        {f.errors.branchIds && <small className="err" role="alert">{f.errors.branchIds}</small>}
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={f.busy}>{f.busy ? t('common.saving') : t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}

/** A staff screen before sign-in: the person types their own 6-digit PIN. */
export function DeskLogin() {
  const t = useT(), auth = useAuth(), { lang, setLang } = usePrefs();
  const screen: DeskScreen = auth.desk ?? "reception";
  const [pin, setPin] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  async function go(e: FormEvent) {
    e.preventDefault();
    if (pin.length !== 6) { setErr(t('desk.enterPin')); return; }
    setBusy(true); setErr('');
    try { auth.setSession((await api('desk.login', { screen, pin })).session); }
    catch (x) {
      setPin('');
      if (x instanceof ApiError && x.code === 'desk.wrongScreen') setErr(t('desk.wrongScreen', { screen: t(`desk.${String(x.vars?.screen ?? screen)}`) }));
      else setErr(x instanceof ApiError ? t(x.code, x.vars) : t('common.error'));
    } finally { setBusy(false); }
  }
  return (
    <main className="authpage">
      <form className="authcard pincard" noValidate onSubmit={e => void go(e)}>
        <div className="brand">{document.title || 'Gym'}</div>
        <h1>{ICON[screen]} {t(`desk.${screen}`)}</h1>
        {auth.notice && !err && <p className="banner warn" role="status">{t(auth.notice)}</p>}
        <label htmlFor="pin">{t('desk.enterPin')}</label>
        <input id="pin" className="pinin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} autoFocus value={pin}
          aria-invalid={!!err} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} />
        {err && <p className="err" role="alert">{err}</p>}
        <button className="btn primary" disabled={busy}>{busy ? t('common.loading') : t('desk.signIn')}</button>
        <small className="muted">{t('desk.ownerNote')}</small>
      </form>
      <div className="langpick" role="group" aria-label="Language">
        {LANGUAGES.map(l => <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}>{LANGUAGE_NAMES[l]}</button>)}
      </div>
    </main>
  );
}
