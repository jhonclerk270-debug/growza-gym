/**
 * The check-in screen (/checkin): a page of its own for the tablet at the entrance.
 * Opens with the 6-digit check-in PIN (no staff account) and only does check-ins:
 * no money, members' fees, sales, reports or settings — the server refuses those anyway.
 */
import { type Checkin, type GymSettings, LANGUAGE_NAMES, LANGUAGES, type Language } from '@gym/shared';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api, SIGNED_OUT } from '../api';
import { SettingsCtx, StatusPill, useFmt, useToday } from '../gym';
import { usePrefs, useT } from '../i18n';
import { Confirm, Empty, LoadError, Skeleton, useLoad, useToast } from '../ui';
import { beep, GateCard, type Shown, useGateError, useScanner } from './scan';

type Status = 'loading' | 'offline' | 'noPin' | 'signedOut' | 'ready';
const LS_MODE = 'gym.checkin.mode';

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

function Screen({ onSignedOut }: { onSignedOut(): void }) {
  const [mode, setModeState] = useState<'desk' | 'kiosk'>(() => (localStorage.getItem(LS_MODE) === 'kiosk' ? 'kiosk' : 'desk'));
  const setMode = (m: 'desk' | 'kiosk') => { setModeState(m); try { localStorage.setItem(LS_MODE, m); } catch { /* private mode */ } };
  async function signOut() { try { await api('gate.logout'); } finally { onSignedOut(); } }
  return mode === 'kiosk' ? <Kiosk onExit={() => setMode('desk')} /> : <Desk onKiosk={() => setMode('kiosk')} onSignOut={() => void signOut()} />;
}

/* ---------- desk: camera + search + today's list ---------- */
function Desk({ onKiosk, onSignOut }: { onKiosk(): void; onSignOut(): void }) {
  const t = useT(), fmt = useFmt(), today = useToday(), toast = useToast(), gateErr = useGateError();
  const video = useRef<HTMLVideoElement>(null);
  const [shown, setShown] = useState<Shown | null>(null), [asking, setAsking] = useState(false);
  const [day, setDay] = useState(today);
  const list = useLoad(() => api('checkin.day', { day }), [day]);
  const reloadList = list.reload;

  const show = useCallback((s: Shown) => {
    setShown(s);
    beep(s.kind === 'ok' ? s.r.color : 'red');
    if (s.kind === 'ok' && day === today) reloadList();
  }, [day, today, reloadList]);

  const onCode = useCallback((text: string) => {
    api('checkin.scan', { text }).then(r => show({ kind: 'ok', r: r.result }), e => show({ kind: 'error', text: gateErr(e) }));
  }, [show, gateErr]);
  const cam = useScanner(video, onCode);

  const [q, setQ] = useState(''), [found, setFound] = useState<Found>([]);
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    let live = true;
    const h = window.setTimeout(() => void api('checkin.find', { q }).then(r => live && setFound(r.list), () => live && setFound([])), 250);
    return () => { live = false; window.clearTimeout(h); };
  }, [q]);

  async function letIn(id: string) {
    try { const r = await api('checkin.enter', { id }); show({ kind: 'ok', r: r.result }); setQ(''); } catch (e) { show({ kind: 'error', text: gateErr(e) }); }
  }
  async function checkout(c: Checkin) {
    try { const r = await api('checkin.checkout', { id: c.id }); list.setData(d => d && { ...d, inside: Math.max(0, d.inside - 1), checkins: d.checkins.map(x => (x.id === c.id ? r.checkin : x)) }); }
    catch (e) { toast(gateErr(e), 'bad'); }
  }

  return (
    <div className="gatepage">
      <header className="gatebar">
        <b className="grow">📷 {fmt.settings.name}</b>
        <button type="button" className="btn ghost sm" onClick={() => { cam.stop(); onKiosk(); }}>🖥️ {t('gate.kiosk')}</button>
        <button type="button" className="btn ghost sm" onClick={() => setAsking(true)}>{t('gate.signOut')}</button>
      </header>
      <main id="main" className="stack">
        <div className="gategrid">
          <section className="card stack">
            <div className={`camera${cam.state === 'on' ? ' live' : ''}`}>
              <video ref={video} muted playsInline aria-label={t('gate.ready')} />
              {cam.state !== 'on' && <span className="muted">{cam.state === 'failed' ? t('gate.noCamera') : '📷'}</span>}
            </div>
            <div className="row">
              {cam.state === 'on' || cam.state === 'starting'
                ? <button type="button" className="btn ghost" onClick={cam.stop}>{t('gate.stop')}</button>
                : <button type="button" className="btn primary" onClick={() => void cam.start()}>{t('gate.camera')}</button>}
            </div>
            <small className="muted">{t('gate.kioskHelp')}</small>
          </section>
          <section className="stack">
            {shown ? <GateCard shown={shown} /> : <div className="gate gate-idle"><p className="muted">{t('gate.ready')}</p></div>}
            <label className="sr" htmlFor="gate-q">{t('gate.search')}</label>
            <input id="gate-q" type="search" placeholder={t('gate.search')} value={q} onChange={e => setQ(e.target.value)} autoComplete="off" />
            {found.length > 0 && (
              <ul className="list">{found.map(m => (
                <li key={m.id}>
                  <div className="grow"><b>{m.name}</b> {m.code && <span className="tag">{m.code}</span>} <StatusPill status={m.key} /><small className="muted">{m.phone}</small></div>
                  <button type="button" className={`btn sm ${m.color === 'red' ? 'ghost' : 'primary'}`} onClick={() => void letIn(m.id)}>{t('gate.letIn')}</button>
                </li>
              ))}</ul>
            )}
          </section>
        </div>

        <section className="stack">
          <div className="row">
            <h2 className="grow">{list.data ? (day === today ? t('gate.inside', { n: list.data.inside }) + ' · ' : '') + t('gate.checkedIn', { n: list.data.checkins.filter(c => c.allowed !== false).length }) : t('nav.checkin')}</h2>
            <label className="inline">{t('gate.day')} <input type="date" value={day} max={today} onChange={e => e.target.value && setDay(e.target.value)} /></label>
          </div>
          {list.error ? <LoadError error={list.error} retry={list.reload} /> : !list.data ? <Skeleton rows={3} /> : list.data.checkins.length === 0 ? <Empty text={t('common.none')} /> : (
            <div className="tablewrap"><table>
              <tbody>{list.data.checkins.map(c => (
                <tr key={c.id} className={c.allowed === false ? 'off' : ''}>
                  <td className="nowrap">{fmt.time(c.at)}</td>
                  <td>{c.name} <StatusPill status={c.key} /></td>
                  <td className="muted">{t(`how.${c.how}`)}</td>
                  <td className="num">{c.checkoutAt ? `→ ${fmt.time(c.checkoutAt)}` : day === today && c.allowed !== false ? <button type="button" className="btn ghost sm" onClick={() => void checkout(c)}>{t('gate.checkout')}</button> : ''}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
      </main>
      {asking && <Confirm text={t('gate.signOutAsk')} onYes={() => { cam.stop(); onSignOut(); }} onNo={() => setAsking(false)} />}
    </div>
  );
}
type Found = { id: string; code: string; name: string; phone: string; color: 'green' | 'yellow' | 'red'; key: Checkin['key']; days: number }[];

/* ---------- kiosk: full screen, members scan their own card ---------- */
function Kiosk({ onExit }: { onExit(): void }) {
  const t = useT(), gateErr = useGateError(), fmt = useFmt();
  const video = useRef<HTMLVideoElement>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const hide = useRef(0), lock = useRef<WakeLockSentinel | null>(null), busy = useRef(false);

  const onCode = useCallback((text: string) => {
    if (busy.current) return;
    busy.current = true;
    api('checkin.scan', { text, kiosk: true })
      .then(r => ({ kind: 'ok', r: r.result }) as Shown, e => ({ kind: 'error', text: gateErr(e) }) as Shown)
      .then(s => {
        setShown(s); beep(s.kind === 'ok' ? s.r.color : 'red');
        window.clearTimeout(hide.current);
        hide.current = window.setTimeout(() => setShown(null), s.kind === 'ok' && s.r.color === 'green' ? 3500 : 6000);
      })
      .finally(() => { busy.current = false; });
  }, [gateErr]);
  const cam = useScanner(video, onCode);

  async function begin() {
    await cam.start();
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
    onExit();
  }

  return (
    <main className="kiosk">
      <header><b>{fmt.settings.name}</b><button type="button" className="btn ghost sm" onClick={exit}>{t('gate.exitKiosk')}</button></header>
      <div className={`camera big${cam.state === 'on' ? ' live' : ''}`}>
        <video ref={video} muted playsInline aria-label={t('gate.ready')} />
        {cam.state === 'off' && <button type="button" className="btn primary kstart" onClick={() => void begin()}>{t('gate.tapToStart')}</button>}
        {cam.state === 'failed' && <p className="banner bad">{t('gate.noCamera')}</p>}
      </div>
      <p className="khint">{t('gate.ready')}</p>
      {shown && <div className="koverlay" onClick={() => setShown(null)}><GateCard shown={shown} big /></div>}
    </main>
  );
}
