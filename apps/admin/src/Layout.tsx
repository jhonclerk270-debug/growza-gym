/** Left sidebar (drawer on phones) + top bar. Menu items appear only when the role allows them. */
import type { Permission } from '@gym/shared';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth, useSession } from './auth';
import { useT } from './i18n';
import { ErrorBoundary } from './ui';

/** Sidebar sections. 'me' is not in the sidebar (My profile sits under the name at the bottom). */
export type NavGroup = 'top' | 'people' | 'money' | 'setup' | 'team' | 'me';
export interface NavItem { to: string; key: string; icon: string; group: NavGroup; perm?: Permission }
export const NAV: NavItem[] = [
  { to: '/', key: 'nav.dashboard', icon: '🏠', group: 'top' },
  { to: '/members', key: 'nav.members', icon: '🏋️', group: 'people', perm: 'members.view' },
  { to: '/attendance', key: 'nav.attendance', icon: '📅', group: 'people', perm: 'checkin.use' },
  { to: '/leads', key: 'nav.leads', icon: '📩', group: 'people', perm: 'leads.manage' },
  { to: '/payments', key: 'nav.payments', icon: '💵', group: 'money', perm: 'reports.view' },
  { to: '/dues', key: 'nav.dues', icon: '⏳', group: 'money', perm: 'payments.record' },
  { to: '/verify', key: 'nav.verify', icon: '✅', group: 'money', perm: 'payments.verify' },
  { to: '/alerts', key: 'nav.alerts', icon: '🚨', group: 'money', perm: 'members.view' },
  { to: '/plans', key: 'nav.plans', icon: '🏷️', group: 'setup', perm: 'plans.manage' },
  { to: '/settings/website', key: 'nav.website', icon: '🌐', group: 'setup', perm: 'settings.edit' },
  { to: '/settings/gym', key: 'nav.gym', icon: '⚙️', group: 'setup', perm: 'settings.view' },
  { to: '/settings/branches', key: 'nav.branches', icon: '📍', group: 'setup', perm: 'settings.view' },
  { to: '/settings/staff', key: 'nav.staff', icon: '👥', group: 'team', perm: 'staff.view' },
  { to: '/settings/desks', key: 'nav.desks', icon: '🖥️', group: 'team', perm: 'settings.edit' },
  { to: '/settings/checkin', key: 'nav.gateScreen', icon: '📷', group: 'team', perm: 'settings.edit' },
  { to: '/audit', key: 'nav.audit', icon: '🧾', group: 'team', perm: 'audit.view' },
  { to: '/profile', key: 'nav.profile', icon: '🙂', group: 'me' }
];
const GROUPS: { id: NavGroup; key: string }[] = [
  { id: 'top', key: '' }, { id: 'people', key: 'nav.gPeople' }, { id: 'money', key: 'nav.gMoney' }, { id: 'setup', key: 'nav.gSetup' }, { id: 'team', key: 'nav.gTeam' }
];
const LS_CLOSED = 'gym.nav.closed';
const isHere = (to: string, path: string) => (to === '/' ? path === '/' : path.startsWith(to));

/** Pages a staff screen may show (its person's role narrows this further). The rest stays in the owner's admin. */
const DESK_PAGES = new Set(['/', '/members', '/attendance', '/dues', '/alerts', '/leads']);

/** The menu this person sees here: their role's pages, and on a staff screen only the screen pages. */
export function useNavItems(): NavItem[] {
  const auth = useAuth();
  return NAV.filter(n => (!n.perm || auth.can(n.perm)) && (!auth.desk || DESK_PAGES.has(n.to)));
}

export function Layout() {
  const t = useT(), auth = useAuth(), { user, settings } = useSession();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const items = useNavItems();
  const title = t((items.find(n => isHere(n.to, loc.pathname)) ?? NAV[0]!).key);
  // Closed sections are remembered on this device; the section of the open page always shows.
  const [closed, setClosed] = useState<NavGroup[]>(() => { try { return JSON.parse(localStorage.getItem(LS_CLOSED) ?? '["setup","team"]') as NavGroup[]; } catch { return ['setup', 'team']; } });
  const toggle = (g: NavGroup) => setClosed(c => {
    const next = c.includes(g) ? c.filter(x => x !== g) : [...c, g];
    try { localStorage.setItem(LS_CLOSED, JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
  const showClassic = !auth.desk && auth.can('settings.edit');
  return (
    <div className={`shell${open ? ' menu-open' : ''}`}>
      <a className="skip" href="#main">Skip to content</a>
      <aside className="side" aria-label={t('nav.menu')}>
        <div className="brand">{settings.name}{auth.desk && <small className="desk-tag">{t(`desk.${auth.desk}`)}</small>}</div>
        <nav>
          {GROUPS.map(g => {
            const list = items.filter(n => n.group === g.id);
            if (!list.length && !(g.id === 'team' && showClassic)) return null;
            const links = <>
              {list.map(n => <NavLink key={n.to} to={n.to} end={n.to === '/'}><i aria-hidden="true">{n.icon}</i><span>{t(n.key)}</span></NavLink>)}
              {g.id === 'team' && showClassic && <a href="/admin" className="classic"><i aria-hidden="true">💪</i><span>{t('nav.classic')}</span></a>}
            </>;
            if (!g.key || auth.desk) return <div key={g.id} className="navgroup">{links}</div>;
            const open = !closed.includes(g.id) || list.some(n => isHere(n.to, loc.pathname));
            return (
              <div key={g.id} className="navgroup">
                <button type="button" className="navhead" aria-expanded={open} onClick={() => toggle(g.id)}>
                  <span>{t(g.key)}</span><i aria-hidden="true">{open ? '−' : '+'}</i>
                </button>
                {open && links}
              </div>
            );
          })}
        </nav>
        <div className="sfoot">
          {auth.desk
            ? <div className="who"><b>{user.name}</b><small>{t(`role.${user.role}`)}</small></div>
            : <NavLink to="/profile" className="who"><b>{user.name}</b><small>{t(`role.${user.role}`)} · {t('nav.profile')}</small></NavLink>}
          <button type="button" className="btn ghost sm" onClick={() => void auth.logout()}>{t('auth.logout')}</button>
        </div>
      </aside>
      <button type="button" className="scrim" aria-label={t('common.close')} onClick={() => setOpen(false)} tabIndex={open ? 0 : -1} />
      <div className="content">
        <header className="top">
          <button type="button" className="menubtn" aria-label={t('nav.menu')} aria-expanded={open} onClick={() => setOpen(o => !o)}>☰</button>
          <h1>{title}</h1>
        </header>
        <main id="main" tabIndex={-1}>
          <ErrorBoundary message={t('common.error')} retry={t('common.retry')}><Outlet /></ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
