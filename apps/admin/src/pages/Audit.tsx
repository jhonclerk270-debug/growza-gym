/** Read-only list of important changes, filtered by day range, type and person. */
import { addDays, type AuditEntry, dayIn, formatDateTime } from '@gym/shared';
import { useState } from 'react';
import { api } from '../api';
import { useSession } from '../auth';
import { useT } from '../i18n';
import { Empty, Field, LoadError, Skeleton, useLoad } from '../ui';

const TYPES = ['auth', 'settings', 'branch', 'staff'];
const show = (v: unknown) => (v === undefined || v === null || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export function AuditPage() {
  const t = useT(), { settings } = useSession();
  const today = dayIn(settings.timeZone);
  const [from, setFrom] = useState(addDays(today, -7));
  const [to, setTo] = useState(today);
  const [type, setType] = useState('');
  const [uid, setUid] = useState('');
  const { data, error, reload } = useLoad(() => api('audit.list', { from, to, type }).then(r => r.entries), [from, to, type]);
  const people = [...new Map((data ?? []).map(e => [e.uid, e.name])).entries()];
  const rows = (data ?? []).filter(e => !uid || e.uid === uid);

  return (
    <div className="stack">
      <p className="muted">{t('audit.help')}</p>
      <div className="filters">
        <Field label={t('audit.from')}>{id => <input id={id} type="date" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} />}</Field>
        <Field label={t('audit.to')}>{id => <input id={id} type="date" value={to} min={from} max={today} onChange={e => e.target.value && setTo(e.target.value)} />}</Field>
        <Field label={t('audit.filterAction')}>{id => <select id={id} value={type} onChange={e => setType(e.target.value)}>
          <option value="">{t('common.all')}</option>{TYPES.map(x => <option key={x} value={x}>{x}</option>)}
        </select>}</Field>
        <Field label={t('audit.filterPerson')}>{id => <select id={id} value={uid} onChange={e => setUid(e.target.value)}>
          <option value="">{t('common.all')}</option>{people.map(([id2, n]) => <option key={id2} value={id2}>{n}</option>)}
        </select>}</Field>
      </div>
      {error ? <LoadError error={error} retry={reload} /> : !data ? <Skeleton /> : rows.length === 0 ? <Empty text={t('common.none')} /> : (
        <div className="tablewrap">
          <table>
            <thead><tr><th scope="col">{t('audit.when')}</th><th scope="col">{t('audit.who')}</th><th scope="col">{t('audit.what')}</th></tr></thead>
            <tbody>{rows.map(e => <Row key={e.id} e={e} when={formatDateTime(e.at, settings)} roleText={e.role === 'system' ? 'system' : t(`role.${e.role}`)} changesLabel={t('audit.changes')} />)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Row({ e, when, roleText, changesLabel }: { e: AuditEntry; when: string; roleText: string; changesLabel: string }) {
  const ch = e.changes ? Object.entries(e.changes) : [];
  return (
    <tr>
      <td className="nowrap" dir="ltr">{when}</td>
      <td>{e.name}<small className="muted block">{roleText}</small></td>
      <td>
        <code className="tag">{e.action}</code> {e.summary}
        {ch.length > 0 && <details><summary>{changesLabel} ({ch.length})</summary>
          <ul className="changes">{ch.map(([k, [a, b]]) => <li key={k}><b>{k}</b>: <s>{show(a)}</s> → {show(b)}</li>)}</ul>
        </details>}
      </td>
    </tr>
  );
}
