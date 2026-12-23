/** Members table: search, filters, pages, CSV export / import, and numbers for members made by the classic screens. */
import { type ImportRow, type MemberRow, STATUS_KEYS, type StatusKey, type Templates } from '@gym/shared';
import { type ChangeEvent, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth, useSession } from '../auth';
import { downloadCsv, parseCsv, StatusPill, useAgo, useFmt, useGym, useStatusText, useToday } from '../gym';
import { useT } from '../i18n';
import { Chips, Empty, Field, LoadError, Modal, Skeleton, useErrorText, useLoad, useToast } from '../ui';
import { MemberForm } from './MemberForm';

const PAGE = 25;

export function MembersPage() {
  const t = useT(), auth = useAuth(), nav = useNavigate(), toast = useToast(), errText = useErrorText();
  const { branches } = useSession(), gym = useGym(), fmt = useFmt(), stText = useStatusText(), ago = useAgo(), today = useToday();
  const { data, error, reload } = useLoad(() => api('members.list'));
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<(StatusKey | 'all')[]>(['all']);
  const [plan, setPlan] = useState(''), [trainer, setTrainer] = useState(''), [branch, setBranch] = useState(''), [tag, setTag] = useState('');
  const [flags, setFlags] = useState<('dues' | 'expiring' | 'gayab')[]>([]);
  const [page, setPage] = useState(0);
  const [adding, setAdding] = useState(false), [importing, setImporting] = useState(false), [migrating, setMigrating] = useState(false);

  const rows = useMemo(() => {
    const list = data?.members ?? [];
    const needle = q.trim().toLowerCase(), digits = needle.replace(/\D/g, '');
    return list.filter(m =>
      (!needle || m.name.toLowerCase().includes(needle) || m.code.toLowerCase().includes(needle) || (digits.length >= 3 && m.phone.replace(/\D/g, '').includes(digits)) || m.email.includes(needle)) &&
      (status.includes('all') || status.includes(m.status)) &&
      (!plan || m.planId === plan) && (!trainer || m.trainerId === trainer) && (!branch || m.branchId === branch) && (!tag || m.tags.includes(tag)) &&
      (!flags.includes('dues') || m.dueAmount > 0) &&
      (!flags.includes('expiring') || ((m.status === 'soon' || m.status === 'ok') && m.days <= 7)) &&
      (!flags.includes('gayab') || m.gayab)
    ).sort((a, b) => a.name.localeCompare(b.name));
  }, [data, q, status, plan, trainer, branch, tag, flags]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice(Math.min(page, pages - 1) * PAGE, Math.min(page, pages - 1) * PAGE + PAGE);
  const tags = useMemo(() => [...new Set((data?.members ?? []).flatMap(m => m.tags))].sort(), [data]);
  const reset = (fn: () => void) => { fn(); setPage(0); };

  async function migrate() {
    setMigrating(true);
    try {
      let total = 0;
      for (let i = 0; i < 20; i++) { const n = (await api('members.migrate')).updated; total += n; if (!n) break; }
      toast(t('members.assigned', { n: total }));
      reload();
    } catch (e) { toast(errText(e).text, 'bad'); } finally { setMigrating(false); }
  }
  function exportCsv() {
    downloadCsv(`members-${today}.csv`, [
      ['code', 'name', 'phone', 'email', 'plan', 'fee', 'joined', 'dueDate', 'status', 'dues', 'branch', 'tags', 'lastCame', 'visits'],
      ...rows.map(m => [m.code, m.name, m.phone, m.email, gym.planName(m.planId), m.fee, m.joined, m.dueDate, t(`status.${m.status}`), m.dueAmount, m.branchId, m.tags.join(' '), m.lastIn ? new Date(m.lastIn).toISOString().slice(0, 10) : '', m.visits])
    ]);
  }

  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={6} />;
  return (
    <div className="stack">
      {data.needCodes > 0 && auth.can('settings.edit') && (
        <p className="banner warn row">{t('members.needCodes', { n: data.needCodes })}
          <button type="button" className="btn ghost sm" disabled={migrating} onClick={() => void migrate()}>{migrating ? t('common.loading') : t('members.assignCodes')}</button>
        </p>
      )}
      <div className="row">
        <input className="grow search" type="search" value={q} onChange={e => reset(() => setQ(e.target.value))} placeholder={t('members.search')} aria-label={t('common.search')} />
        {auth.can('members.edit') && <button type="button" className="btn primary" onClick={() => setAdding(true)}>+ {t('members.add')}</button>}
        {!auth.desk && auth.can('members.edit') && <button type="button" className="btn ghost" onClick={() => setImporting(true)}>{t('members.import')}</button>}
        {!auth.desk && auth.has('reports') && <button type="button" className="btn ghost" onClick={exportCsv}>{t('common.export')}</button>}
      </div>
      <Chips label={t('members.filterStatus')} value={status} onChange={v => reset(() => setStatus(v.length ? v : ['all']))}
        options={[{ value: 'all', label: t('common.all') }, ...STATUS_KEYS.map(k => ({ value: k, label: t(`status.${k}`) }))]} />
      <div className="filters">
        <Field label={t('members.filterPlan')}>{id => <select id={id} value={plan} onChange={e => reset(() => setPlan(e.target.value))}><option value="">{t('common.all')}</option>{(gym.plans ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Field>
        {gym.trainers.length > 0 && <Field label={t('members.filterTrainer')}>{id => <select id={id} value={trainer} onChange={e => reset(() => setTrainer(e.target.value))}><option value="">{t('common.all')}</option>{gym.trainers.map(x => <option key={x.uid} value={x.uid}>{x.name}</option>)}</select>}</Field>}
        {branches.length > 1 && <Field label={t('members.filterBranch')}>{id => <select id={id} value={branch} onChange={e => reset(() => setBranch(e.target.value))}><option value="">{t('common.all')}</option>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</Field>}
        {tags.length > 0 && <Field label={t('members.filterTag')}>{id => <select id={id} value={tag} onChange={e => reset(() => setTag(e.target.value))}><option value="">{t('common.all')}</option>{tags.map(x => <option key={x} value={x}>{x}</option>)}</select>}</Field>}
      </div>
      <Chips multi label={t('common.more')} value={flags} onChange={v => reset(() => setFlags(v))}
        options={[{ value: 'dues', label: t('members.withDues') }, { value: 'expiring', label: t('members.expiring') }, { value: 'gayab', label: t('members.gayab') }]} />

      <p className="muted sm" aria-live="polite">{t('members.count', { n: rows.length })}</p>
      {shown.length === 0 ? <Empty text={t('members.none')} /> : (
        <div className="tablewrap">
          <table className="members">
            <thead><tr><th>{t('members.colMember')}</th><th>{t('members.colPlan')}</th><th>{t('members.colStatus')}</th><th>{t('members.colDues')}</th><th>{t('members.colLast')}</th></tr></thead>
            <tbody>
              {shown.map((m: MemberRow) => (
                <tr key={m.id} className="click" onClick={() => nav(`/members/${m.id}`)}>
                  <td><a href={`/app/members/${m.id}`} onClick={e => { e.preventDefault(); nav(`/members/${m.id}`); }}><b>{m.name}</b></a><small className="muted">{[m.code, m.phone].filter(Boolean).join(' · ')}</small></td>
                  <td>{gym.planName(m.planId)}</td>
                  <td><StatusPill status={m.status} /><small className="muted">{stText(m.status, m.days, m.dueDate)}</small></td>
                  <td className="num">{m.dueAmount ? <b className="bad">{fmt.money(m.dueAmount)}</b> : '—'}</td>
                  <td>{ago(m.lastIn, today)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <nav className="row pager" aria-label={t('members.page', { page: page + 1, pages })}>
          <button type="button" className="btn ghost sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>{t('members.prev')}</button>
          <span className="muted">{t('members.page', { page: Math.min(page, pages - 1) + 1, pages })}</span>
          <button type="button" className="btn ghost sm" disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)}>{t('members.next')}</button>
        </nav>
      )}
      {adding && <MemberForm onClose={() => setAdding(false)} onSaved={(m, pay) => { setAdding(false); nav(`/members/${m.id}${pay ? '?pay=1' : ''}`); }} />}
      {importing && <ImportDialog templates={data.templates} onClose={() => setImporting(false)} onDone={() => { setImporting(false); reload(); }} />}
    </div>
  );
}

const COLS: (keyof ImportRow | 'plan')[] = ['name', 'phone', 'email', 'plan', 'fee', 'joined', 'dueDate', 'note'];

function ImportDialog({ onClose, onDone }: { templates: Templates; onClose(): void; onDone(): void }) {
  const t = useT(), toast = useToast(), errText = useErrorText(), { branches } = useSession();
  const [rows, setRows] = useState<ImportRow[] | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [branchId, setBranchId] = useState(branches[0]?.id ?? 'main');
  async function read(e: ChangeEvent<HTMLInputElement>) {
    setErr(''); setRows(null);
    const f = e.target.files?.[0]; if (!f) return;
    const grid = parseCsv(await f.text());
    const head = (grid[0] ?? []).map(h => h.trim().toLowerCase().replace(/[\s_]/g, ''));
    const at = (k: string) => head.indexOf(k.toLowerCase());
    if (at('name') < 0) return setErr(t('imp.noName'));
    const body = grid.slice(1);
    if (body.length > 300) return setErr(t('imp.tooMany'));
    setRows(body.map(r => {
      const get = (k: string) => (at(k) >= 0 ? (r[at(k)] ?? '').trim() : '');
      return { name: get('name'), phone: get('phone'), email: get('email'), planId: get('plan') || get('planid'), fee: Number(get('fee')) || 0, joined: get('joined'), dueDate: get('duedate'), note: get('note') };
    }).filter(r => r.name));
  }
  async function run() {
    if (!rows?.length) return;
    setBusy(true);
    try { const r = await api('members.import', { rows, branchId }); toast(t('imp.done', { n: r.count })); onDone(); } catch (e) { setErr(errText(e).text); } finally { setBusy(false); }
  }
  return (
    <Modal title={t('imp.title')} onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn primary" disabled={!rows?.length || busy} onClick={() => void run()}>{busy ? t('common.saving') : t('imp.run', { n: rows?.length ?? 0 })}</button></>}>
      <p className="muted sm">{t('imp.help')}</p>
      <p className="sm"><code>{COLS.join(', ')}</code></p>
      <Field label={t('imp.file')}>{id => <input id={id} type="file" accept=".csv,text/csv" onChange={e => void read(e)} />}</Field>
      {branches.length > 1 && <Field label={t('mf.branch')}>{id => <select id={id} value={branchId} onChange={e => setBranchId(e.target.value)}>{branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</Field>}
      {rows && <p className="banner ok">{t('imp.found', { n: rows.length })}</p>}
      {err && <p className="banner bad" role="alert">{err}</p>}
    </Modal>
  );
}
