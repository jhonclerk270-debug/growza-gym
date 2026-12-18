import { formatDateTime } from '@gym/shared';
import { useAuth, useSession } from '../auth';
import { useT } from '../i18n';
import { NAV } from '../Layout';
import { Link } from 'react-router-dom';

export function DashboardPage() {
  const t = useT(), auth = useAuth(), { user, settings, branches } = useSession();
  const open = branches.filter(b => b.active);
  return (
    <div className="stack">
      <section className="card">
        <h2>{t('dash.welcome', { name: user.name })}</h2>
        <p className="muted">{t(`role.${user.role}`)} · {open.map(b => b.name).join(', ')}</p>
        {user.lastLoginAt ? <p className="muted sm">{formatDateTime(user.lastLoginAt, settings)}</p> : null}
      </section>
      <section className="card">
        <p>{t('dash.phaseNote')}</p>
        <div className="row">
          {auth.can('members.view') && <a className="btn primary" href="/">{t('dash.openClassic')}</a>}
          {auth.can('checkin.use') && <a className="btn ghost" href="/gate">{t('dash.openGate')}</a>}
        </div>
      </section>
      <section className="tiles">
        {NAV.filter(n => n.to !== '/' && (!n.perm || auth.can(n.perm))).map(n => (
          <Link key={n.to} to={n.to} className="tile"><i aria-hidden="true">{n.icon}</i><span>{t(n.key)}</span></Link>
        ))}
      </section>
    </div>
  );
}
