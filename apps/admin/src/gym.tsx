/** Gym helpers shared by the member, fee and gate screens: plans and trainers, money/date text, status pills, QR, WhatsApp, CSV, photos. */
import {
  type GymSettings, type MemberRow, type PaymentMethod, type Plan, type StatusKey, type Templates,
  daysBetween, fillTemplate, formatDay, formatMoney, PAYMENT_METHODS, toE164, waLink
} from '@gym/shared';
import qrcode from 'qrcode-generator';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { useAuth, useMaybeSession } from './auth';
import { useT } from './i18n';

/* ---------- gym settings: from the staff session, or given by the check-in screen ---------- */
export const SettingsCtx = createContext<GymSettings | null>(null);
export function useGymSettings(): GymSettings {
  const given = useContext(SettingsCtx), session = useMaybeSession();
  const s = given ?? session?.settings;
  if (!s) throw new Error('gym settings missing');
  return s;
}

/* ---------- plans + trainers, loaded once per sign-in ---------- */
interface GymData {
  plans: Plan[] | null;
  trainers: { uid: string; name: string; branchIds: string[] }[];
  reloadPlans(): Promise<void>;
  planName(id: string): string;
}
const Ctx = createContext<GymData | null>(null);

export function GymDataProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [trainers, setTrainers] = useState<GymData['trainers']>([]);
  const reloadPlans = useCallback(async () => { setPlans((await api('plans.list')).plans); }, []);
  const canMembers = auth.can('members.view');
  useEffect(() => {
    void reloadPlans().catch(() => setPlans([]));
    if (canMembers) void api('staff.trainers').then(r => setTrainers(r.trainers), () => undefined);
  }, [reloadPlans, canMembers]);
  const value = useMemo<GymData>(() => ({
    plans, trainers, reloadPlans,
    planName: id => plans?.find(p => p.id === id)?.name ?? '—'
  }), [plans, trainers, reloadPlans]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useGym(): GymData {
  const v = useContext(Ctx);
  if (!v) throw new Error('GymDataProvider missing');
  return v;
}

/* ---------- formatting in the gym's own settings ---------- */
export function useFmt() {
  const settings = useGymSettings(), t = useT();
  return useMemo(() => ({
    money: (n: number) => formatMoney(n, settings),
    day: (d: string) => formatDay(d, settings),
    time: (at: number) => new Intl.DateTimeFormat(undefined, { timeZone: settings.timeZone, hour: 'numeric', minute: '2-digit' }).format(at),
    method: (m: string) => ((PAYMENT_METHODS as readonly string[]).includes(m.toLowerCase()) ? t(`method.${m.toLowerCase()}`) : m),
    methods: settings.paymentMethods as PaymentMethod[],
    settings
  }), [settings, t]);
}

/** "Paid till 5 Feb" / "3 days late" / "Frozen till …" */
export function useStatusText() {
  const t = useT(), { day } = useFmt();
  return useCallback((key: StatusKey, days: number, dueDate: string, freezeTo?: string) => {
    if (key === 'left') return t('st.left');
    if (key === 'frozen') return t('st.frozenTill', { date: day(freezeTo ?? '') });
    if (days === -999) return t('st.noDate');
    if (key === 'ok') return t('st.paidTill', { date: day(dueDate) });
    if (days === 0) return t('st.dueToday');
    if (days > 0) return t('st.dueIn', { n: days });
    return t('st.late', { n: -days });
  }, [t, day]);
}

const STATUS_TONE: Record<StatusKey, string> = { ok: 'ok', soon: 'warn', grace: 'warn', expired: 'bad', frozen: 'info', left: 'mute' };
export function StatusPill({ status }: { status: StatusKey }) {
  const t = useT();
  return <span className={`pill tone-${STATUS_TONE[status]}`}>{t(`status.${status}`)}</span>;
}

/** "today" / "3 days ago" / "never" */
export function useAgo() {
  const t = useT(), settings = useGymSettings();
  return useCallback((at: number, today: string) => {
    if (!at) return t('members.never');
    const d = daysBetween(new Intl.DateTimeFormat('en-CA', { timeZone: settings.timeZone }).format(at), today);
    return d <= 0 ? t('members.today') : t('members.daysAgo', { n: d });
  }, [t, settings.timeZone]);
}

/** Today in the gym's time zone. */
export function useToday() {
  const settings = useGymSettings();
  return new Intl.DateTimeFormat('en-CA', { timeZone: settings.timeZone }).format(Date.now());
}

/* ---------- card link + WhatsApp ---------- */
export const cardLink = (token: string) => `${location.origin}/m.html#k=${token}`;

export function useWhatsApp() {
  const settings = useGymSettings(), { money, day, method } = useFmt();
  return useCallback((m: Pick<MemberRow, 'name' | 'phone' | 'fee' | 'dueDate'>, templates: Templates, kind: keyof Templates, extra: { token?: string; amount?: number; method?: string; days?: number } = {}) => {
    const phone = toE164(m.phone, settings.phoneCode);
    if (!phone) return '';
    const text = fillTemplate(templates[kind], {
      name: m.name, gym: settings.name, due: day(m.dueDate), amount: money(extra.amount ?? m.fee),
      days: extra.days ?? settings.gayabDays, link: extra.token ? cardLink(extra.token) : '', method: extra.method ? method(extra.method) : ''
    });
    return waLink(phone, text);
  }, [settings, money, day, method]);
}

/* ---------- QR code as plain SVG (no inline scripts or styles) ---------- */
export function QrCode({ text, size = 220, label }: { text: string; size?: number; label: string }) {
  const path = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
    return { d, n: n + 8 };
  }, [text]);
  return (
    <svg className="qr" role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${path.n} ${path.n}`} shapeRendering="crispEdges">
      <rect width={path.n} height={path.n} fill="#fff" />
      <path d={path.d} fill="#000" />
    </svg>
  );
}

/* ---------- CSV ---------- */
const cell = (v: unknown) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s; };
export function downloadCsv(name: string, rows: unknown[][]) {
  const blob = new Blob([`\uFEFF${rows.map(r => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/** Small CSV reader (quotes, commas and new lines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cur = '', q = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',' || ch === ';' || ch === '\t') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(cur); if (row.some(c => c.trim())) rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  row.push(cur); if (row.some(c => c.trim())) rows.push(row);
  return rows;
}

/* ---------- photos: made small in the browser before upload ---------- */
export async function shrinkPhoto(file: File, max = 360): Promise<string> {
  // A data: URL, because the page's security policy allows data: images but not blob: ones.
  const url = await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; r.readAsDataURL(file); });
  const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}
