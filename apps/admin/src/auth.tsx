/** Who is signed in. Asks the server once on load (auth.status), then keeps the session in memory. */
import { can, type Permission, type Session } from '@gym/shared';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, SIGNED_OUT } from './api';
import { usePrefs } from './i18n';

type Status = 'loading' | 'offline' | 'notConfigured' | 'setup' | 'signedOut' | 'ready';
interface Auth {
  status: Status;
  session: Session | null;
  /** Message shown on the sign-in page (e.g. "session ended") */
  notice: string;
  setSession(s: Session): void;
  update(fn: (s: Session) => Session): void;
  reload(): Promise<void>;
  logout(): Promise<void>;
  can(p: Permission): boolean;
}
const Ctx = createContext<Auth | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { setLang, setTheme } = usePrefs();
  const [status, setStatus] = useState<Status>('loading');
  const [session, setSessionState] = useState<Session | null>(null);
  const [notice, setNotice] = useState('');

  const setSession = useCallback((s: Session) => {
    setSessionState(s); setStatus('ready'); setNotice('');
    if (s.user.language) setLang(s.user.language);
    if (s.user.theme) setTheme(s.user.theme);
  }, [setLang, setTheme]);

  const reload = useCallback(async () => {
    try {
      const r = await api('auth.status');
      if (!r.configured) return setStatus('notConfigured');
      if (r.setupNeeded) return setStatus('setup');
      if (r.session) setSession(r.session); else setStatus('signedOut');
    } catch { setStatus('offline'); }
  }, [setSession]);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    const out = () => { setSessionState(null); setStatus('signedOut'); setNotice('auth.expired'); };
    window.addEventListener(SIGNED_OUT, out);
    return () => window.removeEventListener(SIGNED_OUT, out);
  }, []);

  const value = useMemo<Auth>(() => ({
    status, session, notice, setSession, reload,
    update: fn => setSessionState(s => (s ? fn(s) : s)),
    async logout() { try { await api('auth.logout'); } finally { setSessionState(null); setStatus('signedOut'); } },
    can: p => can(session?.user, p)
  }), [status, session, notice, setSession, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): Auth {
  const v = useContext(Ctx);
  if (!v) throw new Error('AuthProvider missing');
  return v;
}
/** The staff session, or null (also outside the admin, e.g. on the check-in screen). */
export const useMaybeSession = (): Session | null => useContext(Ctx)?.session ?? null;

/** The signed-in session (only use inside signed-in pages). */
export function useSession(): Session {
  const s = useAuth().session;
  if (!s) throw new Error('not signed in');
  return s;
}
