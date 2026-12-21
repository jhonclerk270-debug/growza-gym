/** Owner: download everything as one file, and the dashboard's reminder to do it. */
import { BACKUP_DAYS, BACKUP_REMIND_DAYS, formatDateTime } from '@gym/shared';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useSession } from '../auth';
import { downloadBackup } from '../backup';
import { useToday } from '../gym';
import { useT } from '../i18n';
import { LoadError, Skeleton, useErrorText, useLoad, useToast } from '../ui';

const isOld = (at: number) => Date.now() - at > BACKUP_REMIND_DAYS * 864e5;

export function BackupPage() {
  const t = useT(), toast = useToast(), errText = useErrorText(), today = useToday(), { settings } = useSession();
  const { data, error, reload, setData } = useLoad(() => api('backup.info'));
  const [full, setFull] = useState(false), [busy, setBusy] = useState(false), [n, setN] = useState(0), [err, setErr] = useState('');
  async function run() {
    setBusy(true); setErr(''); setN(0);
    try { setData({ last: await downloadBackup(settings.name, today, full, setN) }); toast(t('bk.done')); }
    catch (e) { setErr(`${t('bk.failed')} ${errText(e).text}`); } finally { setBusy(false); }
  }
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={3} />;
  return (
    <div className="stack">
      <section className="card stack">
        <h2>{t('bk.title')}</h2>
        <p>{t('bk.help')}</p>
        <p className={`banner ${data.last && !isOld(data.last.at) ? 'ok' : 'warn'}`}>{data.last ? t('bk.last', { date: formatDateTime(data.last.at, settings), n: data.last.docs }) : t('bk.never')}</p>
        <label className="check"><input type="checkbox" checked={full} disabled={busy} onChange={e => setFull(e.target.checked)} />{t('bk.full', { n: BACKUP_DAYS })}</label>
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row"><button type="button" className="btn primary" disabled={busy} onClick={() => void run()}>{busy ? t('bk.busy', { n }) : t('bk.download')}</button></div>
      </section>
      <section className="card stack">
        <h2>{t('bk.keepTitle')}</h2>
        <ul><li>{t('bk.keep1')}</li><li>{t('bk.keep2')}</li><li>{t('bk.keep3')}</li></ul>
      </section>
    </div>
  );
}

/** On the owner's dashboard when the last backup is missing or old. */
export function BackupReminder() {
  const t = useT(), { data } = useLoad(() => api('backup.info'));
  if (!data || (data.last && !isOld(data.last.at))) return null;
  return <p className="banner warn">{data.last ? t('bk.remind', { n: Math.floor((Date.now() - data.last.at) / 864e5) }) : t('bk.never')} <Link to="/settings/backup">{t('bk.download')}</Link></p>;
}
