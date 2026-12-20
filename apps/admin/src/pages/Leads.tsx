/** Trial requests from the website's free-trial form: call / WhatsApp them, mark what happened, add them as members. */
import { type Lead, LEAD_STAGES, type LeadStage, toE164 } from '@gym/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import { useFmt } from '../gym';
import { useT } from '../i18n';
import { Chips, Empty, LoadError, Skeleton, useLoad, useToast } from '../ui';
import { MemberForm } from './MemberForm';

export function LeadsPage() {
  const t = useT(), toast = useToast(), fmt = useFmt(), auth = useAuth(), nav = useNavigate();
  const { data, error, reload } = useLoad(() => api('leads.list').then(r => r.leads));
  const [show, setShow] = useState<LeadStage | 'all'>('all');
  const [adding, setAdding] = useState<Lead | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={4} />;

  const s = fmt.settings;
  const counts = Object.fromEntries(LEAD_STAGES.map(st => [st, data.filter(l => l.stage === st).length])) as Record<LeadStage, number>;
  const list = show === 'all' ? data : data.filter(l => l.stage === show);
  const when = (at: number) => new Intl.DateTimeFormat(s.locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: s.timeZone }).format(at);

  async function update(l: Lead, stage: LeadStage, note = notes[l.id] ?? l.note) {
    try { await api('leads.update', { id: l.id, stage, note }); toast(t('common.saved')); reload(); }
    catch (e) { toast(e instanceof ApiError ? t(e.code, e.vars) : t('common.error')); }
  }
  async function remove(l: Lead) {
    if (!window.confirm(t('leads.deleteAsk'))) return;
    try { await api('leads.delete', { id: l.id }); reload(); } catch (e) { toast(e instanceof ApiError ? t(e.code, e.vars) : t('common.error')); }
  }

  return (
    <div className="stack">
      <p className="muted">{t('leads.help')}</p>
      <Chips label={t('nav.leads')} value={[show]} onChange={v => v[0] && setShow(v[0])}
        options={[{ value: 'all' as const, label: `${t('common.all')} (${data.length})` }, ...LEAD_STAGES.map(st => ({ value: st, label: `${t(`leads.stage.${st}`)} (${counts[st]})` }))]} />
      {list.length === 0 ? <Empty text={t('leads.none')} /> : (
        <ul className="leads">
          {list.map(l => {
            const phone = toE164(l.phone, s.phoneCode);
            const wa = `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(t('leads.waText', { name: l.name, gym: s.name }))}`;
            const note = notes[l.id] ?? l.note;
            return (
              <li key={l.id} className={`card lead st-${l.stage}`}>
                <div className="row">
                  <b className="grow">{l.name}</b>
                  <span className="pill">{t(`leads.stage.${l.stage}`)}</span>
                  <small className="muted">{when(l.createdAt)}</small>
                </div>
                <p className="mono" dir="ltr">{l.phone}{l.email ? ` · ${l.email}` : ''}</p>
                {l.interest && <p>{t('leads.interest', { x: l.interest })}</p>}
                {l.message && <p className="quote">{l.message}</p>}
                <div className="row">
                  {phone && <a className="btn primary sm" href={wa} target="_blank" rel="noopener">{t('leads.whatsapp')}</a>}
                  {phone && <a className="btn ghost sm" href={`tel:${phone}`}>{t('leads.call')}</a>}
                  {auth.can('members.edit') && l.stage !== 'joined' && <button type="button" className="btn ghost sm" onClick={() => setAdding(l)}>+ {t('leads.makeMember')}</button>}
                </div>
                <Chips label={t('nav.leads')} value={[l.stage]} onChange={v => v[0] && v[0] !== l.stage && void update(l, v[0])}
                  options={LEAD_STAGES.map(st => ({ value: st, label: t(`leads.stage.${st}`) }))} />
                <div className="row">
                  <input className="grow" aria-label={t('leads.note')} placeholder={t('leads.note')} value={note} maxLength={500} onChange={e => setNotes(n => ({ ...n, [l.id]: e.target.value }))} />
                  {note !== l.note && <button type="button" className="btn ghost sm" onClick={() => void update(l, l.stage, note)}>{t('common.save')}</button>}
                  <button type="button" className="btn ghost sm" onClick={() => void remove(l)}>{t('leads.delete')}</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {adding && (
        <MemberForm initial={{ name: adding.name, phone: adding.phone, email: adding.email, source: 'website', note: [adding.interest, adding.message].filter(Boolean).join(' — ') }}
          onClose={() => setAdding(null)}
          onSaved={(m, pay) => { const l = adding; setAdding(null); void api('leads.update', { id: l.id, stage: 'joined', note: l.note }).catch(() => undefined); nav(`/members/${m.id}${pay ? '?pay=1' : ''}`); }} />
      )}
    </div>
  );
}
