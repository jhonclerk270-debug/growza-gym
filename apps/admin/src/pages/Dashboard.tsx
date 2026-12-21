/** Home: owner/manager see the business at a glance; other roles get their shortcuts. */
import { type Dashboard, formatDateTime, type MemberRow } from '@gym/shared';
import { type ReactNode, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth, useSession } from '../auth';
import { StatusPill, useFmt } from '../gym';
import { useT } from '../i18n';
import { useNavItems } from '../Layout';
import { LoadError, Skeleton, useLoad, useReloadOnReturn } from '../ui';
import { BackupReminder } from './Backup';
import { Bars, Columns, Heat, Pairs } from './Charts';
import { Icon } from '../icons';

export function DashboardPage() {
  const t = useT(), auth = useAuth(), { user, settings, branches } = useSession();
  const open = branches.filter(b => b.active), nav = useNavItems();
  return (
    <div className="stack">
      <section className="card">
        <h2>{t('dash.welcome', { name: user.name })}</h2>
        <p className="muted">{t(`role.${user.role}`)} · {open.map(b => b.name).join(', ')}</p>
        {user.lastLoginAt ? <p className="muted sm">{formatDateTime(user.lastLoginAt, settings)}</p> : null}
      </section>
      {!auth.desk && auth.can('settings.edit') && <BackupReminder />}
      {auth.can('reports.view') ? <Business /> : (
        <section className="tiles">
          {nav.filter(n => n.to !== '/').map(n => (
            <Link key={n.to} to={n.to} className="tile"><Icon name={n.icon} size={22} /><span>{t(n.key)}</span></Link>
          ))}
        </section>
      )}
      {!auth.desk && <p className="muted sm">{t('dash.phaseNote')} <a href="/admin">{t('dash.openClassic')}</a> · <a href="/checkin" target="_blank" rel="noopener">{t('nav.gateScreen')}</a></p>}
    </div>
  );
}

function Business() {
  const t = useT(), fmt = useFmt(), { branches, user } = useSession();
  const [branchId, setBranchId] = useState('');
  const [fresh, setFresh] = useState(0);
  const { data, error, reload } = useLoad(() => api('dash.summary', { branchId: branchId || undefined, fresh: fresh > 0 }).then(r => r.dash), [branchId, fresh]);
  useReloadOnReturn(reload);
  const mine = branches.filter(b => b.active && (user.role === 'owner' || user.branchIds.length === 0 || user.branchIds.includes(b.id)));
  return (
    <>
      <div className="row">
        {mine.length > 1 && (
          <select aria-label={t('nav.branches')} value={branchId} onChange={e => setBranchId(e.target.value)}>
            <option value="">{t('dash.allBranches')}</option>
            {mine.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
        <span className="grow" />
        <button type="button" className="btn ghost sm" onClick={() => setFresh(n => n + 1)}>↻ {t('dash.refresh')}</button>
      </div>
      {error ? <LoadError error={error} retry={reload} /> : !data ? <Skeleton rows={6} /> : <Board d={data} fmt={fmt} />}
    </>
  );
}

function Board({ d, fmt }: { d: Dashboard; fmt: ReturnType<typeof useFmt> }) {
  const t = useT();
  const locale = fmt.settings.locale || undefined;
  const monthName = useMemo(() => {
    const f = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' });
    return (m: string) => f.format(new Date(`${m}-01T00:00:00Z`));
  }, [locale]);
  const compact = useMemo(() => {
    const f = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
    return (n: number) => f.format(n);
  }, [locale]);
  const days = Array.from({ length: 7 }, (_, i) => t(`wd.${i}`));
  const c = d.counts;
  return (
    <>
      {d.money && (
        <section className="kpis">
          <Kpi label={t('dash.todayCollection')} value={fmt.money(d.money.todayTotal)} to="/payments" />
          <Kpi label={t('dash.monthRevenue')} value={fmt.money(d.money.monthTotal)} to="/payments" />
          <Kpi label={t('dash.dues')} value={fmt.money(d.money.duesTotal)} to="/dues" tone={d.money.duesTotal > 0 ? 'warn' : ''} />
          <Kpi label={t('dash.pending')} value={String(d.money.pendingCount)} to="/verify" tone={d.money.pendingCount > 0 ? 'warn' : ''} />
        </section>
      )}
      <section className="kpis">
        <Kpi label={t('dash.active')} value={String(c.active)} to="/members" />
        <Kpi label={t('dash.newJoins')} value={String(c.newThisMonth)} to="/members" />
        <Kpi label={t('dash.expired')} value={String(c.expired)} to="/members" tone={c.expired > 0 ? 'bad' : ''} />
        <Kpi label={t('dash.frozen')} value={String(c.frozen)} to="/members" />
        <Kpi label={t('dash.checkins')} value={String(c.checkinsToday)} />
        <Kpi label={t('dash.inside')} value={String(c.inside)} />
      </section>

      <div className="charts viz">
        {d.money && (
          <Columns title={t('dash.revenue12')} head={[t('dash.month'), t('dash.amount')]} fmt={fmt.money} axisFmt={compact}
            data={d.money.months.map(m => ({ label: monthName(m.month), value: m.total }))} />
        )}
        <Pairs title={t('dash.joinLost')} head={t('dash.month')} names={[t('dash.joined'), t('dash.lost')]}
          data={d.joins.map(j => ({ label: monthName(j.month), a: j.joined, b: j.lost }))} />
        {d.money && d.money.byMethod.length > 0 && (
          <Bars title={t('dash.byMethod')} fmt={fmt.money} data={d.money.byMethod.map(m => ({ label: fmt.method(m.method), value: m.total }))} />
        )}
        <Heat title={t('dash.heat')} data={d.heat} days={days} low={t('dash.heatLess')} high={t('dash.heatMore')} head={[t('gate.day'), t('dash.hour'), t('dash.count')]} />
      </div>

      <div className="charts">
        <People title={t('dash.expiring')} rows={d.expiring} side={m => <StatusPill status={m.status} />} />
        <section className="card">
          <h3>{t('dash.duesList')}</h3>
          {d.dues.length === 0 ? <p className="muted">{t('dash.noData')}</p> : (
            <ul className="mini">{d.dues.slice(0, 8).map(r => (
              <li key={`${r.memberId}-${r.kind}`}><Link to={`/members/${r.memberId}`}>{r.name}</Link><b className={r.bucket === '30+' ? 'bad' : ''}>{fmt.money(r.amount)}</b></li>
            ))}</ul>
          )}
          {d.dues.length > 8 && <Link to="/dues" className="sm">{t('nav.dues')} <span className="flip">→</span></Link>}
        </section>
        <People title={t('dash.atRisk')} rows={d.gayab} side={m => <small className="muted">{m.lastIn ? t('dash.atRiskDays', { n: Math.max(0, Math.round((Date.now() - m.lastIn) / 86_400_000)) }) : t('members.never')}</small>} />
        {d.birthdays.length > 0 && <People title={t('dash.birthdays')} rows={d.birthdays} side={() => '🎂'} />}
        <section className="card">
          <h3>{t('dash.alerts')}</h3>
          {d.alerts.length === 0 ? <p className="muted">{t('dash.noData')}</p> : (
            <ul className="mini">{d.alerts.slice(0, 6).map(a => (
              <li key={a.id}><Link to={`/members/${a.memberId}`}>{a.name}</Link><small className="muted">{t(a.color === 'red' ? 'alerts.stopped' : 'alerts.cameIn')}</small></li>
            ))}</ul>
          )}
          <Link to="/alerts" className="sm">{t('nav.alerts')} <span className="flip">→</span></Link>
        </section>
      </div>
    </>
  );
}

function Kpi({ label, value, to, tone = '' }: { label: string; value: string; to?: string; tone?: string }) {
  const inner = <><small>{label}</small><b className={tone}>{value}</b></>;
  return to ? <Link className="kpi" to={to}>{inner}</Link> : <div className="kpi">{inner}</div>;
}

function People({ title, rows, side }: { title: string; rows: MemberRow[]; side(m: MemberRow): ReactNode }) {
  const t = useT();
  return (
    <section className="card">
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="muted">{t('dash.noData')}</p> : (
        <ul className="mini">{rows.slice(0, 8).map(m => <li key={m.id}><Link to={`/members/${m.id}`}>{m.name}</Link>{side(m)}</li>)}</ul>
      )}
    </section>
  );
}
