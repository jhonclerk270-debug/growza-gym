/** Security alerts: an unpaid member scanned or was let in at the check-in screen (last 7 days). */
import { Link } from 'react-router-dom';
import { api } from '../api';
import { StatusPill, useFmt } from '../gym';
import { useT } from '../i18n';
import { Empty, LoadError, Skeleton, useErrorText, useLoad, useToast } from '../ui';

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
              {!a.seen && <span className="pill tone-bad">{t('alerts.new')}</span>} <Link to={`/members/${a.memberId}`}><b>{a.name}</b></Link> <StatusPill status={a.key} />{a.share && <> <span className="pill tone-warn">{t('alerts.shared')}</span></>}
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
