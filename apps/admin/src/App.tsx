/** Picks the screen from the sign-in status, then routes inside the signed-in shell. */
import type { Permission } from '@gym/shared';
import { lazy, type ReactNode, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import { GymDataProvider } from './gym';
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

const page = <K extends string>(load: () => Promise<Record<K, () => ReactNode>>, name: K) => lazy(() => load().then(m => ({ default: m[name] })));
const MembersPage = page(() => import('./pages/Members'), 'MembersPage');
const MemberProfilePage = page(() => import('./pages/MemberProfile'), 'MemberProfilePage');
const PlansPage = page(() => import('./pages/Plans'), 'PlansPage');
const PaymentsPage = page(() => import('./pages/Money'), 'PaymentsPage');
const DuesPage = page(() => import('./pages/Money'), 'DuesPage');
const VerifyPage = page(() => import('./pages/Money'), 'VerifyPage');
const ReceiptPage = page(() => import('./pages/Money'), 'ReceiptPage');
const CheckInPage = page(() => import('./pages/Gate'), 'CheckInPage');
const KioskPage = page(() => import('./pages/Gate'), 'KioskPage');
const AlertsPage = page(() => import('./pages/Gate'), 'AlertsPage');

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
        <GymDataProvider>
        <Suspense fallback={<Skeleton rows={4} />}>
        <Routes>
          <Route path="receipt/:kind/:id" element={<ReceiptPage />} />
          <Route path="kiosk" element={<Guard perm="checkin.use"><KioskPage /></Guard>} />
          <Route element={<Layout />}>
            <Route index element={<DashboardPage />} />
            <Route path="members" element={<Guard perm="members.view"><MembersPage /></Guard>} />
            <Route path="members/:id" element={<Guard perm="members.view"><MemberProfilePage /></Guard>} />
            <Route path="checkin" element={<Guard perm="checkin.use"><CheckInPage /></Guard>} />
            <Route path="alerts" element={<Guard perm="reports.view"><AlertsPage /></Guard>} />
            <Route path="plans" element={<Guard perm="plans.manage"><PlansPage /></Guard>} />
            <Route path="payments" element={<Guard perm="reports.view"><PaymentsPage /></Guard>} />
            <Route path="dues" element={<Guard perm="payments.record"><DuesPage /></Guard>} />
            <Route path="verify" element={<Guard perm="payments.verify"><VerifyPage /></Guard>} />
            <Route path="settings/gym" element={<Guard perm="settings.view"><SettingsPage /></Guard>} />
            <Route path="settings/branches" element={<Guard perm="settings.view"><BranchesPage /></Guard>} />
            <Route path="settings/staff" element={<Guard perm="staff.view"><StaffPage /></Guard>} />
            <Route path="audit" element={<Guard perm="audit.view"><AuditPage /></Guard>} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
        </Suspense>
        </GymDataProvider>
      );
  }
  return <ErrorBoundary message={t('common.error')} retry={t('common.retry')}>{body}</ErrorBoundary>;
}
