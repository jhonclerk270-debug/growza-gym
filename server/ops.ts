/** Phase 2 actions: members, plans, promo codes, fees, invoices, dues, refunds and the verification queue. */
import {
  type Action, type GymSettings, type Invoice, type InvoiceItem, type Member, type Payment, type PaymentKind, type Plan, type Promo,
  type StaffUser, type UpgradeQuote,
  addDays, addMonths, bill, can, cancelSchema, classicMonths, counts, dayIn, daysBetween, duesSchema, freezeSchema,
  inScope, isDay, isMemberId, memberCode, memberSchema, memberStatus, planDays, planEnd, planSchema, promoDiscount, promoSchema, refundSchema,
  rejectSchema, renewStart, saleSchema, toE164, unusedCredit, upgradeSchema
} from '../packages/shared/src/index.js';
import { type Ctx, type Def, actorOf, parse } from './def.js';
import { GATE_OPS } from './gate.js';
import { SCREEN_OPS } from './screen.js';
import { DESK_OPS } from './desk.js';
import { WEB_OPS } from './web.js';
import { PORTAL_ADMIN_OPS } from './portalAdmin.js';
import {
  branchOf, duesRows, forgetMembers, getMembers, getPromo, getTemplates, hashOf, listPlans, memberFor, memberId, mirrorPlans, nextNumber, planOf, rowOf,
  tokenOf, updateMember, view
} from './gym.js';
import { AppError } from './http.js';
import { audit, diff, getSettings, getUser, listBranches, MAIN_BRANCH } from './repo.js';
import type { DocStore, Write } from './store.js';

const MAX_MEMBERS = 3000;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;
const today = (s: GymSettings, now: number) => dayIn(s.timeZone, now);
const sum = (l: number[]) => l.reduce((a, b) => a + b, 0);

/** A branch the staff member may put a member (or a check-in) in. */
async function usableBranch(store: DocStore, me: StaffUser, id: string) {
  const b = (await listBranches(store)).find(x => x.id === id && x.active);
  if (!b || !inScope(me, id)) throw new AppError(400, 'validation.oneBranch', 'branchId');
}
async function checkTrainer(store: DocStore, uid: string) {
  if (!uid) return;
  const t = await getUser(store, uid);
  if (!t || t.role !== 'trainer' || !t.active) throw new AppError(400, 'validation.invalid', 'trainerId');
}
function checkMethod(s: GymSettings, method: string) {
  if (!s.paymentMethods.includes(method as never)) throw new AppError(400, 'validation.method', 'method');
}
const paymentsOf = async (store: DocStore, memberIdStr: string) =>
  (await store.query<Payment>('payments', { where: [['memberId', '==', memberIdStr]] })).map(d => d.data).sort((a, b) => b.at - a.at);
const invoicesOf = async (store: DocStore, memberIdStr: string) =>
  (await store.query<Invoice>('invoices', { where: [['memberId', '==', memberIdStr]] })).map(d => d.data).sort((a, b) => b.at - a.at);

/** Money paid on top of a bill goes to the member's older open invoices, oldest first. */
async function payOldInvoices(store: DocStore, memberIdStr: string, amount: number, paymentId: string, skip = ''): Promise<Write[]> {
  if (amount <= 0) return [];
  const open = (await invoicesOf(store, memberIdStr)).filter(i => i.due > 0 && i.id !== skip).sort((a, b) => a.at - b.at);
  const writes: Write[] = [];
  let left = amount;
  for (const inv of open) {
    if (left <= 0) break;
    const put = Math.min(left, inv.due);
    left -= put;
    writes.push({ set: `invoices/${inv.id}`, data: { ...inv, paid: inv.paid + put, due: inv.due - put, paymentIds: [...inv.paymentIds, paymentId] } });
  }
  return writes;
}

/** Security alerts of this member that were waiting for a payment are closed by it (classic behaviour). */
async function closeAlerts(store: DocStore, memberIdStr: string, now: number) {
  const open = (await store.query<{ id: string; paid: boolean }>('alerts', { where: [['memberId', '==', memberIdStr]] })).map(d => d.data).filter(a => !a.paid);
  if (open.length) await store.commit(open.map(a => ({ set: `alerts/${a.id}`, data: { ...a, paid: true, paidAt: now, seen: true } })));
}

/* ---------- selling a membership (new, renewal, plan change, approved member payment) ---------- */
interface SaleSpec {
  kind: Extract<PaymentKind, 'membership' | 'upgrade'>;
  plan: Plan;
  from: string;
  to: string;
  items: InvoiceItem[];
  discount: number;
  discountLabel: string;
  method: string;
  amount: number;
  reference: string;
  notes: string;
  promo?: Promo | null;
  /** Approving a member's own submission keeps its id and proof. */
  existing?: Payment;
}

async function recordSale(ctx: Ctx, me: StaffUser, s: GymSettings, m0: Member, spec: SaleSpec) {
  const { store } = ctx.deps, day = today(s, ctx.now);
  const b = bill(sum(spec.items.map(i => i.amount)), spec.discount, s);
  const paymentId = spec.existing?.id ?? memberId(12), invoiceId = memberId(12);
  let paidHere = 0, toOld = 0, dueAfter = 0;
  const member = await updateMember(store, m0.id, cur => {
    const owed = cur.dueAmount ?? 0;
    if (spec.amount > b.total + owed) throw new AppError(400, 'pay.tooMuch', 'amount', { max: b.total + owed });
    paidHere = Math.min(spec.amount, b.total);
    toOld = spec.amount - paidHere;
    const oldLeft = owed - toOld;
    dueAfter = oldLeft + (b.total - paidHere);
    return {
      ...cur, dueDate: spec.to, planId: spec.plan.id, fee: cur.planId === spec.plan.id ? cur.fee : spec.plan.price, left: false, remindedAt: 0,
      periodFrom: spec.from, dueAmount: dueAfter, dueSince: dueAfter > 0 ? (oldLeft > 0 && cur.dueSince ? cur.dueSince : day) : '', updatedAt: ctx.now
    };
  });
  const number = `${s.invoicePrefix}${String(await nextNumber(store, 'invoice')).padStart(5, '0')}`;
  const payment: Payment = {
    ...(spec.existing ?? {}),
    id: paymentId, memberId: member.id, name: member.name, amount: spec.amount, method: spec.method, plan: spec.plan.name, months: classicMonths(spec.plan),
    from: spec.from, to: spec.to, at: spec.existing?.at ?? ctx.now, day: spec.existing?.day ?? day, month: (spec.existing?.day ?? day).slice(0, 7),
    kind: spec.kind, status: 'completed', planId: spec.plan.id, reference: spec.reference, notes: spec.notes,
    receivedBy: spec.existing?.receivedBy ?? me.uid, receivedByName: spec.existing?.receivedByName ?? me.name, branchId: branchOf(member),
    invoiceId, invoiceNo: number, dueAfter,
    ...(spec.existing ? { verifiedBy: me.uid, verifiedAt: ctx.now } : {})
  };
  const invoice: Invoice = {
    id: invoiceId, number, memberId: member.id, memberName: member.name, memberCode: member.code ?? '', branchId: branchOf(member), day, at: ctx.now,
    items: spec.items, subtotal: b.subtotal, discount: b.discount, discountLabel: b.discount ? spec.discountLabel : '', taxPercent: s.taxPercent,
    taxLabel: s.taxLabel, taxInclusive: s.taxInclusive, tax: b.tax, total: b.total, paid: paidHere, due: b.total - paidHere, paymentIds: [paymentId],
    by: me.uid, byName: me.name
  };
  const writes: Write[] = [{ set: `payments/${paymentId}`, data: payment }, { set: `invoices/${invoiceId}`, data: invoice }, ...await payOldInvoices(store, member.id, toOld, paymentId, invoiceId)];
  await store.commit(writes);
  if (spec.promo) await store.mutate<Promo>(`promos/${spec.promo.code}`, p => ({ data: p ? { ...p, uses: p.uses + 1 } : null }));
  await closeAlerts(store, member.id, ctx.now);
  await audit(store, actorOf(me), {
    action: spec.existing ? 'payment.approve' : 'payment.create', targetType: 'payment', targetId: paymentId, branchId: branchOf(member),
    summary: `${member.name}: ${spec.kind} ${spec.plan.name}, paid ${spec.amount} (${spec.method}) of ${b.total}, ${spec.from} → ${spec.to}${dueAfter ? `, still owes ${dueAfter}` : ''}`, at: ctx.now
  });
  return { member: view(member), payment, invoice };
}

/** Price of switching to another plan today, using the unused part of the current one. */
function quote(m: Member, cur: Plan | null, next: Plan, s: GymSettings, day: string): UpgradeQuote {
  const curPlan = cur ?? { months: 1, days: 0, price: m.fee };
  const periodFrom = m.periodFrom && isDay(m.periodFrom) ? m.periodFrom : curPlan.days > 0 ? addDays(m.dueDate, -curPlan.days) : addMonths(m.dueDate, -Math.max(1, curPlan.months));
  const st = memberStatus(m, s, day).key;
  const credit = st === 'expired' || st === 'left' ? 0 : unusedCredit(cur?.price ?? m.fee, periodFrom, m.dueDate, day);
  const days = planDays(day, next);
  const extraDays = credit > next.price && next.price > 0 ? Math.floor(((credit - next.price) * days) / next.price) : 0;
  return { credit, price: next.price, charge: Math.max(0, next.price - credit), extraDays, from: day, to: addDays(planEnd(day, next), extraDays) };
}

/** Apply a dues payment (recorded at the desk, or a member's approved submission). */
async function recordDues(ctx: Ctx, me: StaffUser, s: GymSettings, m0: Member, f: { method: string; amount: number; reference: string; notes: string }, existing?: Payment) {
  const { store } = ctx.deps, day = today(s, ctx.now);
  const paymentId = existing?.id ?? memberId(12);
  let dueAfter = 0;
  const member = await updateMember(store, m0.id, cur => {
    const owed = cur.dueAmount ?? 0;
    if (f.amount > owed) throw new AppError(400, 'pay.tooMuch', 'amount', { max: owed });
    dueAfter = owed - f.amount;
    return { ...cur, dueAmount: dueAfter, dueSince: dueAfter > 0 ? cur.dueSince ?? day : '', updatedAt: ctx.now };
  });
  const payment: Payment = {
    ...(existing ?? {}),
    id: paymentId, memberId: member.id, name: member.name, amount: f.amount, method: f.method, plan: '', months: 0, from: '', to: '',
    at: existing?.at ?? ctx.now, day: existing?.day ?? day, month: (existing?.day ?? day).slice(0, 7), kind: 'dues', status: 'completed',
    reference: f.reference, notes: f.notes, receivedBy: existing?.receivedBy ?? me.uid, receivedByName: existing?.receivedByName ?? me.name,
    branchId: branchOf(member), dueAfter, ...(existing ? { verifiedBy: me.uid, verifiedAt: ctx.now } : {})
  };
  await store.commit([{ set: `payments/${paymentId}`, data: payment }, ...await payOldInvoices(store, member.id, f.amount, paymentId)]);
  await audit(store, actorOf(me), { action: existing ? 'payment.approve' : 'payment.create', targetType: 'payment', targetId: paymentId, branchId: branchOf(member), summary: `${member.name}: dues ${f.amount} (${f.method}), still owes ${dueAfter}`, at: ctx.now });
  return { member: view(member), payment };
}

async function loadSale(ctx: Ctx, me: StaffUser, memberIdStr: string, planId: string, method: string) {
  const { store } = ctx.deps;
  const s = await getSettings(store);
  checkMethod(s, method);
  const m = await memberFor(store, me, memberIdStr);
  const plans = await listPlans(store);
  const plan = planOf(plans, planId);
  if (!plan || !plan.active) throw new AppError(400, 'validation.required', 'planId');
  return { s, m, plans, plan, day: today(s, ctx.now) };
}

/** Payments the staff member may see (branch scope). */
const paymentInScope = (me: StaffUser, p: Payment) => inScope(me, p.branchId || MAIN_BRANCH);

const MEMBER_FIELDS = ['name', 'phone', 'email', 'gender', 'dob', 'address', 'emergencyName', 'emergencyPhone', 'health', 'goal', 'source', 'planId', 'fee', 'joined', 'dueDate', 'trainerId', 'branchId', 'tags', 'note', 'waiverSigned', 'consentWhatsapp'] as const;

/* ---------- actions ---------- */
const MEMBER_OPS = {
  /** Active trainers (for the member form), without needing the staff screen's rights. */
  'staff.trainers': {
    perm: 'members.view',
    async run(ctx, _i, me) {
      const all = (await ctx.deps.store.query<StaffUser>('users', { where: [['role', '==', 'trainer']] })).map(d => d.data);
      return { trainers: all.filter(u => u.active && (me.role === 'owner' || u.branchIds.some(b => me.branchIds.includes(b)))).map(u => ({ uid: u.uid, name: u.name, branchIds: u.branchIds })) };
    }
  },

  'members.list': {
    perm: 'members.view',
    async run(ctx, _i, me) {
      const { store } = ctx.deps;
      const [s, all, templates] = await Promise.all([getSettings(store), getMembers(store, 5000), getTemplates(store)]);
      const day = today(s, ctx.now);
      const mine = all.filter(m => inScope(me, branchOf(m)));
      return { members: mine.map(m => rowOf(m, s, day)), needCodes: mine.filter(m => !m.code).length, templates };
    }
  },

  'members.get': {
    perm: 'members.view',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const m = await memberFor(store, me, input.id);
      const showMoney = can(me, 'payments.record');
      const [payments, invoices, photo, templates] = await Promise.all([
        showMoney ? paymentsOf(store, m.id) : [], showMoney ? invoicesOf(store, m.id) : [],
        m.hasPhoto ? store.get<{ dataUrl: string }>(`memberPhotos/${m.id}`).then(d => d?.data.dataUrl ?? '') : '', getTemplates(store)
      ]);
      return { member: view(m), payments, invoices, checkins: [], photo, templates };
    }
  },

  'members.save': {
    perm: 'members.edit',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const f = parse(memberSchema, input);
      const s = await getSettings(store);
      await usableBranch(store, me, f.branchId);
      await checkTrainer(store, f.trainerId);
      const plan = planOf(await listPlans(store), f.planId);
      if (!plan) throw new AppError(400, 'validation.required', 'planId');
      const phoneE164 = f.phone ? toE164(f.phone, s.phoneCode) : '';
      if (f.phone && !phoneE164) throw new AppError(400, 'validation.phone', 'phone');
      const fields = { ...f, phoneE164, fee: f.fee || plan.price, tags: [...new Set(f.tags)] };

      if (typeof input.id === 'string' && input.id) {
        const before = await memberFor(store, me, input.id);
        const next = await updateMember(store, before.id, cur => ({ ...cur, ...fields, dueDate: fields.dueDate || cur.dueDate, updatedAt: ctx.now }));
        const changes = diff(before, next, [...MEMBER_FIELDS]);
        if (Object.keys(changes).length) await audit(store, actorOf(me), { action: 'member.update', targetType: 'member', targetId: next.id, branchId: branchOf(next), summary: `${next.name}: ${Object.keys(changes).join(', ')} changed`, changes, at: ctx.now });
        return { member: view(next) };
      }
      if ((await getMembers(store, 5000)).length >= MAX_MEMBERS) throw new AppError(400, 'members.tooMany', undefined, { max: MAX_MEMBERS });
      const id = memberId(10);
      const m: Member = {
        ...fields, id, dueDate: fields.dueDate || fields.joined, left: false, visits: 0, recent: [], lastIn: 0, keyV: 1,
        keyHash: hashOf(tokenOf(ctx.deps.qrSecret, id, 1)), created: ctx.now, updatedAt: ctx.now,
        code: memberCode(s.memberPrefix, await nextNumber(store, 'member')), dueAmount: 0, freezeHistory: []
      };
      if (!(await store.create(`members/${id}`, m))) throw new AppError(409, 'common.error');
      forgetMembers(store);
      await audit(store, actorOf(me), { action: 'member.create', targetType: 'member', targetId: id, branchId: f.branchId, summary: `${m.name} (${m.code}) added`, at: ctx.now });
      return { member: view(m) };
    }
  },

  'members.delete': {
    perm: 'members.delete',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const m = await memberFor(store, me, input.id);
      await store.commit([{ del: `members/${m.id}` }, { del: `memberPhotos/${m.id}` }]);
      forgetMembers(store);
      await audit(store, actorOf(me), { action: 'member.delete', targetType: 'member', targetId: m.id, branchId: branchOf(m), summary: `${m.name} (${m.code ?? m.id}) deleted; payments kept`, at: ctx.now });
      return { ok: true };
    }
  },

  'members.cancel': {
    perm: 'members.edit',
    async run(ctx, input, me) {
      const f = parse(cancelSchema, input);
      const m = await memberFor(ctx.deps.store, me, f.memberId);
      const next = await updateMember(ctx.deps.store, m.id, cur => ({ ...cur, left: true, cancelledAt: ctx.now, cancelReason: f.reason, updatedAt: ctx.now }));
      await audit(ctx.deps.store, actorOf(me), { action: 'member.cancel', targetType: 'member', targetId: m.id, branchId: branchOf(m), summary: `${m.name} cancelled: ${f.reason}`, at: ctx.now });
      return { member: view(next) };
    }
  },

  'members.restore': {
    perm: 'members.edit',
    async run(ctx, input, me) {
      const m = await memberFor(ctx.deps.store, me, input.memberId);
      const next = await updateMember(ctx.deps.store, m.id, cur => ({ ...cur, left: false, cancelReason: '', updatedAt: ctx.now }));
      await audit(ctx.deps.store, actorOf(me), { action: 'member.restore', targetType: 'member', targetId: m.id, branchId: branchOf(m), summary: `${m.name} is a member again`, at: ctx.now });
      return { member: view(next) };
    }
  },

  /** Freeze: the member is stopped at the gate during the freeze and the fee date moves forward by the same days. */
  'members.freeze': {
    perm: 'members.edit',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const f = parse(freezeSchema, input);
      const s = await getSettings(store), day = today(s, ctx.now);
      const m = await memberFor(store, me, f.memberId);
      if (f.from < day || f.from > addDays(day, 60)) throw new AppError(400, 'validation.date', 'from');
      const next = await updateMember(store, m.id, cur => {
        const st = memberStatus(cur, s, day).key;
        if (st === 'left' || st === 'expired') throw new AppError(400, 'members.cannotFreeze');
        if (cur.freeze && cur.freeze.to > day) throw new AppError(400, 'members.alreadyFrozen');
        const used = sum((cur.freezeHistory ?? []).filter(h => !cur.periodFrom || h.from >= cur.periodFrom).map(h => h.days));
        const left = s.maxFreezeDays - used;
        if (f.days > left) throw new AppError(400, 'members.freezeLimit', 'days', { days: Math.max(0, left) });
        const to = addDays(f.from, f.days);
        return {
          ...cur, freeze: { from: f.from, to }, dueDate: isDay(cur.dueDate) ? addDays(cur.dueDate, f.days) : cur.dueDate,
          freezeHistory: [...(cur.freezeHistory ?? []), { from: f.from, to, days: f.days, reason: f.reason, by: me.uid, at: ctx.now }], updatedAt: ctx.now
        };
      });
      await audit(store, actorOf(me), { action: 'member.freeze', targetType: 'member', targetId: m.id, branchId: branchOf(m), summary: `${m.name} frozen ${f.days} days from ${f.from}; fee date ${m.dueDate} → ${next.dueDate}`, at: ctx.now });
      return { member: view(next) };
    }
  },

  /** Ends a freeze early (or cancels one that has not started); unused days come off the fee date again. */
  'members.unfreeze': {
    perm: 'members.edit',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const s = await getSettings(store), day = today(s, ctx.now);
      const m = await memberFor(store, me, input.memberId);
      let unused = 0;
      const next = await updateMember(store, m.id, cur => {
        const fz = cur.freeze;
        if (!fz || fz.to <= day) throw new AppError(400, 'members.notFrozen');
        const start = fz.from > day ? fz.from : day;
        unused = daysBetween(start, fz.to);
        const hist = [...(cur.freezeHistory ?? [])];
        const last = hist[hist.length - 1];
        if (last && last.from === fz.from) {
          const days = last.days - unused;
          if (days > 0) hist[hist.length - 1] = { ...last, to: day, days }; else hist.pop();
        }
        return { ...cur, freeze: null, freezeHistory: hist, dueDate: isDay(cur.dueDate) ? addDays(cur.dueDate, -unused) : cur.dueDate, updatedAt: ctx.now };
      });
      await audit(store, actorOf(me), { action: 'member.unfreeze', targetType: 'member', targetId: m.id, branchId: branchOf(m), summary: `${m.name} unfrozen; ${unused} unused days taken off, fee date ${next.dueDate}`, at: ctx.now });
      return { member: view(next) };
    }
  },

  'members.card': {
    perm: 'members.view',
    async run(ctx, input, me) {
      const m = await memberFor(ctx.deps.store, me, input.id);
      return { token: tokenOf(ctx.deps.qrSecret, m.id, m.keyV || 1) };
    }
  },

  /** New QR card: the old one stops working at once. */
  'members.newCard': {
    perm: 'members.edit',
    async run(ctx, input, me) {
      const { store, qrSecret } = ctx.deps;
      const m = await memberFor(store, me, input.id);
      const next = await updateMember(store, m.id, cur => { const v = (cur.keyV || 1) + 1; return { ...cur, keyV: v, keyHash: hashOf(tokenOf(qrSecret, cur.id, v)), updatedAt: ctx.now }; });
      await audit(store, actorOf(me), { action: 'member.card', targetType: 'member', targetId: m.id, branchId: branchOf(m), summary: `${m.name}: new QR card, old card stopped`, at: ctx.now });
      return { token: tokenOf(qrSecret, next.id, next.keyV) };
    }
  },

  /** Photo, already made small in the browser (JPEG data URL, kept in its own document so lists stay light). */
  'members.photo': {
    perm: 'members.edit',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const m = await memberFor(store, me, input.id);
      const dataUrl = String(input.dataUrl ?? '');
      if (dataUrl && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl) || dataUrl.length > 200_000)) throw new AppError(400, 'members.photoBad');
      if (dataUrl) await store.set(`memberPhotos/${m.id}`, { dataUrl, at: ctx.now, by: me.uid }); else await store.del(`memberPhotos/${m.id}`);
      const next = await updateMember(store, m.id, cur => ({ ...cur, hasPhoto: !!dataUrl, updatedAt: ctx.now }));
      await audit(store, actorOf(me), { action: 'member.update', targetType: 'member', targetId: m.id, branchId: branchOf(m), summary: `${m.name}: photo ${dataUrl ? 'changed' : 'removed'}`, at: ctx.now });
      return { member: view(next) };
    }
  },

  /** The owner's old register: up to 300 rows at a time (name required; plan by id or name). */
  'members.import': {
    perm: 'members.edit',
    async run(ctx, input, me) {
      const { store, qrSecret } = ctx.deps;
      const s = await getSettings(store), day = today(s, ctx.now);
      const rows = (Array.isArray(input.rows) ? input.rows : []).slice(0, 300) as Record<string, unknown>[];
      const branchId = typeof input.branchId === 'string' && input.branchId ? input.branchId : me.branchIds[0] ?? MAIN_BRANCH;
      await usableBranch(store, me, branchId);
      const plans = await listPlans(store);
      const have = (await getMembers(store)).length;
      const clean = rows.map(r => ({
        name: String(r.name ?? '').replace(CONTROL, ' ').trim().slice(0, 60),
        phone: String(r.phone ?? '').replace(/[^\d+\-\s()]/g, '').trim().slice(0, 30),
        email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(r.email ?? '').trim()) ? String(r.email).trim().toLowerCase().slice(0, 120) : '',
        plan: plans.find(p => p.id === r.planId || p.name.toLowerCase() === String(r.planId ?? '').trim().toLowerCase()) ?? plans.find(p => p.active) ?? plans[0],
        fee: Number.isFinite(Number(r.fee)) && Number(r.fee) > 0 ? Math.round(Number(r.fee)) : 0,
        joined: isDay(r.joined) ? r.joined : day,
        dueDate: isDay(r.dueDate) ? r.dueDate : day,
        note: String(r.note ?? '').replace(CONTROL, ' ').trim().slice(0, 200)
      })).filter(r => r.name && r.plan);
      if (!clean.length) throw new AppError(400, 'members.importEmpty');
      if (have + clean.length > MAX_MEMBERS) throw new AppError(400, 'members.tooMany', undefined, { max: MAX_MEMBERS });
      const first = await store.mutate<{ n: number }, number>('counters/member', c => ({ data: { n: (c?.n ?? 0) + clean.length }, result: (c?.n ?? 0) + 1 })) ?? 1;
      const docs: Member[] = clean.map((r, i) => {
        const id = memberId(10);
        return {
          id, name: r.name, phone: r.phone, phoneE164: r.phone ? toE164(r.phone, s.phoneCode) : '', email: r.email, planId: r.plan!.id, fee: r.fee || r.plan!.price,
          joined: r.joined as string, dueDate: r.dueDate as string, note: r.note, left: false, visits: 0, recent: [], lastIn: 0, keyV: 1,
          keyHash: hashOf(tokenOf(qrSecret, id, 1)), created: ctx.now, updatedAt: ctx.now, code: memberCode(s.memberPrefix, first + i), branchId, dueAmount: 0, freezeHistory: []
        };
      });
      for (let i = 0; i < docs.length; i += 200) await store.commit(docs.slice(i, i + 200).map(d => ({ set: `members/${d.id}`, data: d, ifMissing: true })));
      forgetMembers(store);
      await audit(store, actorOf(me), { action: 'member.import', targetType: 'member', targetId: '', branchId, summary: `${docs.length} members imported`, at: ctx.now });
      return { count: docs.length };
    }
  },

  /**
   * One-time upgrade of members made by the classic screens: member number (GYM-0001…), branch 'main'
   * and the international phone. Up to 300 per call; the admin calls it until it says 0.
   */
  'members.migrate': {
    perm: 'settings.edit',
    async run(ctx, _i, me) {
      const { store } = ctx.deps;
      const s = await getSettings(store);
      const todo = (await getMembers(store)).filter(m => !m.code || !m.branchId).sort((a, b) => (a.created || 0) - (b.created || 0)).slice(0, 300);
      for (const m of todo) {
        await updateMember(store, m.id, async cur => ({
          ...cur, code: cur.code || memberCode(s.memberPrefix, await nextNumber(store, 'member')), branchId: cur.branchId || MAIN_BRANCH,
          phoneE164: cur.phoneE164 ?? (cur.phone ? toE164(cur.phone, s.phoneCode) : ''), dueAmount: cur.dueAmount ?? 0, updatedAt: ctx.now
        }));
      }
      if (todo.length) await audit(store, actorOf(me), { action: 'member.migrate', targetType: 'member', targetId: '', branchId: '', summary: `${todo.length} older members got a member number and branch`, at: ctx.now });
      return { updated: todo.length };
    }
  },

  'members.reminded': {
    perm: 'members.view',
    async run(ctx, input, me) {
      const kind = ['remind', 'gayab', 'welcome', 'receipt'].includes(String(input.kind)) ? String(input.kind) : 'remind';
      const m = await memberFor(ctx.deps.store, me, input.id);
      const next = await updateMember(ctx.deps.store, m.id, cur => ({ ...cur, remindedAt: ctx.now, remindKind: kind }));
      return { member: view(next) };
    }
  },

  /* ---------- plans & promo codes ---------- */
  'plans.list': { async run(ctx) { return { plans: await listPlans(ctx.deps.store) }; } },

  'plans.save': {
    perm: 'plans.manage',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const f = parse(planSchema, input);
      const plans = await listPlans(store);
      // The first save copies the classic list into plans/* so the ids members point at stay the same.
      if (!(await store.query('plans', { limit: 1 })).length) await store.commit(plans.map(p => ({ set: `plans/${p.id}`, data: { ...p, createdAt: ctx.now, updatedAt: ctx.now } })));
      const id = typeof input.id === 'string' && input.id ? input.id : '';
      const before = id ? planOf(plans, id) : null;
      if (id && !before) throw new AppError(404, 'error.notFound');
      const plan: Plan = {
        ...(before ?? { id: `p${memberId(6)}`, order: plans.length, createdAt: ctx.now }),
        name: f.name, months: f.unit === 'months' ? f.length : 0, days: f.unit === 'days' ? f.length : 0, price: f.price, admissionFee: f.admissionFee,
        type: f.type, hours: f.hours, description: f.description, visibleOnWebsite: f.visibleOnWebsite, active: f.active, updatedAt: ctx.now
      } as Plan;
      if (!plan.active && plans.filter(p => p.active && p.id !== plan.id).length === 0) throw new AppError(400, 'plans.lastOne');
      await store.set(`plans/${plan.id}`, plan);
      await mirrorPlans(store, [...plans.filter(p => p.id !== plan.id), plan].sort((a, b) => a.order - b.order));
      const changes = diff(before, plan, ['name', 'months', 'days', 'price', 'admissionFee', 'type', 'visibleOnWebsite', 'active']);
      await audit(store, actorOf(me), { action: before ? 'plan.update' : 'plan.create', targetType: 'plan', targetId: plan.id, branchId: '', summary: `Plan “${plan.name}” ${before ? 'changed' : 'added'}`, ...(before ? { changes } : {}), at: ctx.now });
      return { plan };
    }
  },

  'promos.list': {
    perm: 'plans.manage',
    async run(ctx) { return { promos: (await ctx.deps.store.query<Promo>('promos')).map(d => d.data).sort((a, b) => b.createdAt - a.createdAt) }; }
  },

  'promos.save': {
    perm: 'plans.manage',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const f = parse(promoSchema, input);
      const before = await getPromo(store, f.code);
      const promo: Promo = { ...f, uses: before?.uses ?? 0, createdAt: before?.createdAt ?? ctx.now, updatedAt: ctx.now };
      await store.set(`promos/${promo.code}`, promo);
      await audit(store, actorOf(me), { action: before ? 'promo.update' : 'promo.create', targetType: 'promo', targetId: promo.code, branchId: '', summary: `Promo ${promo.code}: ${promo.kind === 'percent' ? `${promo.value}%` : promo.value} off${promo.active ? '' : ' (off)'}`, ...(before ? { changes: diff(before, promo, ['kind', 'value', 'validTo', 'maxUses', 'planIds', 'active']) } : {}), at: ctx.now });
      return { promo };
    }
  },

  'promos.check': {
    perm: 'payments.record',
    async run(ctx, input) {
      const { store } = ctx.deps;
      const s = await getSettings(store);
      const plan = planOf(await listPlans(store), String(input.planId ?? ''));
      const promo = await getPromo(store, String(input.code ?? '').trim().toUpperCase());
      const discount = plan ? promoDiscount(promo, plan.price, plan.id, today(s, ctx.now)) : 0;
      return { discount, valid: discount > 0 };
    }
  },

  /* ---------- fees ---------- */
  'pay.sale': {
    perm: 'payments.record',
    async run(ctx, input, me) {
      const f = parse(saleSchema, input);
      const { s, m, plan, day } = await loadSale(ctx, me, f.memberId, f.planId, f.method);
      let from = f.start === 'today' ? day : f.start === 'date' ? f.startDay : renewStart(m, day);
      if (!isDay(from)) throw new AppError(400, 'validation.date', 'startDay');
      if (m.freeze && m.freeze.to > from && f.start === 'continue') from = m.dueDate; // a freeze already moved the fee date
      const items: InvoiceItem[] = [{ label: plan.name, amount: plan.price }];
      if (f.admission && plan.admissionFee > 0) items.push({ label: 'admission', amount: plan.admissionFee });
      const promo = f.promoCode ? await getPromo(ctx.deps.store, f.promoCode) : null;
      const promoOff = promoDiscount(promo, plan.price, plan.id, day);
      if (f.promoCode && !promoOff) throw new AppError(400, 'pay.promoInvalid', 'promoCode');
      const discountLabel = promoOff ? `${f.promoCode}${f.discount ? ' + discount' : ''}` : 'discount';
      return recordSale(ctx, me, s, m, {
        kind: 'membership', plan, from, to: planEnd(from, plan), items, discount: f.discount + promoOff, discountLabel, method: f.method, amount: f.amount,
        reference: f.reference, notes: f.notes, promo: promoOff ? promo : null
      });
    }
  },

  'pay.upgradeQuote': {
    perm: 'payments.record',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const s = await getSettings(store), day = today(s, ctx.now);
      const m = await memberFor(store, me, input.memberId);
      const plans = await listPlans(store);
      const next = planOf(plans, String(input.planId ?? ''));
      if (!next || !next.active) throw new AppError(400, 'validation.required', 'planId');
      if (memberStatus(m, s, day).key === 'frozen') throw new AppError(400, 'members.frozenNow');
      return { quote: quote(m, planOf(plans, m.planId), next, s, day) };
    }
  },

  /** Plan change today: the unused part of the current plan is credited (pro-rated). */
  'pay.upgrade': {
    perm: 'payments.record',
    async run(ctx, input, me) {
      const f = parse(upgradeSchema, input);
      const { s, m, plans, plan, day } = await loadSale(ctx, me, f.memberId, f.planId, f.method);
      if (plan.id === m.planId) throw new AppError(400, 'pay.samePlan', 'planId');
      if (memberStatus(m, s, day).key === 'frozen') throw new AppError(400, 'members.frozenNow');
      const q = quote(m, planOf(plans, m.planId), plan, s, day);
      const items: InvoiceItem[] = [{ label: plan.name, amount: plan.price }];
      if (q.credit) items.push({ label: 'credit', amount: -Math.min(q.credit, plan.price) });
      return recordSale(ctx, me, s, m, { kind: 'upgrade', plan, from: q.from, to: q.to, items, discount: f.discount, discountLabel: 'discount', method: f.method, amount: f.amount, reference: f.reference, notes: f.notes });
    }
  },

  'pay.dues': {
    perm: 'payments.record',
    async run(ctx, input, me) {
      const f = parse(duesSchema, input);
      const s = await getSettings(ctx.deps.store);
      checkMethod(s, f.method);
      const m = await memberFor(ctx.deps.store, me, f.memberId);
      return recordDues(ctx, me, s, m, f);
    }
  },

  /** Money given back, recorded by hand (a negative payment). The membership itself is not changed. */
  'pay.refund': {
    perm: 'payments.refund',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const f = parse(refundSchema, input);
      const s = await getSettings(store), day = today(s, ctx.now);
      checkMethod(s, f.method);
      const m = await memberFor(store, me, f.memberId);
      if (f.paymentId) {
        const orig = (await store.get<Payment>(`payments/${f.paymentId}`))?.data;
        if (!orig || orig.memberId !== m.id || !counts(orig) || orig.amount <= 0) throw new AppError(400, 'validation.invalid', 'paymentId');
        if (f.amount > orig.amount) throw new AppError(400, 'pay.tooMuch', 'amount', { max: orig.amount });
      }
      const payment: Payment = {
        id: memberId(12), memberId: m.id, name: m.name, amount: -f.amount, method: f.method, plan: '', months: 0, from: '', to: '', at: ctx.now, day, month: day.slice(0, 7),
        kind: 'refund', status: 'completed', notes: f.reason, receivedBy: me.uid, receivedByName: me.name, branchId: branchOf(m), refundOf: f.paymentId, dueAfter: m.dueAmount ?? 0
      };
      await store.set(`payments/${payment.id}`, payment);
      await audit(store, actorOf(me), { action: 'payment.refund', targetType: 'payment', targetId: payment.id, branchId: branchOf(m), summary: `${m.name}: refund ${f.amount} (${f.method}) — ${f.reason}`, at: ctx.now });
      return { member: view(m), payment };
    }
  },

  'pay.list': {
    perm: 'reports.view',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const s = await getSettings(store), day = today(s, ctx.now);
      const to = isDay(input.to) ? input.to : day;
      let from = isDay(input.from) ? input.from : to.slice(0, 8) + '01';
      if (from > to) throw new AppError(400, 'validation.date', 'from');
      if (daysBetween(from, to) > 366) from = addDays(to, -366);
      const list = (await store.query<Payment>('payments', { where: [['day', '>=', from], ['day', '<=', to]] })).map(d => d.data);
      return { payments: list.filter(p => paymentInScope(me, p)).sort((a, b) => b.at - a.at) };
    }
  },

  /** Who owes money: unpaid parts of payments, and members whose fee date passed (up to 60 days back). */
  'pay.duesList': {
    perm: 'payments.record',
    async run(ctx, _i, me) {
      const { store } = ctx.deps;
      const s = await getSettings(store), day = today(s, ctx.now);
      return { rows: duesRows((await getMembers(store, 5000)).filter(m => inScope(me, branchOf(m))), s, day) };
    }
  },

  'pay.pending': {
    perm: 'payments.verify',
    async run(ctx, _i, me) {
      const list = (await ctx.deps.store.query<Payment>('payments', { where: [['status', '==', 'pending_verification']] })).map(d => d.data);
      return { payments: list.filter(p => paymentInScope(me, p)).sort((a, b) => a.at - b.at) };
    }
  },

  /** A member's own payment (phase 3 portal) is checked: approving applies it like a desk payment. */
  'pay.approve': {
    perm: 'payments.verify',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const p = (await store.get<Payment>(`payments/${String(input.paymentId ?? '')}`))?.data;
      if (!p || p.status !== 'pending_verification' || !paymentInScope(me, p)) throw new AppError(404, 'error.notFound');
      const s = await getSettings(store), day = today(s, ctx.now);
      const m = await memberFor(store, me, p.memberId);
      if (p.kind === 'dues') return { payment: (await recordDues(ctx, me, s, m, { method: p.method, amount: p.amount, reference: p.reference ?? '', notes: p.notes ?? '' }, p)).payment };
      const plan = planOf(await listPlans(store), p.planId ?? m.planId);
      if (!plan) throw new AppError(400, 'validation.required', 'planId');
      let from = renewStart(m, day);
      if (m.freeze && m.freeze.to > from) from = m.dueDate;
      const r = await recordSale(ctx, me, s, m, { kind: 'membership', plan, from, to: planEnd(from, plan), items: [{ label: plan.name, amount: plan.price }], discount: 0, discountLabel: '', method: p.method, amount: p.amount, reference: p.reference ?? '', notes: p.notes ?? '', existing: p });
      return { payment: r.payment };
    }
  },

  'pay.reject': {
    perm: 'payments.verify',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const f = parse(rejectSchema, input);
      const p = (await store.get<Payment>(`payments/${f.paymentId}`))?.data;
      if (!p || p.status !== 'pending_verification' || !paymentInScope(me, p)) throw new AppError(404, 'error.notFound');
      const next: Payment = { ...p, status: 'rejected', rejectReason: f.reason, verifiedBy: me.uid, verifiedAt: ctx.now };
      await store.set(`payments/${p.id}`, next);
      await audit(store, actorOf(me), { action: 'payment.reject', targetType: 'payment', targetId: p.id, branchId: p.branchId ?? MAIN_BRANCH, summary: `${p.name}: payment ${p.amount} (${p.method}) rejected — ${f.reason}`, at: ctx.now });
      return { payment: next };
    }
  },

  'receipt.get': {
    perm: 'payments.record',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      let payment = input.paymentId ? (await store.get<Payment>(`payments/${String(input.paymentId)}`))?.data ?? null : null;
      const invId = input.invoiceId ? String(input.invoiceId) : payment?.invoiceId;
      const invoice = invId ? (await store.get<Invoice>(`invoices/${invId}`))?.data ?? null : null;
      if (!payment && invoice?.paymentIds[0]) payment = (await store.get<Payment>(`payments/${invoice.paymentIds[0]}`))?.data ?? null;
      const owner = payment?.memberId ?? invoice?.memberId;
      if (!owner || !isMemberId(owner)) throw new AppError(404, 'error.notFound');
      const m = await memberFor(store, me, owner).catch(() => null);
      const branch = invoice?.branchId ?? payment?.branchId ?? MAIN_BRANCH;
      if (!inScope(me, branch)) throw new AppError(404, 'error.notFound');
      return { payment, invoice, member: { name: m?.name ?? payment?.name ?? invoice?.memberName ?? '', code: m?.code ?? invoice?.memberCode ?? '', phone: m?.phoneE164 || m?.phone || '' } };
    }
  }
} satisfies Partial<Record<Action, Def>>;

export const OPS = { ...MEMBER_OPS, ...GATE_OPS, ...SCREEN_OPS, ...WEB_OPS, ...DESK_OPS, ...PORTAL_ADMIN_OPS } satisfies Record<Exclude<Action, Phase1Action>, Def>;
type Phase1Action = 'auth.status' | 'auth.setup' | 'auth.login' | 'auth.logout' | 'auth.forgot' | 'me.update' | 'me.password' | 'settings.save' | 'branches.list' | 'branches.save' | 'branches.setActive' | 'staff.list' | 'staff.invite' | 'staff.update' | 'staff.resend' | 'audit.list';
