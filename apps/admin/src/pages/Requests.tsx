/** Phase 3C: what members asked for in the member app (approve / not accept), and who has the app. */
import { type AppRow, type MemberRequest, REQUEST_FIELDS, requestRejectSchema } from '@gym/shared';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { useForm } from '../form';
import { useAgo, useFmt, useToday } from '../gym';
import { useT } from '../i18n';
import { REQUESTS_CHANGED } from '../Layout';
import { Chips, Empty, LoadError, Modal, Skeleton, TextField, useErrorText, useLoad, useToast } from '../ui';

export function RequestsPage() {
  const t = useT(), auth = useAuth();
  const [tab, setTab] = useState<'requests' | 'apps'>('requests');
  // The counter answers requests; logins for the app stay in the owner's admin.
  if (auth.desk) return <Requests />;
  return (
    <div className="stack">
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'requests'} onClick={() => setTab('requests')}>{t('req.tabRequests')}</button>
        <button type="button" role="tab" aria-selected={tab === 'apps'} onClick={() => setTab('apps')}>{t('req.tabApps')}</button>
      </div>
      {tab === 'requests' ? <Requests /> : <Apps />}
    </div>
  );
}

function What({ r }: { r: MemberRequest }) {
  const t = useT(), fmt = useFmt(), today = useToday();
  if (r.kind === 'freeze') {
    return (
      <>
        <small className="block">{t('req.freezeLine', { days: r.days, from: fmt.day(r.from) })}{r.note ? ` · ${r.note}` : ''}</small>
        {r.status === 'pending' && r.from < today && <small className="block bad">{t('req.late')}</small>}
      </>
    );
  }
  return (
    <dl className="reqchanges sm">
      {REQUEST_FIELDS.filter(k => r.changes[k] !== undefined).map(k => (
        <div key={k}><dt>{t(`mf.${k}`)}:</dt><dd>{r.before[k] ? <><del>{r.before[k]}</del> → </> : null}<b>{r.changes[k] || t('req.empty')}</b></dd></div>
      ))}
    </dl>
  );
}

function Requests() {
  const t = useT(), toast = useToast(), errText = useErrorText(), today = useToday(), ago = useAgo();
  const { data, error, reload } = useLoad(() => api('requests.list'));
  const [busy, setBusy] = useState(''), [rejecting, setRejecting] = useState<MemberRequest | null>(null);
  const changed = () => { reload(); window.dispatchEvent(new Event(REQUESTS_CHANGED)); };
  async function approve(r: MemberRequest) {
    setBusy(r.id);
    try { await api('requests.approve', { id: r.id }); toast(t('verify.approved')); } catch (e) { toast(errText(e).text, 'bad'); } finally { setBusy(''); changed(); }
  }
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={3} />;
  return (
    <div className="stack">
      <p className="muted">{t('req.help')}</p>
      {data.pending.length === 0 ? <Empty text={t('req.none')} /> : (
        <ul className="list">{data.pending.map(r => (
          <li key={r.id}>
            <div className="grow">
              <Link to={`/members/${r.memberId}`}><b>{r.name}</b></Link> {r.code && <span className="tag">{r.code}</span>} · {t(`req.${r.kind}`)} <small className="muted">{ago(r.at, today)}</small>
              <What r={r} />
            </div>
            <button type="button" className="btn ghost sm" disabled={busy === r.id} onClick={() => setRejecting(r)}>{t('verify.reject')}</button>
            <button type="button" className="btn primary sm" disabled={busy === r.id} onClick={() => void approve(r)}>{t('verify.approve')}</button>
          </li>
        ))}</ul>
      )}
      {data.done.length > 0 && (
        <details>
          <summary>{t('req.done')} ({data.done.length})</summary>
          <ul className="list">{data.done.map(r => (
            <li key={r.id}>
              <div className="grow">
                <Link to={`/members/${r.memberId}`}><b>{r.name}</b></Link> · {t(`req.${r.kind}`)} <span className={`pill tone-${r.status === 'approved' ? 'ok' : 'bad'}`}>{t(`req.st.${r.status}`)}</span>
                <What r={r} />
                <small className="block muted">{r.decidedByName} · {ago(r.decidedAt, today)}{r.reason ? ` · ${r.reason}` : ''}</small>
              </div>
            </li>
          ))}</ul>
        </details>
      )}
      {rejecting && <RejectDialog r={rejecting} onClose={() => setRejecting(null)} onDone={() => { setRejecting(null); toast(t('verify.rejected')); changed(); }} />}
    </div>
  );
}

function RejectDialog({ r, onClose, onDone }: { r: MemberRequest; onClose(): void; onDone(): void }) {
  const t = useT(), f = useForm({ id: r.id, reason: '' });
  const [err, setErr] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(requestRejectSchema); if (!v) return;
    setErr(await f.submit(async () => { await api('requests.reject', v); onDone(); }));
  }
  return (
    <Modal title={`${t('verify.reject')} · ${r.name}`} onClose={onClose}>
      <form className="stack" noValidate onSubmit={e => void save(e)}>
        <TextField form={f.form} set={f.set} errors={f.errors} name="reason" label={t('verify.rejectReason')} maxLength={300} autoFocus />
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end"><button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button><button className="btn danger" disabled={f.busy}>{t('verify.reject')}</button></div>
      </form>
    </Modal>
  );
}

type State = AppRow['state'];
const STATES: State[] = ['using', 'invited', 'none'];
const TONE: Record<State, string> = { using: 'ok', invited: 'warn', none: 'mute' };
const PAGE = 50;

function Apps() {
  const t = useT(), toast = useToast(), errText = useErrorText(), today = useToday(), ago = useAgo(), auth = useAuth();
  const { data, error, reload } = useLoad(() => api('members.apps').then(r => r.rows));
  const [show, setShow] = useState<State | 'all'>('all'), [q, setQ] = useState(''), [busy, setBusy] = useState(''), [max, setMax] = useState(PAGE);
  async function invite(r: AppRow) {
    setBusy(r.id);
    try { await api('members.appInvite', { id: r.id }); toast(t('mapp.sent', { email: r.email })); reload(); } catch (e) { toast(errText(e).text, 'bad'); } finally { setBusy(''); }
  }
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={5} />;
  const count = (s: State) => data.filter(r => r.state === s).length;
  const find = q.trim().toLowerCase();
  const rows = data.filter(r => (show === 'all' || r.state === show) && (!find || `${r.name} ${r.code} ${r.email}`.toLowerCase().includes(find)));
  return (
    <div className="stack">
      <p className="muted">{t('req.appHelp', { using: count('using'), all: data.length })}</p>
      <Chips label={t('req.tabApps')} value={[show]} onChange={v => { setShow(v[0] ?? 'all'); setMax(PAGE); }}
        options={[{ value: 'all' as State | 'all', label: `${t('common.all')} (${data.length})` }, ...STATES.map(s => ({ value: s as State | 'all', label: `${t(`req.app.${s}`)} (${count(s)})` }))]} />
      <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={t('common.search')} aria-label={t('common.search')} />
      {rows.length === 0 ? <Empty text={t('common.none')} /> : (
        <ul className="list">{rows.slice(0, max).map(r => (
          <li key={r.id}>
            <div className="grow">
              <Link to={`/members/${r.id}`}><b>{r.name}</b></Link> {r.code && <span className="tag">{r.code}</span>} <span className={`pill tone-${TONE[r.state]}`}>{t(`req.app.${r.state}`)}</span>
              <small className="block muted">{r.email || t('req.noEmail')}{r.state === 'using' ? ` · ${t('mapp.lastIn', { when: ago(r.lastLoginAt, today) })}` : ''}</small>
            </div>
            {auth.can('members.edit') && r.email && r.state !== 'using' && (
              <button type="button" className="btn ghost sm" disabled={busy === r.id} onClick={() => void invite(r)}>{t(r.state === 'none' ? 'mapp.invite' : 'mapp.resend')}</button>
            )}
          </li>
        ))}</ul>
      )}
      {rows.length > max && <button type="button" className="btn ghost" onClick={() => setMax(m => m + PAGE)}>{t('common.more')}</button>}
    </div>
  );
}
