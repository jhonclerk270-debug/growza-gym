/**
 * The member app (/me): the member's own card with the live entry QR, paying from the phone ("I paid", checked by
 * the gym), payment + attendance history and profile. Phone-first; the same look as the admin (brand colour, light/dark).
 */
import {
  LANGUAGE_NAMES, LANGUAGES, type Language, loginSchema, type PortalHome, type PortalPayment, portalPaySchema, toE164, waLink
} from '@gym/shared';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../api';
import { useForm } from '../form';
import { QrCode, SettingsCtx, StatusPill, useFmt, useStatusText } from '../gym';
import { usePrefs, useT } from '../i18n';
import { Icon, type IconName } from '../icons';
import { Confirm, Empty, Skeleton, TextField, useErrorText, useToast } from '../ui';
import { portal, PORTAL_SIGNED_OUT } from './api';
import { MyRequests } from './Requests';

type Status = 'loading' | 'offline' | 'notConfigured' | 'signedOut' | 'ready';
type Tab = 'card' | 'pay' | 'history' | 'profile';

export function PortalApp() {
  const t = useT(), prefs = usePrefs();
  const [status, setStatus] = useState<Status>('loading');
  const [gym, setGym] = useState('');
  const [home, setHome] = useState<PortalHome | null>(null);
  const [notice, setNotice] = useState('');
  const { setLang, setTheme } = prefs;

  const load = useCallback(async () => {
    try {
      const s = await portal('portal.status');
      setGym(s.gym);
      document.title = s.gym ? `${s.gym} · ${t('portal.title')}` : t('portal.title');
      if (!s.configured) return setStatus('notConfigured');
      if (!s.signedIn) return setStatus('signedOut');
      const h = await portal('portal.home');
      if (h.language) setLang(h.language);
      if (h.theme) setTheme(h.theme);
      setHome(h); setStatus('ready');
    } catch (e) { setStatus(e instanceof ApiError && e.status === 401 ? 'signedOut' : 'offline'); }
  }, [t, setLang, setTheme]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const out = () => { setStatus('signedOut'); setHome(null); setNotice('portal.signedOut'); };
    window.addEventListener(PORTAL_SIGNED_OUT, out);
    return () => window.removeEventListener(PORTAL_SIGNED_OUT, out);
  }, []);

  if (status === 'loading') return <main className="authpage"><Skeleton rows={3} /></main>;
  if (status === 'offline' || status === 'notConfigured') {
    return (
      <main className="authpage"><div className="authcard"><div className="brand">{gym || t('portal.title')}</div>
        <p>{t(status === 'offline' ? 'common.offline' : 'error.notConfigured')}</p>
        <button type="button" className="btn ghost" onClick={() => void load()}>{t('common.retry')}</button>
      </div></main>
    );
  }
  if (status === 'signedOut' || !home) return <Login gym={gym} notice={notice} onDone={() => { setNotice(''); setStatus('loading'); void load(); }} />;
  return (
    <SettingsCtx.Provider value={home.settings}>
      <Home home={home} reload={load} onSignedOut={() => { setHome(null); setStatus('signedOut'); }} />
    </SettingsCtx.Provider>
  );
}

/* ---------- sign in ---------- */
function Langs() {
  const { lang, setLang } = usePrefs();
  return (
    <div className="langpick" role="group" aria-label="Language">
      {LANGUAGES.map(l => <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l as Language)}>{LANGUAGE_NAMES[l]}</button>)}
    </div>
  );
}

function Login({ gym, notice, onDone }: { gym: string; notice: string; onDone(): void }) {
  const t = useT();
  const f = useForm({ email: '', password: '' });
  const [mode, setMode] = useState<'login' | 'forgot' | 'sent'>('login'), [err, setErr] = useState('');
  async function login(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(loginSchema); if (!v) return;
    setErr(await f.submit(async () => { await portal('portal.login', v); onDone(); }));
  }
  async function forgot(e: FormEvent) {
    e.preventDefault(); setErr('');
    if (!/\S+@\S+\.\S+/.test(f.form.email)) { f.setErrors({ email: t('validation.email') }); return; }
    setErr(await f.submit(async () => { await portal('portal.forgot', { email: f.form.email }); setMode('sent'); }));
  }
  return (
    <main className="authpage">
      <form className="authcard" noValidate onSubmit={e => void (mode === 'login' ? login(e) : forgot(e))}>
        <div className="brand">{gym || 'Gym'}</div>
        <h1>{t(mode === 'login' ? 'portal.loginTitle' : 'auth.forgotTitle')}</h1>
        {mode === 'login' && <>
          {notice && <p className="banner warn" role="status">{t(notice)}</p>}
          <p className="muted sm">{t('portal.loginHelp')}</p>
          <TextField form={f.form} name="email" label={t('auth.email')} set={f.set} errors={f.errors} type="email" autoComplete="username" autoFocus />
          <TextField form={f.form} name="password" label={t('auth.password')} set={f.set} errors={f.errors} type="password" autoComplete="current-password" />
          {err && <p className="banner bad" role="alert">{err}</p>}
          <button className="btn primary block" disabled={f.busy}>{f.busy ? t('common.loading') : t('auth.login')}</button>
          <button type="button" className="btn link" onClick={() => { setMode('forgot'); setErr(''); }}>{t('portal.firstTime')}</button>
        </>}
        {mode !== 'login' && <>
          {mode === 'sent' ? <p className="banner ok" role="status">{t('portal.forgotSent')}</p> : <>
            <p className="muted">{t('portal.forgotHelp')}</p>
            <TextField form={f.form} name="email" label={t('auth.email')} set={f.set} errors={f.errors} type="email" autoComplete="username" autoFocus />
            {err && <p className="banner bad" role="alert">{err}</p>}
            <button className="btn primary block" disabled={f.busy}>{t('auth.sendLink')}</button>
          </>}
          <button type="button" className="btn ghost block" onClick={() => { setMode('login'); setErr(''); }}>{t('auth.backToLogin')}</button>
        </>}
      </form>
      <Langs />
    </main>
  );
}

/* ---------- signed in ---------- */
const TABS: { id: Tab; icon: IconName; key: string }[] = [
  { id: 'card', icon: 'scan', key: 'portal.tabCard' }, { id: 'pay', icon: 'wallet', key: 'portal.tabPay' },
  { id: 'history', icon: 'calendar', key: 'portal.tabHistory' }, { id: 'profile', icon: 'user', key: 'portal.tabProfile' }
];

function Home({ home, reload, onSignedOut }: { home: PortalHome; reload(): Promise<void>; onSignedOut(): void }) {
  const t = useT(), prefs = usePrefs();
  const [tab, setTab] = useState<Tab>(() => (location.hash === '#pay' ? 'pay' : 'card'));
  useEffect(() => { window.scrollTo(0, 0); }, [tab]);
  function flipTheme() {
    const theme = prefs.theme === 'light' ? 'dark' : 'light';
    prefs.setTheme(theme);
    void portal('portal.prefs', { theme }).catch(() => undefined);
  }
  return (
    <div className="portal">
      <header className="ptop">
        <b className="grow">{home.settings.name}</b>
        <button type="button" className="themebtn" onClick={flipTheme} aria-label={t(prefs.theme === 'light' ? 'theme.toDark' : 'theme.toLight')}><Icon name={prefs.theme === 'light' ? 'moon' : 'sun'} /></button>
      </header>
      <main className="pmain" id="main">
        {tab === 'card' && <CardTab home={home} goPay={() => setTab('pay')} />}
        {tab === 'pay' && <PayTab home={home} reload={reload} />}
        {tab === 'history' && <HistoryTab home={home} reload={reload} />}
        {tab === 'profile' && <ProfileTab home={home} reload={reload} onSignedOut={onSignedOut} />}
      </main>
      <nav className="ptabs" aria-label={t('nav.menu')}>
        {TABS.map(x => (
          <button key={x.id} type="button" aria-current={tab === x.id ? 'page' : undefined} onClick={() => setTab(x.id)}>
            <Icon name={x.icon} size={22} /><span>{t(x.key)}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

/** The live code changes every 30 s; it is fetched again just after it changes, and only while the app is open. */
function useLiveCode() {
  const [code, setCode] = useState(''), [left, setLeft] = useState(0), [failed, setFailed] = useState(false);
  const until = useRef(0);
  useEffect(() => {
    let stop = false, timer = 0;
    async function get() {
      if (stop) return;
      if (document.visibilityState !== 'visible') { timer = window.setTimeout(() => void get(), 1000); return; }
      try {
        const r = await portal('portal.code');
        if (stop) return;
        setCode(r.code); setFailed(false); until.current = Date.now() + r.next;
        timer = window.setTimeout(() => void get(), r.next + 300);
      } catch { setFailed(true); timer = window.setTimeout(() => void get(), 5000); }
    }
    void get();
    const tick = window.setInterval(() => setLeft(Math.max(0, Math.ceil((until.current - Date.now()) / 1000))), 1000);
    const vis = () => { if (document.visibilityState === 'visible') { window.clearTimeout(timer); void get(); } };
    document.addEventListener('visibilitychange', vis);
    return () => { stop = true; window.clearTimeout(timer); window.clearInterval(tick); document.removeEventListener('visibilitychange', vis); };
  }, []);
  return { code, left, failed };
}

function CardTab({ home, goPay }: { home: PortalHome; goPay(): void }) {
  const t = useT(), fmt = useFmt(), statusText = useStatusText();
  const m = home.member, live = useLiveCode();
  const late = m.key === 'expired' || m.key === 'grace' || m.key === 'soon' || m.dueAmount > 0;
  const pending = home.payments.filter(p => p.status === 'pending_verification');
  return (
    <div className="stack">
      <section className="pcard">
        <div className="row"><div className="grow"><h1>{m.name}</h1><span className="tag">{m.code}</span></div><StatusPill status={m.key} /></div>
        <p className="muted">{m.planName ? `${m.planName} · ` : ''}{statusText(m.key, m.days, m.dueDate, m.freeze?.to)}</p>
        <div className="pqr">
          {live.code ? <QrCode text={live.code} size={240} label={t('portal.qrLabel')} /> : <Skeleton rows={4} />}
          <small className="muted">{live.failed ? t('common.offline') : t('portal.qrHelp', { n: live.left })}</small>
        </div>
      </section>
      {pending.length > 0 && <p className="banner warn" role="status">{t('portal.pendingNote', { n: pending.length })}</p>}
      {late && (
        <section className="card stack">
          <b>{m.dueAmount > 0 ? t('portal.owes', { amount: fmt.money(m.dueAmount) }) : t('portal.renewSoon')}</b>
          <button type="button" className="btn primary" onClick={goPay}>{t('portal.payNow')}</button>
        </section>
      )}
      <section className="card grid2 pfacts">
        <div><small className="muted">{t('portal.visits')}</small><b>{m.visits}</b></div>
        <div><small className="muted">{t('portal.lastIn')}</small><b>{m.lastIn ? `${fmt.day(new Intl.DateTimeFormat('en-CA', { timeZone: home.settings.timeZone }).format(m.lastIn))}` : '—'}</b></div>
        <div><small className="muted">{t('portal.paidTill')}</small><b>{fmt.day(m.dueDate)}</b></div>
        <div><small className="muted">{t('portal.fee')}</small><b>{fmt.money(m.fee)}</b></div>
      </section>
    </div>
  );
}

const ICON_OK: Record<string, string> = { completed: 'tone-ok', pending_verification: 'tone-warn', rejected: 'tone-bad' };

function PayTab({ home, reload }: { home: PortalHome; reload(): Promise<void> }) {
  const t = useT(), fmt = useFmt(), toast = useToast();
  const m = home.member, s = home.settings;
  const methods = s.paymentMethods.filter(x => x !== 'cash');
  const plan = (id: string) => home.plans.find(p => p.id === id);
  const startPlan = plan(m.planId) ? m.planId : home.plans[0]?.id ?? '';
  const f = useForm({ kind: (m.dueAmount > 0 ? 'dues' : 'renew') as 'renew' | 'dues', planId: startPlan, amount: String(m.dueAmount > 0 ? m.dueAmount : plan(startPlan)?.price ?? m.fee), method: methods[0] ?? '', reference: '', note: '' });
  const [err, setErr] = useState(''), [done, setDone] = useState<PortalPayment | null>(null);

  function pick(kind: 'renew' | 'dues', planId = f.form.planId) {
    f.set('kind', kind); f.set('planId', planId);
    f.set('amount', String(kind === 'dues' ? m.dueAmount : plan(planId)?.price ?? m.fee));
  }
  async function send(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(portalPaySchema); if (!v) return;
    setErr(await f.submit(async () => { const r = await portal('portal.pay', v); setDone(r.payment); toast(t('portal.sent')); void reload(); }));
  }
  const wa = toE164(s.whatsapp || s.phone, s.phoneCode);
  if (done) {
    const text = t('portal.waText', { gym: s.name, name: m.name, code: m.code, amount: fmt.money(done.amount), method: fmt.method(done.method), ref: done.reference, plan: done.plan || t('portal.dues') });
    return (
      <section className="card stack">
        <h1>{t('portal.sentTitle')}</h1>
        <p>{t('portal.sentHelp')}</p>
        {wa && <a className="btn primary" href={waLink(wa, text)} target="_blank" rel="noopener">{t('portal.sendWa')}</a>}
        <button type="button" className="btn ghost" onClick={() => { setDone(null); f.set('reference', ''); f.set('note', ''); }}>{t('common.close')}</button>
      </section>
    );
  }
  return (
    <form className="stack" noValidate onSubmit={e => void send(e)}>
      <h1>{t('portal.payTitle')}</h1>
      <div className="seg2" role="group" aria-label={t('portal.payFor')}>
        <button type="button" aria-pressed={f.form.kind === 'renew'} onClick={() => pick('renew')}>{t('portal.renew')}</button>
        {m.dueAmount > 0 && <button type="button" aria-pressed={f.form.kind === 'dues'} onClick={() => pick('dues')}>{t('portal.payDues', { amount: fmt.money(m.dueAmount) })}</button>}
      </div>
      {f.form.kind === 'renew' && (
        <div className="pplans" role="radiogroup" aria-label={t('portal.choosePlan')}>
          {home.plans.map(p => (
            <button key={p.id} type="button" role="radio" aria-checked={f.form.planId === p.id} onClick={() => pick('renew', p.id)}>
              <b>{p.name}</b><span>{fmt.money(p.price)}</span>{p.id === m.planId && <small className="muted">{t('portal.yourPlan')}</small>}
            </button>
          ))}
        </div>
      )}
      <section className="card stack">
        <b>{t('portal.sendTo')}</b>
        {s.payInfo ? <p className="prewrap">{s.payInfo}</p> : <p className="muted">{t('portal.noPayInfo')}</p>}
      </section>
      <div className="seg2" role="group" aria-label={t('pay.method')}>
        {methods.map(x => <button key={x} type="button" aria-pressed={f.form.method === x} onClick={() => f.set('method', x)}>{fmt.method(x)}</button>)}
      </div>
      {f.errors.method && <p className="err">{f.errors.method}</p>}
      <TextField form={f.form} name="amount" label={t('portal.amount')} set={f.set} errors={f.errors} type="number" inputMode="numeric" min={1} />
      <TextField form={f.form} name="reference" label={t('portal.reference')} help={t('portal.referenceHelp')} set={f.set} errors={f.errors} maxLength={80} autoComplete="off" />
      <TextField form={f.form} name="note" label={t('portal.note')} set={f.set} errors={f.errors} maxLength={300} />
      {err && <p className="banner bad" role="alert">{err}</p>}
      <button className="btn primary block" disabled={f.busy || !methods.length}>{f.busy ? t('common.saving') : t('portal.iPaid')}</button>
      <p className="muted sm">{t('portal.payNote')}</p>
    </form>
  );
}

function HistoryTab({ home, reload }: { home: PortalHome; reload(): Promise<void> }) {
  const t = useT(), fmt = useFmt(), errText = useErrorText(), toast = useToast();
  const [asking, setAsking] = useState<string | null>(null);
  const days = useMemo(() => {
    const out: { d: string; came: boolean }[] = [], seen = new Set(home.member.recent);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: home.settings.timeZone }).format(Date.now());
    const base = new Date(`${today}T00:00:00Z`).getTime();
    for (let i = 34; i >= 0; i--) { const d = new Date(base - i * 864e5).toISOString().slice(0, 10); out.push({ d, came: seen.has(d) }); }
    return out;
  }, [home]);
  async function takeBack(id: string) {
    try { await portal('portal.cancelPay', { paymentId: id }); toast(t('portal.takenBack')); await reload(); } catch (e) { toast(errText(e).text, 'bad'); } finally { setAsking(null); }
  }
  return (
    <div className="stack">
      <section className="card stack">
        <h2>{t('portal.attendance')}</h2>
        <div className="pdays" role="img" aria-label={t('portal.daysCame', { n: days.filter(x => x.came).length })}>
          {days.map(x => <i key={x.d} className={x.came ? 'on' : ''} title={fmt.day(x.d)} />)}
        </div>
        <small className="muted">{t('portal.daysCame', { n: days.filter(x => x.came).length })}</small>
      </section>
      <section className="card stack">
        <h2>{t('portal.payments')}</h2>
        {home.payments.length === 0 ? <Empty text={t('portal.noPayments')} /> : (
          <ul className="list">{home.payments.map(p => (
            <li key={p.id}>
              <div className="grow">
                <b>{fmt.money(p.amount)}</b> <span className={`pill ${ICON_OK[p.status] ?? ''}`}>{t(`portal.st.${p.status}`)}</span>
                <small className="block muted">{fmt.day(p.day)} · {fmt.method(p.method)}{p.plan ? ` · ${p.plan}` : ''}{p.invoiceNo ? ` · ${p.invoiceNo}` : ''}{p.to ? ` · ${t('portal.till', { date: fmt.day(p.to) })}` : ''}</small>
                {p.status === 'rejected' && p.rejectReason && <small className="block err">{p.rejectReason}</small>}
              </div>
              {p.status === 'pending_verification' && <button type="button" className="btn ghost sm" onClick={() => setAsking(p.id)}>{t('portal.takeBack')}</button>}
            </li>
          ))}</ul>
        )}
      </section>
      {asking && <Confirm text={t('portal.takeBackAsk')} onYes={() => takeBack(asking)} onNo={() => setAsking(null)} />}
    </div>
  );
}

function ProfileTab({ home, reload, onSignedOut }: { home: PortalHome; reload(): Promise<void>; onSignedOut(): void }) {
  const t = useT(), fmt = useFmt(), prefs = usePrefs(), toast = useToast(), errText = useErrorText();
  const m = home.member;
  async function lang(l: Language) { prefs.setLang(l); await portal('portal.prefs', { language: l }).catch(() => undefined); }
  async function password() { try { await portal('portal.password'); toast(t('portal.passwordSent')); } catch (e) { toast(errText(e).text, 'bad'); } }
  async function out() { try { await portal('portal.logout'); } finally { onSignedOut(); } }
  const rows: [string, string][] = [[t('portal.code'), m.code], [t('auth.email'), m.email], [t('mf.phone'), m.phone], [t('mf.address'), m.address], [t('mf.emergencyName'), [m.emergencyName, m.emergencyPhone].filter(Boolean).join(' · ')], [t('portal.joined'), fmt.day(m.joined)], [t('portal.plan'), m.planName || '—']];
  return (
    <div className="stack">
      <section className="card stack">
        <h1>{m.name}</h1>
        <dl className="pdl">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}</dl>
      </section>
      <MyRequests home={home} reload={reload} />
      <section className="card stack">
        <h2>{t('profile.language')}</h2>
        <div className="seg2">{LANGUAGES.map(l => <button key={l} type="button" aria-pressed={prefs.lang === l} onClick={() => void lang(l as Language)}>{LANGUAGE_NAMES[l]}</button>)}</div>
      </section>
      <button type="button" className="btn ghost" onClick={() => void password()}>{t('portal.changePassword')}</button>
      <button type="button" className="btn ghost" onClick={() => void out()}>{t('auth.logout')}</button>
    </div>
  );
}
