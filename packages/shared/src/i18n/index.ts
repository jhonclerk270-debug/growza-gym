import type { Language } from '../types.js';
import { en, type MessageKey, type Messages } from './en.js';
import { hi } from './hi.js';
import { ur } from './ur.js';

export type { MessageKey, Messages };
export { en };
export const MESSAGES: Record<Language, Messages> = { en, ur, hi };
export const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', ur: 'اردو', hi: 'हिन्दी' };
/** Languages written right to left. German, French and Spanish can be added as new files. */
export const RTL: ReadonlySet<Language> = new Set<Language>(['ur']);

export const isMessageKey = (k: string): k is MessageKey => k in en;

/** t('auth.locked', { minutes: 5 }) in the given language, falling back to English. */
export function translate(lang: Language, key: MessageKey | string, vars?: Record<string, string | number>): string {
  const dict = MESSAGES[lang] ?? en;
  const raw = isMessageKey(key) ? dict[key] ?? en[key] : key;
  return vars ? raw.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] == null ? m : String(vars[k]))) : raw;
}
