/** Left sidebar (drawer on phones) + top bar. Menu items appear only when the role allows them. */
import type { GymFeature, Permission } from '@gym/shared';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { AlertWatch } from './AlertWatch';
import { api } from './api';
import { useAuth, useSession } from './auth';
import { usePrefs, useT } from './i18n';
import { Icon, type IconName } from './icons';
import { ErrorBoundary } from './ui';

/** Sidebar sections. 'me' is not in the sidebar (My profile sits under the name at the bottom). */
export type NavGroup = 'top' | 'people' | 'money' | 'setup' | 'team' | 'me';
export interface NavItem { to: string; key: string; icon: IconName; group: NavGroup; perm?: Permission; /** Growza package feature: shown with a lock when not in the package */ feature?: GymFeature }
export const NAV: NavItem[] = [
  { to: '/', key: 'nav.dashboard', icon: 'home', group: 'top' },
  { to: '/members', key: 'nav.members', icon: 'members', group: 'people', perm: 'members.view' },
  { to: '/attendance', key: 'nav.attendance', icon: 'calendar', group: 'people', perm: 'checkin.use', feature: 'attendance' },
  { to: '/leads', key: 'nav.leads', icon: 'inbox', group: 'people', perm: 'leads.manage', feature: 'leads' },
  { to: '/requests', key: 'nav.requests', icon: 'phone', group: 'people', perm: 'members.edit', feature: 'memberApp' },
  { to: '/payments', key: 'nav.payments', icon: 'wallet', group: 'money', perm: 'reports.view', feature: 'reports' },
  { to: '/dues', key: 'nav.dues', icon: 'clock', group: 'money', perm: 'payments.record' },
  { to: '/verify', key: 'nav.verify', icon: 'check', group: 'money', perm: 'payments.verify' },
  { to: '/alerts', key: 'nav.alerts', icon: 'bell', group: 'money', perm: 'members.view' },
  { to: '/plans', key: 'nav.plans', icon: 'tag', group: 'setup', perm: 'plans.manage' },
  { to: '/settings/website', key: 'nav.website', icon: 'globe', group: 'setup', perm: 'settings.edit', feature: 'website' },
  { to: '/settings/gym', key: 'nav.gym', icon: 'settings', group: 'setup', perm: 'settings.view' },
  { to: '/settings/branches', key: 'nav.branches', icon: 'pin', group: 'setup', perm: 'settings.view' },
  { to: '/settings/backup', key: 'nav.backup', icon: 'download', group: 'setup', perm: 'settings.edit' },
  { to: '/settings/staff', key: 'nav.staff', icon: 'team', group: 'team', perm: 'staff.view' },
  { to: '/settings/desks', key: 'nav.desks', icon: 'monitor', group: 'team', perm: 'settings.edit', feature: 'counter' },
  { to: '/settings/checkin', key: 'nav.gateScreen', icon: 'scan', group: 'team', perm: 'settings.edit' },
  { to: '/audit', key: 'nav.audit', icon: 'file', group: 'team', perm: 'audit.view', feature: 'auditLog' },
  { to: '/profile', key: 'nav.profile', icon: 'user', group: 'me' }
];
const GROUPS: { id: NavGroup; key: string }[] = [
  { id: 'top', key: '' }, { id: 'people', key: 'nav.gPeople' }, { id: 'money', key: 'nav.gMoney' }, { id: 'setup', key: 'nav.gSetup' }, { id: 'team', key: 'nav.gTeam' }
];
const LS_CLOSED = 'gym.nav.closed';
const isHere = (to: string, path: string) => (to === '/' ? path === '/' : path.startsWith(to));

/** Pages a staff screen may show (its person's role narrows this further). The rest stays in the owner's admin. */
const DESK_PAGES = new Set(['/', '/members', '/attendance', '/dues', '/alerts', '/leads', '/requests']);

/** The menu this person sees here: their role's pages, and on a staff screen only the screen pages. */
export function useNavItems(): NavItem[] {
  const auth = useAuth();
  return NAV.filter(n => (!n.perm || auth.can(n.perm)) && (!auth.desk || DESK_PAGES.has(n.to)));
}

/** Fired by the Requests page after an answer, so the menu number follows. */
export const REQUESTS_CHANGED = 'gym:requests';
/** Member app requests waiting for an answer: read at start, every 5 minutes while visible, and after each answer. */
function useWaitingRequests(on: boolean) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const get = () => { if (document.visibilityState === 'visible') void api('requests.count').then(r => { if (live) setN(r.n); }, () => undefined); };
    get();
    const timer = window.setInterval(get, 300_000);
    window.addEventListener(REQUESTS_CHANGED, get);
    return () => { live = false; window.clearInterval(timer); window.removeEventListener(REQUESTS_CHANGED, get); };
  }, [on]);
  return n;
}

export function Layout() {
  const t = useT(), auth = useAuth(), session = useSession(), { user, settings } = session;
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const items = useNavItems();
  const waiting = useWaitingRequests(auth.can('members.edit') && auth.has('memberApp'));
  const title = t((items.find(n => isHere(n.to, loc.pathname)) ?? NAV[0]!).key);
  // Closed sections are remembered on this device; the section of the open page always shows.
  const [closed, setClosed] = useState<NavGroup[]>(() => { try { return JSON.parse(localStorage.getItem(LS_CLOSED) ?? '["setup","team"]') as NavGroup[]; } catch { return ['setup', 'team']; } });
  const toggle = (g: NavGroup) => setClosed(c => {
    const next = c.includes(g) ? c.filter(x => x !== g) : [...c, g];
    try { localStorage.setItem(LS_CLOSED, JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
  const showClassic = !auth.desk && auth.can('settings.edit');
  const prefs = usePrefs();
  // Light/dark: this device at once; on the owner's admin also saved to the profile so other devices follow.
  function flipTheme() {
    const theme = prefs.theme === 'light' ? 'dark' : 'light';
    prefs.setTheme(theme);
    if (!auth.desk) void api('me.update', { name: user.name, phone: user.phone, language: prefs.lang, theme }).then(r => auth.update(x => ({ ...x, user: r.user })), () => undefined);
  }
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
              {list.map(n => <NavLink key={n.to} to={n.to} end={n.to === '/'}><Icon name={n.icon} /><span>{t(n.key)}</span>{n.feature && !auth.has(n.feature) && <span className="navlock" title={t('licence.locked')}>🔒</span>}{n.to === '/requests' && waiting > 0 && <b className="navcount">{waiting}</b>}</NavLink>)}
              {g.id === 'team' && showClassic && <a href="/admin" className="classic"><Icon name="out" /><span>{t('nav.classic')}</span></a>}
            </>;
            if (!g.key || auth.desk) return <div key={g.id} className="navgroup">{links}</div>;
            const open = !closed.includes(g.id) || list.some(n => isHere(n.to, loc.pathname));
            return (
              <div key={g.id} className="navgroup">
                <button type="button" className="navhead" aria-expanded={open} onClick={() => toggle(g.id)}>
                  <span>{t(g.key)}</span>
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
          <button type="button" className="menubtn" aria-label={t('nav.menu')} aria-expanded={open} onClick={() => setOpen(o => !o)}><Icon name="menu" size={22} /></button>
          <h1>{title}</h1>
          <button type="button" className="themebtn" onClick={flipTheme} aria-label={t(prefs.theme === 'light' ? 'theme.toDark' : 'theme.toLight')} title={t(prefs.theme === 'light' ? 'theme.toDark' : 'theme.toLight')}>
            <Icon name={prefs.theme === 'light' ? 'moon' : 'sun'} />
          </button>
        </header>
        <main id="main" tabIndex={-1}>
          {session.licence?.hold && <p className="banner bad" role="alert">{t('licence.pausedBanner')}</p>}
          <ErrorBoundary message={t('common.error')} retry={t('common.retry')}><Outlet /></ErrorBoundary>
        </main>
      </div>
      {auth.desk && auth.can('members.view') && <AlertWatch />}
    </div>
  );
}
