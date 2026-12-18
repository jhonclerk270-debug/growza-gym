/** Sign in, first-time owner setup and "forgot password". */
import { LANGUAGE_NAMES, LANGUAGES, type Language, loginSchema, REGIONS, type RegionKey, setupSchema } from '@gym/shared';
import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useForm } from '../form';
import { usePrefs, useT } from '../i18n';
import { Field, TextField } from '../ui';

function AuthShell({ title, children }: { title: string; children: React.ReactNode }) {
  const { lang, setLang } = usePrefs();
  return (
    <main className="authpage">
      <form className="authcard" noValidate onSubmit={e => e.preventDefault()}>
        <div className="brand">Growza <b>Gym</b></div>
        <h1>{title}</h1>
        {children}
      </form>
      <div className="langpick" role="group" aria-label="Language">
        {LANGUAGES.map(l => <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l as Language)}>{LANGUAGE_NAMES[l]}</button>)}
      </div>
    </main>
  );
}

export function LoginPage() {
  const t = useT(), auth = useAuth();
  const [mode, setMode] = useState<'login' | 'forgot' | 'sent'>('login');
  const f = useForm({ email: '', password: '' });
  const [err, setErr] = useState('');

  async function login(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(loginSchema); if (!v) return;
    setErr(await f.submit(async () => { auth.setSession((await api('auth.login', v)).session); }));
  }
  async function forgot(e: FormEvent) {
    e.preventDefault(); setErr('');
    if (!/\S+@\S+\.\S+/.test(f.form.email)) { f.setErrors({ email: t('validation.email') }); return; }
    setErr(await f.submit(async () => { await api('auth.forgot', { email: f.form.email }); setMode('sent'); }));
  }

  if (mode !== 'login') {
    return (
      <AuthShell title={t('auth.forgotTitle')}>
        {mode === 'sent' ? <p className="banner ok" role="status">{t('auth.forgotSent')}</p> : <>
          <p className="muted">{t('auth.forgotHelp')}</p>
          <TextField form={f.form} name="email" label={t('auth.email')} set={f.set} errors={f.errors} type="email" autoComplete="username" autoFocus />
          {err && <p className="banner bad" role="alert">{err}</p>}
          <button className="btn primary block" disabled={f.busy} onClick={forgot}>{t('auth.sendLink')}</button>
        </>}
        <button type="button" className="btn ghost block" onClick={() => { setMode('login'); setErr(''); }}>{t('auth.backToLogin')}</button>
      </AuthShell>
    );
  }
  return (
    <AuthShell title={t('auth.loginTitle')}>
      {auth.notice && <p className="banner warn" role="status">{t(auth.notice)}</p>}
      <TextField form={f.form} name="email" label={t('auth.email')} set={f.set} errors={f.errors} type="email" autoComplete="username" autoFocus />
      <TextField form={f.form} name="password" label={t('auth.password')} set={f.set} errors={f.errors} type="password" autoComplete="current-password" />
      {err && <p className="banner bad" role="alert">{err}</p>}
      <button className="btn primary block" disabled={f.busy} onClick={login}>{f.busy ? t('common.loading') : t('auth.login')}</button>
      <button type="button" className="btn link" onClick={() => setMode('forgot')}>{t('auth.forgot')}</button>
    </AuthShell>
  );
}

export function SetupPage() {
  const t = useT(), auth = useAuth();
  const f = useForm({ pin: '', name: '', email: '', password: '', gymName: '', region: 'pk' as RegionKey });
  const [err, setErr] = useState('');
  async function go(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(setupSchema); if (!v) return;
    setErr(await f.submit(async () => { auth.setSession((await api('auth.setup', v)).session); }));
  }
  return (
    <AuthShell title={t('auth.setupTitle')}>
      <p className="muted">{t('auth.setupHelp')}</p>
      <TextField form={f.form} name="pin" label={t('auth.setupPin')} set={(k, v) => f.set(k, v.replace(/\D/g, ''))} errors={f.errors} type="password" inputMode="numeric" maxLength={8} autoComplete="off" />
      <TextField form={f.form} name="gymName" label={t('auth.setupGym')} set={f.set} errors={f.errors} maxLength={60} />
      <Field label={t('auth.setupRegion')} error={f.errors.region}>
        {id => <select id={id} value={f.form.region} onChange={e => f.set('region', e.target.value)}>
          {(Object.keys(REGIONS) as RegionKey[]).map(r => <option key={r} value={r}>{REGIONS[r].label}</option>)}
        </select>}
      </Field>
      <TextField form={f.form} name="name" label={t('auth.setupName')} set={f.set} errors={f.errors} autoComplete="name" maxLength={60} />
      <TextField form={f.form} name="email" label={t('auth.email')} set={f.set} errors={f.errors} type="email" autoComplete="username" />
      <TextField form={f.form} name="password" label={t('auth.password')} set={f.set} errors={f.errors} type="password" autoComplete="new-password" help={t('auth.passwordHelp')} />
      {err && <p className="banner bad" role="alert">{err}</p>}
      <button className="btn primary block" disabled={f.busy} onClick={go}>{f.busy ? t('common.saving') : t('auth.setupButton')}</button>
    </AuthShell>
  );
}

export function MessagePage({ text, retry }: { text: string; retry?: () => void }) {
  const t = useT();
  return <AuthShell title={t('app.name')}><p className="banner warn" role="alert">{text}</p>{retry && <button type="button" className="btn primary block" onClick={retry}>{t('common.retry')}</button>}</AuthShell>;
}
