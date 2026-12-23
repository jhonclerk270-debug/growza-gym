/** Picks the screen from the sign-in status, then routes inside the signed-in shell. */
import { en, type GymFeature, type Permission, upgradeLink } from '@gym/shared';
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
const AlertsPage = page(() => import('./pages/Alerts'), 'AlertsPage');
const GateScreenPage = page(() => import('./pages/GateScreen'), 'GateScreenPage');
const WebsitePage = page(() => import('./pages/Website'), 'WebsitePage');
const LeadsPage = page(() => import('./pages/Leads'), 'LeadsPage');
const RequestsPage = page(() => import('./pages/Requests'), 'RequestsPage');
const BackupPage = page(() => import('./pages/Backup'), 'BackupPage');
const AttendancePage = page(() => import('./pages/Attendance'), 'AttendancePage');
const DesksPage = page(() => import('./pages/Desks'), 'DesksPage');
const DeskLogin = page(() => import('./pages/Desks'), 'DeskLogin');

function Guard({ perm, feature, children }: { perm: Permission; feature?: GymFeature; children: ReactNode }) {
  const auth = useAuth(), t = useT();
  if (!auth.can(perm)) return <p className="banner warn" role="alert">{t('error.forbidden')}</p>;
  return feature && !auth.has(feature) ? <Locked feature={feature} /> : <>{children}</>;
}

/** A page that is not in the gym's Growza package: what it is, and an Upgrade button. */
function Locked({ feature }: { feature: GymFeature }) {
  const auth = useAuth(), t = useT();
  const plan = auth.session?.licence?.plan ?? 'starter';
  return (
    <section className="card locked">
      <h2>🔒 {t('licence.lockedTitle', { feature: t(`feat.${feature}`), plan: t(`plan.${plan}`) })}</h2>
      <p>{t('licence.lockedText')}</p>
      <a className="btn primary" href={upgradeLink(en[`feat.${feature}`])} target="_blank" rel="noopener noreferrer">{t('licence.upgrade')}</a>
    </section>
  );
}

export function App() {
  const auth = useAuth(), t = useT();
  let body: ReactNode;
  switch (auth.status) {
    case 'loading': body = <main className="authpage"><Skeleton rows={4} /></main>; break;
    case 'offline': body = <MessagePage text={t('common.offline')} retry={() => void auth.reload()} />; break;
    case 'notConfigured': body = <MessagePage text={t('error.notConfigured')} />; break;
    case 'setup': body = <SetupPage />; break;
    case 'signedOut': body = auth.desk ? <Suspense fallback={<Skeleton rows={3} />}><DeskLogin /></Suspense> : <LoginPage />; break;
    case 'ready':
      body = (
        <GymDataProvider>
        <Suspense fallback={<Skeleton rows={4} />}>
        <Routes>
          <Route path="receipt/:kind/:id" element={<ReceiptPage />} />
          <Route element={<Layout />}>
            <Route index element={<DashboardPage />} />
            <Route path="members" element={<Guard perm="members.view"><MembersPage /></Guard>} />
            <Route path="members/:id" element={<Guard perm="members.view"><MemberProfilePage /></Guard>} />
            <Route path="attendance" element={<Guard perm="checkin.use" feature="attendance"><AttendancePage /></Guard>} />
            <Route path="alerts" element={<Guard perm="members.view"><AlertsPage /></Guard>} />
            <Route path="leads" element={<Guard perm="leads.manage" feature="leads"><LeadsPage /></Guard>} />
            <Route path="requests" element={<Guard perm="members.edit" feature="memberApp"><RequestsPage /></Guard>} />
            <Route path="settings/website" element={<Guard perm="settings.edit" feature="website"><WebsitePage /></Guard>} />
            <Route path="plans" element={<Guard perm="plans.manage"><PlansPage /></Guard>} />
            <Route path="payments" element={<Guard perm="reports.view" feature="reports"><PaymentsPage /></Guard>} />
            <Route path="dues" element={<Guard perm="payments.record"><DuesPage /></Guard>} />
            <Route path="verify" element={<Guard perm="payments.verify"><VerifyPage /></Guard>} />
            <Route path="settings/gym" element={<Guard perm="settings.view"><SettingsPage /></Guard>} />
            <Route path="settings/backup" element={<Guard perm="settings.edit"><BackupPage /></Guard>} />
            <Route path="settings/checkin" element={<Guard perm="settings.edit"><GateScreenPage /></Guard>} />
            <Route path="settings/desks" element={<Guard perm="settings.edit" feature="counter"><DesksPage /></Guard>} />
            <Route path="settings/branches" element={<Guard perm="settings.view"><BranchesPage /></Guard>} />
            <Route path="settings/staff" element={<Guard perm="staff.view"><StaffPage /></Guard>} />
            <Route path="audit" element={<Guard perm="audit.view" feature="auditLog"><AuditPage /></Guard>} />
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
