/** Left sidebar (drawer on phones) + top bar. Menu items appear only when the role allows them. */
import type { Permission } from '@gym/shared';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth, useSession } from './auth';
import { useT } from './i18n';
import { ErrorBoundary } from './ui';

export interface NavItem { to: string; key: string; icon: string; perm?: Permission }
export const NAV: NavItem[] = [
  { to: '/', key: 'nav.dashboard', icon: '🏠' },
  { to: '/members', key: 'nav.members', icon: '🏋️', perm: 'members.view' },
  { to: '/attendance', key: 'nav.attendance', icon: '📅', perm: 'checkin.use' },
  { to: '/payments', key: 'nav.payments', icon: '💵', perm: 'reports.view' },
  { to: '/dues', key: 'nav.dues', icon: '⏳', perm: 'payments.record' },
  { to: '/verify', key: 'nav.verify', icon: '✅', perm: 'payments.verify' },
  { to: '/alerts', key: 'nav.alerts', icon: '🚨', perm: 'members.view' },
  { to: '/leads', key: 'nav.leads', icon: '📩', perm: 'leads.manage' },
  { to: '/plans', key: 'nav.plans', icon: '🏷️', perm: 'plans.manage' },
  { to: '/settings/website', key: 'nav.website', icon: '🌐', perm: 'settings.edit' },
  { to: '/settings/gym', key: 'nav.gym', icon: '⚙️', perm: 'settings.view' },
  { to: '/settings/checkin', key: 'nav.gateScreen', icon: '📷', perm: 'settings.edit' },
  { to: '/settings/desks', key: 'nav.desks', icon: '🖥️', perm: 'settings.edit' },
  { to: '/settings/branches', key: 'nav.branches', icon: '📍', perm: 'settings.view' },
  { to: '/settings/staff', key: 'nav.staff', icon: '👥', perm: 'staff.view' },
  { to: '/audit', key: 'nav.audit', icon: '🧾', perm: 'audit.view' },
  { to: '/profile', key: 'nav.profile', icon: '🙂' }
];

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
  const title = t((items.find(n => (n.to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(n.to))) ?? NAV[0]!).key);
  return (
    <div className={`shell${open ? ' menu-open' : ''}`}>
      <a className="skip" href="#main">Skip to content</a>
      <aside className="side" aria-label={t('nav.menu')}>
        <div className="brand">{settings.name}{auth.desk && <small className="desk-tag">{t(`desk.${auth.desk}`)}</small>}</div>
        <nav>
          {items.map(n => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'}><i aria-hidden="true">{n.icon}</i><span>{t(n.key)}</span></NavLink>
          ))}
          {!auth.desk && auth.can('settings.edit') && <a href="/admin" className="classic"><i aria-hidden="true">💪</i><span>{t('nav.classic')}</span></a>}
        </nav>
        <div className="sfoot">
          <div className="who"><b>{user.name}</b><small>{t(`role.${user.role}`)}</small></div>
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
