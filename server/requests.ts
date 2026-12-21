/**
 * Phase 3C, staff side: what members asked for in the member app (freeze, new details), and who has the app.
 * A request changes nothing until staff approve it. Approving claims the request first (so two people can not
 * both apply it) and puts it back to "waiting" when the change itself is refused.
 */
import {
  type Action, type AppRow, dayIn, inScope, type MemberLogin, type MemberRequest, requestRejectSchema, type StaffUser, toE164
} from '../packages/shared/src/index.js';
import { actorOf, type Def, parse } from './def.js';
import { freezeMember } from './freeze.js';
import { branchOf, getMembers, memberFor, updateMember } from './gym.js';
import { AppError } from './http.js';
import { audit, diff, getSettings } from './repo.js';
import type { DocStore } from './store.js';

const ID = /^[a-z0-9]{12}$/;
const pendingFor = async (store: DocStore, me: StaffUser) =>
  (await store.query<MemberRequest>('memberRequests', { where: [['status', '==', 'pending']] })).map(d => d.data).filter(r => inScope(me, r.branchId));

/** Marks a waiting request as decided; throws when it is not waiting any more. Returns it as it was before. */
async function decide(store: DocStore, me: StaffUser, id: unknown, status: 'approved' | 'rejected', now: number, reason = ''): Promise<MemberRequest> {
  if (typeof id !== 'string' || !ID.test(id)) throw new AppError(404, 'error.notFound');
  let before: MemberRequest | null = null;
  await store.mutate<MemberRequest>(`memberRequests/${id}`, cur => {
    if (!cur || !inScope(me, cur.branchId)) throw new AppError(404, 'error.notFound');
    if (cur.status !== 'pending') throw new AppError(409, 'req.gone');
    before = cur;
    return { data: { ...cur, status, reason, decidedAt: now, decidedByName: me.name } };
  });
  if (!before) throw new AppError(404, 'error.notFound');
  return before;
}

export const REQUEST_OPS = {
  'requests.list': {
    perm: 'members.edit',
    async run(ctx, _input, me) {
      const { store } = ctx.deps;
      const [pending, latest] = await Promise.all([
        pendingFor(store, me),
        store.query<MemberRequest>('memberRequests', { orderBy: ['at', 'desc'], limit: 100 }).then(l => l.map(d => d.data))
      ]);
      return {
        pending: pending.sort((a, b) => a.at - b.at),
        done: latest.filter(r => (r.status === 'approved' || r.status === 'rejected') && inScope(me, r.branchId)).sort((a, b) => b.decidedAt - a.decidedAt).slice(0, 30)
      };
    }
  },

  'requests.count': { perm: 'members.edit', async run(ctx, _input, me) { return { n: (await pendingFor(ctx.deps.store, me)).length }; } },

  'requests.approve': {
    perm: 'members.edit',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const r = await decide(store, me, input.id, 'approved', ctx.now);
      try {
        const m = await memberFor(store, me, r.memberId);
        const s = await getSettings(store);
        if (r.kind === 'freeze') {
          // Approved after the asked day: the freeze starts today, for the same number of days.
          const day = dayIn(s.timeZone, ctx.now);
          await freezeMember(ctx, me, { memberId: m.id, from: r.from < day ? day : r.from, days: r.days, reason: r.note || 'Asked in the member app' });
        } else {
          const phone = r.changes.phone;
          const phoneE164 = phone ? toE164(phone, s.phoneCode) : '';
          if (phone && !phoneE164) throw new AppError(400, 'validation.phone', 'phone');
          const next = await updateMember(store, m.id, cur => ({ ...cur, ...r.changes, ...(phone ? { phoneE164 } : {}), updatedAt: ctx.now }));
          await audit(store, actorOf(me), { action: 'member.update', targetType: 'member', targetId: m.id, branchId: branchOf(m), summary: `${next.name}: details changed (asked in the member app)`, changes: diff(m, next, ['name', 'phone', 'address', 'emergencyName', 'emergencyPhone']), at: ctx.now });
        }
      } catch (e) {
        await store.set(`memberRequests/${r.id}`, r); // nothing was changed: it is waiting again
        throw e;
      }
      return { ok: true as const };
    }
  },

  'requests.reject': {
    perm: 'members.edit',
    async run(ctx, input, me) {
      const f = parse(requestRejectSchema, input);
      const r = await decide(ctx.deps.store, me, f.id, 'rejected', ctx.now, f.reason);
      await audit(ctx.deps.store, actorOf(me), { action: 'member.requestReject', targetType: 'member', targetId: r.memberId, branchId: r.branchId, summary: `${r.name}: ${r.kind} request not accepted: ${f.reason}`, at: ctx.now });
      return { ok: true as const };
    }
  },

  /** Every current member with the state of their member app login. */
  'members.apps': {
    perm: 'members.view',
    async run(ctx, _input, me) {
      const { store } = ctx.deps;
      const [members, logins] = await Promise.all([getMembers(store), store.query<MemberLogin>('memberLogins').then(l => l.map(d => d.data))]);
      const on = new Map(logins.filter(l => l.active).map(l => [l.memberId, l]));
      const rows: AppRow[] = members.filter(m => !m.left && inScope(me, branchOf(m))).map(m => {
        const l = on.get(m.id);
        return { id: m.id, code: m.code ?? '', name: m.name, email: l?.email ?? m.email ?? '', state: !l ? 'none' : l.lastLoginAt ? 'using' : 'invited', invitedAt: l?.invitedAt ?? 0, lastLoginAt: l?.lastLoginAt ?? 0 };
      });
      return { rows: rows.sort((a, b) => b.lastLoginAt - a.lastLoginAt || b.invitedAt - a.invitedAt || a.name.localeCompare(b.name)) };
    }
  }
} satisfies Partial<Record<Action, Def>>;
