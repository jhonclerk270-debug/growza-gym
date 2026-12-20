/** Leads from the website's free-trial form: who they are, their WhatsApp number, the package they picked and their note. */
import { type Lead, toE164 } from '@gym/shared';
import { api, ApiError } from '../api';
import { useFmt } from '../gym';
import { useT } from '../i18n';
import { Empty, LoadError, Skeleton, useLoad, useToast } from '../ui';

export function LeadsPage() {
  const t = useT(), toast = useToast(), fmt = useFmt();
  const { data, error, reload } = useLoad(() => api('leads.list').then(r => r.leads));
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={4} />;

  const s = fmt.settings;
  const when = (at: number) => new Intl.DateTimeFormat(s.locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: s.timeZone }).format(at);

  async function remove(l: Lead) {
    if (!window.confirm(t('leads.deleteAsk'))) return;
    try { await api('leads.delete', { id: l.id }); reload(); }
    catch (e) { toast(e instanceof ApiError ? t(e.code, e.vars) : t('common.error')); }
  }

  return (
    <div className="stack">
      <p className="muted">{t('leads.help')}</p>
      {data.length === 0 ? <Empty text={t('leads.none')} /> : (
        <ul className="leads">
          {data.map(l => {
            const phone = toE164(l.phone, s.phoneCode);
            const wa = `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(t('leads.waText', { name: l.name, gym: s.name }))}`;
            return (
              <li key={l.id} className="card lead">
                <div className="lead-head">
                  <span className="lead-av" aria-hidden="true">{l.name.trim().charAt(0).toUpperCase() || '?'}</span>
                  <div className="grow">
                    <b className="lead-name">{l.name}</b>
                    <small className="muted">{when(l.createdAt)}</small>
                  </div>
                </div>
                <dl className="lead-info">
                  <div><dt>{t('leads.phoneLabel')}</dt><dd className="mono lead-phone" dir="ltr">{l.phone}</dd></div>
                  {l.email && <div><dt>{t('leads.emailLabel')}</dt><dd className="mono" dir="ltr">{l.email}</dd></div>}
                  <div className={l.email ? undefined : 'wide'}><dt>{t('leads.packageLabel')}</dt><dd>{l.interest ? <span className="lead-pkg">{l.interest}</span> : <span className="muted">{t('leads.noPackage')}</span>}</dd></div>
                  <div className="wide"><dt>{t('leads.messageLabel')}</dt><dd className={l.message ? 'lead-msg' : 'muted'}>{l.message || t('leads.noMessage')}</dd></div>
                </dl>
                <div className="row lead-actions">
                  {phone && <a className="btn primary sm" href={wa} target="_blank" rel="noopener">{t('leads.whatsapp')}</a>}
                  {phone && <a className="btn ghost sm" href={`tel:${phone}`}>{t('leads.call')}</a>}
                  <span className="grow" />
                  <button type="button" className="btn danger sm" onClick={() => void remove(l)}>{t('leads.delete')}</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
