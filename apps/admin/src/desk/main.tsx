/**
 * Entry of the counter screen /reception (served from /app/desk.html).
 * The same pages as the admin, but signed in with the person's own PIN, and only the counter pages.
 */
import { DESK_SCREENS, type DeskScreen } from '@gym/shared';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from '../App';
import { setDeskScreen } from '../api';
import { AuthProvider } from '../auth';
import { PrefsProvider } from '../i18n';
import { ToastProvider } from '../ui';
import '../styles.css';

const first = location.pathname.split('/')[1] ?? '';
const screen: DeskScreen = (DESK_SCREENS as readonly string[]).includes(first) ? (first as DeskScreen) : 'reception';
setDeskScreen(screen);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PrefsProvider>
      <AuthProvider desk={screen}>
        <ToastProvider>
          <BrowserRouter basename={`/${screen}`}>
            <App />
          </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
    </PrefsProvider>
  </StrictMode>
);
