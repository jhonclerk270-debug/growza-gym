/** Picks the screen from the sign-in status, then routes inside the signed-in shell. */
import type { Permission } from '@gym/shared';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import { useT } from './i18n';
import { Layout } from './Layout';
import { AuditPage } from './pages/Audit';
import { LoginPage, MessagePage, SetupPage } from './pages/AuthPages';
import { BranchesPage } from './pages/Branches';
import { DashboardPage } from './pages/Dashboard';
import { ProfilePage } from './pages/Profile';
import { SettingsPage } from './pages/Settings';
import { StaffPage } from './pages/Staff';
import { ErrorBoundary, Skeleton } from './ui';

function Guard({ perm, children }: { perm: Permission; children: ReactNode }) {
  const auth = useAuth(), t = useT();
  return auth.can(perm) ? <>{children}</> : <p className="banner warn" role="alert">{t('error.forbidden')}</p>;
}

export function App() {
  const auth = useAuth(), t = useT();
  let body: ReactNode;
  switch (auth.status) {
    case 'loading': body = <main className="authpage"><Skeleton rows={4} /></main>; break;
    case 'offline': body = <MessagePage text={t('common.offline')} retry={() => void auth.reload()} />; break;
    case 'notConfigured': body = <MessagePage text={t('error.notConfigured')} />; break;
    case 'setup': body = <SetupPage />; break;
    case 'signedOut': body = <LoginPage />; break;
    case 'ready':
      body = (
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<DashboardPage />} />
            <Route path="settings/gym" element={<Guard perm="settings.view"><SettingsPage /></Guard>} />
            <Route path="settings/branches" element={<Guard perm="settings.view"><BranchesPage /></Guard>} />
            <Route path="settings/staff" element={<Guard perm="staff.view"><StaffPage /></Guard>} />
            <Route path="audit" element={<Guard perm="audit.view"><AuditPage /></Guard>} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      );
  }
  return <ErrorBoundary message={t('common.error')} retry={t('common.retry')}>{body}</ErrorBoundary>;
}
