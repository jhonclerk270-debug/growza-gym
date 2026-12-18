import { LANGUAGE_NAMES, LANGUAGES, type Language, profileSchema, type Theme } from '@gym/shared';
import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { useAuth, useSession } from '../auth';
import { useForm } from '../form';
import { usePrefs, useT } from '../i18n';
import { Chips, TextField, useErrorText, useToast } from '../ui';

export function ProfilePage() {
  const t = useT(), auth = useAuth(), { user } = useSession(), prefs = usePrefs(), toast = useToast(), errText = useErrorText();
  const f = useForm({ name: user.name, phone: user.phone, language: prefs.lang as Language, theme: prefs.theme as Theme });
  const [err, setErr] = useState('');
  const [sending, setSending] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(profileSchema); if (!v) return;
    setErr(await f.submit(async () => {
      const r = await api('me.update', v);
      auth.update(s => ({ ...s, user: r.user }));
      prefs.setLang(v.language); prefs.setTheme(v.theme);
      toast(t('common.saved'));
    }));
  }
  async function resetPassword() {
    setSending(true);
    try { await api('me.password'); toast(t('staff.resent')); } catch (e) { toast(errText(e).text, 'bad'); } finally { setSending(false); }
  }

  return (
    <div className="stack narrow">
      <form className="card" noValidate onSubmit={save}>
        <h2>{t('profile.title')}</h2>
        <p className="muted">{user.email} · {t(`role.${user.role}`)}</p>
        <TextField form={f.form} name="name" label={t('staff.name')} set={f.set} errors={f.errors} maxLength={60} autoComplete="name" />
        <TextField form={f.form} name="phone" label={t('staff.phone')} set={f.set} errors={f.errors} type="tel" maxLength={30} autoComplete="tel" />
        <Chips label={t('profile.language')} value={[f.form.language]} onChange={v => f.set('language', v[0])}
          options={LANGUAGES.map(l => ({ value: l, label: LANGUAGE_NAMES[l] }))} />
        <Chips label={t('profile.theme')} value={[f.form.theme]} onChange={v => f.set('theme', v[0])}
          options={[{ value: 'dark' as Theme, label: t('profile.dark') }, { value: 'light' as Theme, label: t('profile.light') }]} />
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end"><button className="btn primary" disabled={f.busy}>{f.busy ? t('common.saving') : t('common.save')}</button></div>
      </form>
      <section className="card">
        <h2>{t('profile.password')}</h2>
        <p className="muted">{t('profile.passwordHelp')}</p>
        <div className="row end"><button type="button" className="btn ghost" disabled={sending} onClick={resetPassword}>{t('auth.sendLink')}</button></div>
      </section>
    </div>
  );
}
