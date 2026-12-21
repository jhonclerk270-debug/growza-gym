/** Small shared UI pieces: form fields, chips, modal, confirm, toasts, empty and loading states. */
import { Component, createContext, type ErrorInfo, type ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ApiError } from './api';
import { useT } from './i18n';

/* ---------- form field ---------- */
export function Field({ label, error, help, children }: { label: string; error?: string; help?: string; children: (id: string, describedBy?: string) => ReactNode }) {
  const id = useId(), hid = `${id}-h`;
  return (
    <div className={`field${error ? ' bad' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id, error || help ? hid : undefined)}
      {error ? <small id={hid} className="err" role="alert">{error}</small> : help ? <small id={hid}>{help}</small> : null}
    </div>
  );
}

/** Text input bound to a form object. */
export function TextField<T extends Record<string, unknown>>({ form, name, label, set, errors, type = 'text', help, ...rest }:
  { form: T; name: keyof T & string; label: string; set: (k: keyof T, v: string) => void; errors: Partial<Record<string, string>>; type?: string; help?: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'form'>) {
  return (
    <Field label={label} error={errors[name]} help={help}>
      {(id, d) => <input id={id} aria-describedby={d} aria-invalid={!!errors[name]} type={type} value={String(form[name] ?? '')} onChange={e => set(name, e.target.value)} {...rest} />}
    </Field>
  );
}

/* ---------- chips (single or multi select, keyboard friendly buttons) ---------- */
export function Chips<V extends string>({ options, value, onChange, label, multi }: { options: { value: V; label: string }[]; value: V[]; onChange(v: V[]): void; label: string; multi?: boolean }) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map(o => {
        const on = value.includes(o.value);
        return (
          <button type="button" key={o.value} aria-pressed={on}
            onClick={() => onChange(multi ? (on ? value.filter(v => v !== o.value) : [...value, o.value]) : [o.value])}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- modal ---------- */
export function Modal({ title, onClose, children, footer }: { title: string; onClose(): void; children: ReactNode; footer?: ReactNode }) {
  const t = useT(), ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (!d.open) d.showModal();
    const esc = (e: Event) => { e.preventDefault(); onClose(); };
    d.addEventListener('cancel', esc);
    return () => d.removeEventListener('cancel', esc);
  }, [onClose]);
  return (
    <dialog ref={ref} className="modal" aria-labelledby="mt">
      <header><h2 id="mt">{title}</h2><button type="button" className="icon" aria-label={t('common.close')} onClick={onClose}>✕</button></header>
      <div className="mbody">{children}</div>
      {footer ? <footer>{footer}</footer> : null}
    </dialog>
  );
}

export function Confirm({ text, danger, onYes, onNo }: { text: string; danger?: boolean; onYes(): void | Promise<void>; onNo(): void }) {
  const t = useT(); const [busy, setBusy] = useState(false);
  return (
    <Modal title={t('common.confirm')} onClose={onNo}
      footer={<>
        <button type="button" className="btn ghost" onClick={onNo}>{t('common.cancel')}</button>
        <button type="button" className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy} onClick={async () => { setBusy(true); try { await onYes(); } finally { setBusy(false); } }}>{t('common.yes')}</button>
      </>}>
      <p>{text}</p>
    </Modal>
  );
}

/* ---------- toasts ---------- */
interface Toast { id: number; text: string; kind: 'ok' | 'bad' }
const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => undefined);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = Date.now() + Math.random();
    setList(l => [...l.slice(-2), { id, text, kind }]);
    setTimeout(() => setList(l => l.filter(x => x.id !== id)), 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">{list.map(x => <div key={x.id} className={`toast ${x.kind}`}>{x.text}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** Turns any thrown error into translated text (and the form field it belongs to). */
export function useErrorText() {
  const t = useT();
  return useCallback((e: unknown): { text: string; field?: string } => {
    if (e instanceof ApiError) return { text: t(e.code, e.vars), field: e.field };
    return { text: t('common.error') };
  }, [t]);
}

/* ---------- states ---------- */
export const Empty = ({ text }: { text: string }) => <div className="empty">{text}</div>;
export function Skeleton({ rows = 3 }: { rows?: number }) {
  const t = useT();
  return <div className="skel" aria-busy="true" aria-label={t('common.loading')}>{Array.from({ length: rows }, (_, i) => <div key={i} />)}</div>;
}

/** Loads data once; gives { data, error, reload, setData }. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [n, setN] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useMemo(() => fn, deps);
  useEffect(() => {
    let live = true;
    setError(null);
    load().then(d => { if (live) setData(d); }, e => { if (live) setError(e); });
    return () => { live = false; };
  }, [load, n]);
  return { data, error, setData, reload: () => setN(x => x + 1) };
}

/** Reads the data again when the person comes back to this tab or window (a fee may have been taken at the counter meanwhile). */
export function useReloadOnReturn(reload: () => void) {
  const fn = useRef(reload);
  fn.current = reload;
  useEffect(() => {
    let last = Date.now();
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - last > 3000) { last = Date.now(); fn.current(); } };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => { window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, []);
}

export function LoadError({ error, retry }: { error: unknown; retry(): void }) {
  const t = useT(), text = useErrorText()(error).text;
  return <div className="banner bad" role="alert">{text} <button type="button" className="btn ghost sm" onClick={retry}>{t('common.retry')}</button></div>;
}

/* ---------- error boundary ---------- */
export class ErrorBoundary extends Component<{ children: ReactNode; message: string; retry: string }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override componentDidCatch(e: Error, info: ErrorInfo) { console.error(e, info.componentStack); }
  override render() {
    return this.state.failed
      ? <div className="banner bad" role="alert">{this.props.message} <button type="button" className="btn ghost sm" onClick={() => location.reload()}>{this.props.retry}</button></div>
      : this.props.children;
  }
}
