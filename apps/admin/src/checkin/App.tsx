/**
 * The check-in screen (/checkin): a page of its own for the tablet at the entrance.
 * Opens with the 6-digit check-in PIN (no staff account) and only scans member QR cards (full screen):
 * no money, members' fees, sales, reports or settings — the server refuses those anyway.
 */
import { type GymSettings, LANGUAGE_NAMES, LANGUAGES, type Language } from '@gym/shared';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api, SIGNED_OUT } from '../api';
import { SettingsCtx, useFmt } from '../gym';
import { usePrefs, useT } from '../i18n';
import { Confirm, Skeleton } from '../ui';
import { Icon } from '../icons';
import { beep, GateCard, type Shown, useGateError, useScanner } from './scan';

type Status = 'loading' | 'offline' | 'noPin' | 'signedOut' | 'ready';

export function CheckinApp() {
  const t = useT();
  const [status, setStatus] = useState<Status>('loading');
  const [gym, setGym] = useState('');
  const [settings, setSettings] = useState<GymSettings | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await api('gate.status');
      setGym(r.gym);
      if (r.gym) document.title = `${r.gym} · ${t('nav.checkin')}`;
      if (r.signedIn && r.settings) { setSettings(r.settings); setStatus('ready'); }
      else setStatus(r.hasPin ? 'signedOut' : 'noPin');
    } catch { setStatus('offline'); }
  }, [t]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const out = () => { setStatus('signedOut'); setNotice('gate.signedOut'); };
    window.addEventListener(SIGNED_OUT, out);
    return () => window.removeEventListener(SIGNED_OUT, out);
  }, []);

  if (status === 'loading') return <main className="authpage"><Skeleton rows={3} /></main>;
  if (status === 'offline') return <Message gym={gym} text={t('common.offline')} retry={() => void load()} />;
  if (status === 'noPin') return <Message gym={gym} text={t('gate.noPinYet')} retry={() => void load()} />;
  if (status === 'signedOut' || !settings) return <PinPage gym={gym} notice={notice} onDone={() => { setNotice(''); void load(); }} />;
  return (
    <SettingsCtx.Provider value={settings}>
      <Screen onSignedOut={() => setStatus('signedOut')} />
    </SettingsCtx.Provider>
  );
}

function Langs() {
  const { lang, setLang } = usePrefs();
  return (
    <div className="langpick" role="group" aria-label="Language">
      {LANGUAGES.map(l => <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l as Language)}>{LANGUAGE_NAMES[l]}</button>)}
    </div>
  );
}

/** Camera off after this long without a card (saves battery and heat on the tablet). */
const IDLE_MS = 10_000;

function Message({ gym, text, retry }: { gym: string; text: string; retry(): void }) {
  const t = useT();
  return (
    <main className="authpage">
      <div className="authcard"><div className="brand">{gym || 'Growza Gym'}</div><p>{text}</p><button type="button" className="btn ghost" onClick={retry}>{t('common.retry')}</button></div>
      <Langs />
    </main>
  );
}

function PinPage({ gym, notice, onDone }: { gym: string; notice: string; onDone(): void }) {
  const t = useT(), gateErr = useGateError();
  const [pin, setPin] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  async function go(e: FormEvent) {
    e.preventDefault();
    if (pin.length !== 6) { setErr(t('gate.pinHelp')); return; }
    setBusy(true); setErr('');
    try { await api('gate.login', { pin }); onDone(); } catch (x) { setErr(gateErr(x)); setPin(''); } finally { setBusy(false); }
  }
  return (
    <main className="authpage">
      <form className="authcard pincard" noValidate onSubmit={e => void go(e)}>
        <div className="brand">{gym || 'Growza Gym'}</div>
        <h1>📷 {t('nav.checkin')}</h1>
        {notice && !err && <p className="banner warn" role="status">{t(notice)}</p>}
        <label htmlFor="pin">{t('gate.enterPin')}</label>
        <input id="pin" className="pinin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} autoFocus value={pin}
          aria-invalid={!!err} aria-describedby="pinhelp" onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} />
        <small id="pinhelp" className="muted">{t('gate.pinHelp')}</small>
        {err && <p className="err" role="alert">{err}</p>}
        <button className="btn primary" disabled={busy}>{busy ? t('common.loading') : t('gate.signIn')}</button>
      </form>
      <Langs />
    </main>
  );
}

/** The tablet only scans: members show their QR card, the screen says who may come in. Attendance lives in the admin and on the counter screen. */
function Screen({ onSignedOut }: { onSignedOut(): void }) {
  async function signOut() { try { await api('gate.logout'); } finally { onSignedOut(); } }
  return <Kiosk onSignOut={() => void signOut()} />;
}

/* ---------- kiosk: full screen, members scan their own card ---------- */
function Kiosk({ onSignOut }: { onSignOut(): void }) {
  const t = useT(), gateErr = useGateError(), fmt = useFmt();
  const video = useRef<HTMLVideoElement>(null);
  const [shown, setShown] = useState<Shown | null>(null), [asking, setAsking] = useState(false);
  const hide = useRef(0), lock = useRef<WakeLockSentinel | null>(null), busy = useRef(false);
  const idle = useRef(0), [started, setStarted] = useState(false);
  const stopRef = useRef<() => void>(() => undefined);
  /** The camera switches off after IDLE_MS with no card; a big "Scan your entry" button brings it back. */
  const wake = useCallback(() => {
    window.clearTimeout(idle.current);
    idle.current = window.setTimeout(() => stopRef.current(), IDLE_MS);
  }, []);

  const onCode = useCallback((text: string) => {
    if (busy.current) return;
    busy.current = true; wake();
    api('checkin.scan', { text, kiosk: true })
      .then(r => ({ kind: 'ok', r: r.result }) as Shown, e => ({ kind: 'error', text: gateErr(e) }) as Shown)
      .then(s => {
        setShown(s); beep(s.kind === 'ok' ? s.r.color : 'red');
        window.clearTimeout(hide.current);
        hide.current = window.setTimeout(() => setShown(null), s.kind === 'ok' && s.r.color === 'green' ? 3500 : 6000);
      })
      .finally(() => { busy.current = false; wake(); });
  }, [gateErr, wake]);
  const cam = useScanner(video, onCode);
  useEffect(() => { stopRef.current = cam.stop; }, [cam.stop]);
  useEffect(() => () => window.clearTimeout(idle.current), []);

  async function begin() {
    setStarted(true);
    await cam.start();
    wake();
    if (document.fullscreenElement) return;
    try { await document.documentElement.requestFullscreen?.(); } catch { /* not allowed: fine */ }
    try { lock.current = await navigator.wakeLock?.request('screen') ?? null; } catch { /* no wake lock: fine */ }
  }
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible' && lock.current?.released) void navigator.wakeLock?.request('screen').then(l => { lock.current = l; }, () => undefined); };
    document.addEventListener('visibilitychange', again);
    return () => { document.removeEventListener('visibilitychange', again); window.clearTimeout(hide.current); void lock.current?.release().catch(() => undefined); };
  }, []);
  function exit() {
    cam.stop();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onSignOut();
  }

  return (
    <main className="kiosk">
      <header><b>{fmt.settings.name}</b><button type="button" className="btn ghost sm" onClick={() => setAsking(true)}>{t('gate.signOut')}</button></header>
      <div className={`camera big${cam.state === 'on' ? ' live' : ''}`}>
        <video ref={video} muted playsInline aria-label={t('gate.ready')} />
        {cam.state === 'off' && (started
          ? <button type="button" className="kscan" onClick={() => void begin()}><Icon name="scan" size={56} /><b>{t('gate.tapScan')}</b><small>{t('gate.tapHint')}</small></button>
          : <button type="button" className="btn primary kstart" onClick={() => void begin()}>{t('gate.tapToStart')}</button>)}
        {cam.state === 'failed' && <p className="banner bad">{t('gate.noCamera')}</p>}
      </div>
      <p className="khint">{cam.state === 'on' ? t('gate.ready') : ''}</p>
      {shown && <div className="koverlay" onClick={() => setShown(null)}><GateCard shown={shown} big /></div>}
      {asking && <Confirm text={t('gate.signOutAsk')} onYes={exit} onNo={() => setAsking(false)} />}
    </main>
  );
}
