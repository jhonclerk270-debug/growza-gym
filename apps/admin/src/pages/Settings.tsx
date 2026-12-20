/** Gym profile, regional settings, tax, payment methods, fee rules, brand. Owners edit; others only look. */
import { formatDateTime, formatMoney, type GymSettings, LANGUAGE_NAMES, LANGUAGES, PAYMENT_METHODS, type PaymentMethod, REGIONS, type RegionKey, settingsSchema } from '@gym/shared';
import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { useAuth, useSession } from '../auth';
import { useForm } from '../form';
import { useT } from '../i18n';
import { Chips, Field, TextField } from '../ui';
import { useToast } from '../ui';

type Form = Omit<GymSettings, 'updatedAt'>;
const strip = ({ updatedAt: _u, ...rest }: GymSettings): Form => rest;

export function SettingsPage() {
  const t = useT(), auth = useAuth(), { settings } = useSession(), toast = useToast();
  const edit = auth.can('settings.edit');
  const f = useForm<Form>(strip(settings));
  const [err, setErr] = useState('');
  const tf = { form: f.form, set: f.set, errors: f.errors };

  function applyRegion() {
    const r = REGIONS[f.form.region];
    f.setForm(x => ({ ...x, currency: r.currency, locale: r.locale, timeZone: r.timeZone, phoneCode: r.phoneCode, language: r.language, taxPercent: r.taxPercent, taxLabel: r.taxLabel, paymentMethods: [...r.paymentMethods] }));
  }
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(settingsSchema); if (!v) return;
    setErr(await f.submit(async () => {
      const r = await api('settings.save', v);
      auth.update(s => ({ ...s, settings: r.settings }));
      f.setForm(strip(r.settings));
      toast(t('common.saved'));
    }));
  }

  let preview = '';
  try { preview = `${formatMoney(2500, f.form)} · ${formatDateTime(Date.now(), f.form)}`; } catch { preview = '—'; }

  return (
    <form className="stack" noValidate onSubmit={save}>
      <fieldset disabled={!edit} className="stack">
        <section className="card grid2">
          <h2>{t('settings.profile')}</h2>
          <TextField {...tf} name="name" label={t('settings.name')} maxLength={60} />
          <TextField {...tf} name="city" label={t('settings.city')} maxLength={60} />
          <TextField {...tf} name="address" label={t('settings.address')} maxLength={200} />
          <TextField {...tf} name="phone" label={t('settings.phone')} type="tel" maxLength={30} />
          <TextField {...tf} name="whatsapp" label={t('settings.whatsapp')} type="tel" maxLength={30} />
          <TextField {...tf} name="email" label={t('settings.email')} type="email" maxLength={120} />
          <TextField {...tf} name="instagram" label="Instagram" maxLength={100} />
          <TextField {...tf} name="facebook" label="Facebook" maxLength={100} />
          <TextField {...tf} name="website" label="Website" maxLength={200} />
        </section>

        <section className="card grid2">
          <h2>{t('settings.regional')}</h2>
          <Field label={t('settings.region')} error={f.errors.region}>
            {id => (
              <div className="row">
                <select id={id} value={f.form.region} onChange={e => f.set('region', e.target.value as RegionKey)}>
                  {(Object.keys(REGIONS) as RegionKey[]).map(r => <option key={r} value={r}>{REGIONS[r].label}</option>)}
                </select>
                <button type="button" className="btn ghost sm" onClick={applyRegion}>{t('settings.regionApply')}</button>
              </div>
            )}
          </Field>
          <TextField {...tf} name="currency" label={t('settings.currency')} maxLength={3} />
          <TextField {...tf} name="locale" label={t('settings.locale')} maxLength={20} />
          <TextField {...tf} name="timeZone" label={t('settings.timeZone')} maxLength={50} />
          <TextField {...tf} name="phoneCode" label={t('settings.phoneCode')} inputMode="numeric" maxLength={4} />
          <Field label={t('settings.language')}>
            {id => <select id={id} value={f.form.language} onChange={e => f.set('language', e.target.value)}>
              {LANGUAGES.map(l => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}
            </select>}
          </Field>
          <p className="preview"><b>{t('settings.preview')}:</b> <span dir="ltr">{preview}</span></p>
        </section>

        <section className="card grid2">
          <h2>{t('settings.tax')}</h2>
          <TextField {...tf} name="taxPercent" label={t('settings.taxPercent')} type="number" min={0} max={50} step="0.01" />
          <TextField {...tf} name="taxLabel" label={t('settings.taxLabel')} maxLength={20} />
          <label className="check"><input type="checkbox" checked={f.form.taxInclusive} onChange={e => f.set('taxInclusive', e.target.checked)} /> {t('settings.taxInclusive')}</label>
        </section>

        <section className="card">
          <h2>{t('settings.methods')}</h2>
          <p className="muted">{t('settings.methodsHelp')}</p>
          <Chips multi label={t('settings.methods')} value={f.form.paymentMethods} onChange={v => f.set('paymentMethods', v as PaymentMethod[])}
            options={PAYMENT_METHODS.map(m => ({ value: m, label: t(`method.${m}`) }))} />
          {f.errors.paymentMethods && <small className="err" role="alert">{f.errors.paymentMethods}</small>}
        </section>

        <section className="card grid2">
          <h2>{t('settings.billing')}</h2>
          <TextField {...tf} name="invoicePrefix" label={t('settings.invoicePrefix')} maxLength={10} />
          <TextField {...tf} name="soonDays" label={t('settings.soonDays')} type="number" min={0} max={15} />
          <TextField {...tf} name="graceDays" label={t('settings.graceDays')} type="number" min={0} max={30} />
          <TextField {...tf} name="gayabDays" label={t('settings.gayabDays')} type="number" min={3} max={60} />
          <TextField {...tf} name="maxFreezeDays" label={t('settings.maxFreezeDays')} type="number" min={0} max={365} />
          <TextField {...tf} name="memberPrefix" label={t('settings.memberPrefix')} maxLength={10} />
          <label className="check"><input type="checkbox" checked={f.form.staticCards} onChange={e => f.set('staticCards', e.target.checked)} /> <span>{t('settings.staticCards')}<small className="block muted">{t('settings.staticCardsHelp')}</small></span></label>
        </section>

        <section className="card grid2">
          <h2>{t('settings.brand')}</h2>
          <TextField {...tf} name="brandColor" label={t('settings.brand')} type="color" />
          <Field label={t('settings.hours')} error={f.errors.openingHours}>
            {id => <textarea id={id} rows={3} maxLength={300} value={f.form.openingHours} onChange={e => f.set('openingHours', e.target.value)} />}
          </Field>
          <Field label={t('settings.payInfo')} error={f.errors.payInfo}>
            {id => <textarea id={id} rows={3} maxLength={600} placeholder={t('settings.payInfoPh')} value={f.form.payInfo} onChange={e => f.set('payInfo', e.target.value)} />}
          </Field>
          <Field label={t('settings.waiver')} error={f.errors.waiverText}>
            {id => <textarea id={id} rows={5} maxLength={5000} value={f.form.waiverText} onChange={e => f.set('waiverText', e.target.value)} />}
          </Field>
        </section>
      </fieldset>
      {err && <p className="banner bad" role="alert">{err}</p>}
      {edit && <div className="savebar"><button className="btn primary" disabled={f.busy}>{f.busy ? t('common.saving') : t('common.save')}</button></div>}
    </form>
  );
}
