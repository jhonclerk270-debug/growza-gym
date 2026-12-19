/** Gate: desk check-in (camera + search + today's list), full-screen kiosk for members, and security alerts. */
import type { Checkin, GateResult } from '@gym/shared';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useAuth, useSession } from '../auth';
import { StatusPill, useFmt, useToday } from '../gym';
import { useT } from '../i18n';
import { Empty, LoadError, Skeleton, useErrorText, useLoad, useToast } from '../ui';

/* ---------- camera QR scanner ---------- */
interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }
declare global { interface Window { BarcodeDetector?: new (o: { formats: string[] }) => Detector } }

type CamState = 'off' | 'starting' | 'on' | 'failed';

/** Reads QR codes from the camera into onCode. The same code is ignored for 4 seconds. */
function useScanner(video: RefObject<HTMLVideoElement | null>, onCode: (text: string) => void) {
  const [state, setState] = useState<CamState>('off');
  const stream = useRef<MediaStream | null>(null), timer = useRef(0), last = useRef({ text: '', at: 0 });
  const cb = useRef(onCode);
  useEffect(() => { cb.current = onCode; }, [onCode]);

  const stop = useCallback(() => {
    window.clearTimeout(timer.current);
    stream.current?.getTracks().forEach(tr => tr.stop());
    stream.current = null;
    setState('off');
  }, []);

  const start = useCallback(async () => {
    const el = video.current;
    if (!el || !navigator.mediaDevices?.getUserMedia) { setState('failed'); return; }
    setState('starting');
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
      el.srcObject = stream.current;
      await el.play();
      setState('on');
    } catch { stop(); setState('failed'); return; }
    let detect: (v: HTMLVideoElement) => Promise<string | null>;
    if (window.BarcodeDetector) {
      const d = new window.BarcodeDetector({ formats: ['qr_code'] });
      detect = async v => (await d.detect(v))[0]?.rawValue ?? null;
    } else {
      const { default: jsQR } = await import('jsqr');
      const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
      detect = async v => {
        if (!ctx || !v.videoWidth) return null;
        const scale = Math.min(1, 640 / v.videoWidth);
        canvas.width = Math.round(v.videoWidth * scale); canvas.height = Math.round(v.videoHeight * scale);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        return jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
      };
    }
    const tick = async () => {
      if (!stream.current) return;
      try {
        const text = await detect(el);
        const now = Date.now();
        if (text && (text !== last.current.text || now - last.current.at > 4000)) { last.current = { text, at: now }; cb.current(text); }
      } catch { /* a bad frame: try the next one */ }
      timer.current = window.setTimeout(() => void tick(), 220);
    };
    void tick();
  }, [video, stop]);

  useEffect(() => stop, [stop]);
  return { state, start, stop };
}

/* ---------- sounds (no files needed) ---------- */
let audio: AudioContext | null = null;
function beep(color: 'green' | 'yellow' | 'red') {
  try {
    audio ??= new AudioContext();
    const notes = color === 'green' ? [880, 1320] : color === 'yellow' ? [660, 660] : [220];
    notes.forEach((f, i) => {
      const o = audio!.createOscillator(), g = audio!.createGain(), at = audio!.currentTime + i * 0.16;
      o.frequency.value = f; o.type = color === 'red' ? 'square' : 'sine';
      g.gain.setValueAtTime(0.15, at); g.gain.exponentialRampToValueAtTime(0.001, at + (color === 'red' ? 0.6 : 0.14));
      o.connect(g).connect(audio!.destination); o.start(at); o.stop(at + 0.7);
    });
  } catch { /* sound is optional */ }
}

/* ---------- the big result ---------- */
type Shown = { kind: 'ok'; r: GateResult } | { kind: 'error'; text: string };

function useResultText() {
  const t = useT(), fmt = useFmt();
  return (r: GateResult) => {
    const title = t(r.again ? 'gate.welcomeBack' : 'gate.welcome', { name: r.name });
    let line: string;
    if (r.key === 'expired') line = t('gate.stopExpired');
    else if (r.key === 'frozen') line = t('gate.stopFrozen');
    else if (r.key === 'left') line = t('gate.stopLeft');
    else if (r.color === 'yellow') line = t('gate.payDesk');
    else line = r.days >= 0 ? t('gate.daysLeft', { n: r.days }) : '';
    const owes = r.dueAmount > 0 ? t('gate.owes', { amount: fmt.money(r.dueAmount) }) : '';
    return { title, line, owes };
  };
}

function GateCard({ shown, big }: { shown: Shown; big?: boolean }) {
  const t = useT(), text = useResultText();
  if (shown.kind === 'error') return <div className={`gate gate-red${big ? ' big' : ''}`} role="alert"><b className="gtitle">✋ {t('gate.denied')}</b><p>{shown.text}</p></div>;
  const r = shown.r, s = text(r);
  return (
    <div className={`gate gate-${r.color}${big ? ' big' : ''}`} role="status" aria-live="assertive">
      {r.photo ? <img src={r.photo} alt="" /> : <span className="gface" aria-hidden="true">{r.color === 'red' ? '✋' : r.color === 'yellow' ? '⚠️' : '✅'}</span>}
      <div>
        <b className="gtitle">{s.title}</b>
        {r.code && <span className="tag">{r.code}</span>}
        {s.line && <p>{s.line}</p>}
        {s.owes && <p><b>{s.owes}</b></p>}
        {!big && r.plan && <small>{r.plan}</small>}
      </div>
    </div>
  );
}

function useGateError() {
  const errText = useErrorText(), t = useT();
  return (e: unknown) => (e instanceof ApiError && e.code.startsWith('gate.') ? t(e.code) : errText(e).text);
}

/* ---------- desk check-in ---------- */
export function CheckInPage() {
  const t = useT(), fmt = useFmt(), today = useToday(), toast = useToast(), gateErr = useGateError(), auth = useAuth();
  const video = useRef<HTMLVideoElement>(null);
  const [shown, setShown] = useState<Shown | null>(null);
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

  const [q, setQ] = useState(''), [found, setFound] = useState<Awaited<ReturnType<typeof findMembers>>>([]);
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    let live = true;
    const h = window.setTimeout(() => void findMembers(q).then(l => live && setFound(l), () => live && setFound([])), 250);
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
    <div className="stack">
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
            {auth.can('checkin.use') && <Link className="btn ghost" to="/kiosk">🖥️ {t('gate.kiosk')}</Link>}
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
          <h2 className="grow">{list.data ? (day === today ? t('gate.inside', { n: list.data.inside }) + ' · ' : '') + t('gate.checkedIn', { n: list.data.checkins.length }) : t('nav.checkin')}</h2>
          <label className="inline">{t('gate.day')} <input type="date" value={day} max={today} onChange={e => e.target.value && setDay(e.target.value)} /></label>
        </div>
        {list.error ? <LoadError error={list.error} retry={list.reload} /> : !list.data ? <Skeleton rows={3} /> : list.data.checkins.length === 0 ? <Empty text={t('common.none')} /> : (
          <div className="tablewrap"><table>
            <tbody>{list.data.checkins.map(c => (
              <tr key={c.id} className={c.allowed === false ? 'off' : ''}>
                <td className="nowrap">{fmt.time(c.at)}</td>
                <td><Link to={`/members/${c.memberId}`}>{c.name}</Link> <StatusPill status={c.key} /></td>
                <td className="muted">{t(`how.${c.how}`)}</td>
                <td className="num">{c.checkoutAt ? `→ ${fmt.time(c.checkoutAt)}` : day === today && c.allowed !== false ? <button type="button" className="btn ghost sm" onClick={() => void checkout(c)}>{t('gate.checkout')}</button> : ''}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </div>
  );
}
const findMembers = (q: string) => api('checkin.find', { q }).then(r => r.list);

/* ---------- kiosk: full screen at the entrance ---------- */
export function KioskPage() {
  const t = useT(), nav = useNavigate(), gateErr = useGateError(), { settings } = useSession();
  const video = useRef<HTMLVideoElement>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const hide = useRef(0), lock = useRef<WakeLockSentinel | null>(null);
  const busy = useRef(false);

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
    void nav('/checkin');
  }

  return (
    <main className="kiosk">
      <header><b>{settings.name}</b><button type="button" className="btn ghost sm" onClick={exit}>{t('gate.exitKiosk')}</button></header>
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

/* ---------- security alerts ---------- */
export function AlertsPage() {
  const t = useT(), fmt = useFmt(), toast = useToast(), errText = useErrorText();
  const { data, error, reload, setData } = useLoad(() => api('alerts.list').then(r => r.alerts));
  async function seen(input: { ids?: string[]; all?: boolean }) {
    try {
      const r = await api('alerts.seen', input), ids = new Set(r.seen);
      setData(l => (l ?? []).map(a => (ids.has(a.id) ? { ...a, seen: true } : a)));
    } catch (e) { toast(errText(e).text, 'bad'); }
  }
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={4} />;
  const unseen = data.filter(a => !a.seen).length;
  return (
    <div className="stack">
      <div className="row"><p className="muted grow">{t('alerts.help')}</p>{unseen > 0 && <button type="button" className="btn ghost" onClick={() => void seen({ all: true })}>{t('alerts.allSeen')}</button>}</div>
      {data.length === 0 ? <Empty text={t('alerts.none')} /> : (
        <ul className="list">{data.map(a => (
          <li key={a.id} className={a.seen ? 'off' : ''}>
            <div className="grow">
              {!a.seen && <span className="pill tone-bad">{t('alerts.new')}</span>} <Link to={`/members/${a.memberId}`}><b>{a.name}</b></Link> <StatusPill status={a.key} />
              <small className="muted">{t(a.color === 'red' ? 'alerts.stopped' : 'alerts.cameIn')} · {fmt.day(a.day)} {fmt.time(a.at)}{a.count > 1 ? ` · ${t('alerts.times', { n: a.count })}` : ''}{a.fee > 0 ? ` · ${fmt.money(a.fee)}` : ''}</small>
              {a.paid && <span className="pill tone-ok">{t('alerts.paid')}</span>}
            </div>
            {!a.seen && <button type="button" className="btn ghost sm" onClick={() => void seen({ ids: [a.id] })}>{t('alerts.seen')}</button>}
          </li>
        ))}</ul>
      )}
    </div>
  );
}
