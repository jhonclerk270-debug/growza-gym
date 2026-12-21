/** Form state + validation with the same zod rules the server uses. */
import { useCallback, useState } from 'react';
import type { z } from 'zod';
import { ApiError } from './api';
import { useT } from './i18n';

/** After the errors are on screen: scroll to the first one, so a long form never seems to do nothing. */
function showFirstError() {
  setTimeout(() => {
    const bad = document.querySelector<HTMLElement>('dialog[open] .field.bad') ?? document.querySelector<HTMLElement>('.field.bad');
    bad?.scrollIntoView({ block: 'center' });
    bad?.querySelector<HTMLElement>('input, select, textarea, button')?.focus({ preventScroll: true });
  }, 50);
}

export function useForm<T extends Record<string, unknown>>(initial: T) {
  const t = useT();
  const [form, setForm] = useState<T>(initial);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);

  const set = useCallback((k: keyof T, v: unknown) => {
    setForm(f => ({ ...f, [k]: v }));
    setErrors(e => (e[k as string] ? { ...e, [k as string]: '' } : e));
  }, []);

  /** Parsed values, or null after showing every field error. */
  function check<S extends z.ZodTypeAny>(schema: S): z.output<S> | null {
    const r = schema.safeParse(form);
    if (r.success) { setErrors({}); return r.data; }
    const next: Record<string, string> = {};
    for (const i of r.error.issues) {
      const f = String(i.path[0] ?? '');
      if (!next[f]) next[f] = t(i.message.startsWith('validation.') ? i.message : 'validation.invalid');
    }
    setErrors(next);
    showFirstError();
    return null;
  }

  /** Runs a save; a server error that names a field is shown under that field. Returns the general error text. */
  async function submit(fn: () => Promise<void>): Promise<string> {
    setBusy(true);
    try { await fn(); return ''; } catch (e) {
      if (e instanceof ApiError) {
        const text = t(e.code, e.vars);
        if (e.field && e.field in form) { setErrors(x => ({ ...x, [e.field as string]: text })); showFirstError(); return ''; }
        return text;
      }
      return t('common.error');
    } finally { setBusy(false); }
  }

  return { form, setForm, set, errors, setErrors, check, submit, busy };
}
