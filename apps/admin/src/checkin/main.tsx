/** Entry of the check-in screen (/checkin). No staff login, no router: only the PIN and the check-in views. */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PrefsProvider } from '../i18n';
import { ErrorBoundary, ToastProvider } from '../ui';
import { CheckinApp } from './App';
import '../styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PrefsProvider>
      <ToastProvider>
        <ErrorBoundary message="Something went wrong." retry="Try again">
          <CheckinApp />
        </ErrorBoundary>
      </ToastProvider>
    </PrefsProvider>
  </StrictMode>
);
