/** Language + theme for the admin. Urdu switches the page to right-to-left. */
import { type Language, type MessageKey, RTL, type Theme, translate } from '@gym/shared';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

const LS_LANG = 'gym.admin.lang', LS_THEME = 'gym.admin.theme';
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode: fine */ } };

interface Prefs {
  lang: Language; theme: Theme;
  setLang(l: Language): void; setTheme(t: Theme): void;
  t(key: MessageKey | string, vars?: Record<string, string | number>): string;
}
const Ctx = createContext<Prefs | null>(null);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Language>(() => (['en', 'ur', 'hi'].includes(read(LS_LANG) ?? '') ? read(LS_LANG) as Language : 'en'));
  const [theme, setThemeState] = useState<Theme>(() => (read(LS_THEME) === 'light' ? 'light' : 'dark'));
  useEffect(() => {
    const h = document.documentElement;
    h.lang = lang; h.dir = RTL.has(lang) ? 'rtl' : 'ltr'; h.dataset.theme = theme;
  }, [lang, theme]);
  const setLang = useCallback((l: Language) => { setLangState(l); write(LS_LANG, l); }, []);
  const setTheme = useCallback((t: Theme) => { setThemeState(t); write(LS_THEME, t); }, []);
  const t = useCallback((key: MessageKey | string, vars?: Record<string, string | number>) => translate(lang, key, vars), [lang]);
  const value = useMemo(() => ({ lang, theme, setLang, setTheme, t }), [lang, theme, setLang, setTheme, t]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePrefs(): Prefs {
  const v = useContext(Ctx);
  if (!v) throw new Error('PrefsProvider missing');
  return v;
}
export const useT = () => usePrefs().t;
