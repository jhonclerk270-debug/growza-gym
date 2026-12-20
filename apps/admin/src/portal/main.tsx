/** Entry of the member app /me (served from /app/me.html). */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PrefsProvider } from '../i18n';
import { ToastProvider } from '../ui';
import { PortalApp } from './App';
import '../styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PrefsProvider>
      <ToastProvider>
        <PortalApp />
      </ToastProvider>
    </PrefsProvider>
  </StrictMode>
);
