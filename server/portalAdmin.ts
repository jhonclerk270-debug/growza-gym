/**
 * Phase 3B, staff side: give a member a login for the member app (/me), send it again, or switch it off.
 * The invite makes a Firebase login with a random password and emails the member a "set your password" link;
 * the member then signs in at /me. Nobody (staff included) ever sees or types the member's password.
 */
import { randomBytes } from 'node:crypto';
import { type Action, type MemberLogin, type StaffUser } from '../packages/shared/src/index.js';
import { type Def, actorOf } from './def.js';
import { branchOf, memberFor } from './gym.js';
import { AppError } from './http.js';
import { loginByEmail } from './portal.js';
import { audit } from './repo.js';
import type { DocStore } from './store.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const loginsOf = async (store: DocStore, memberIdStr: string) =>
  (await store.query<MemberLogin>('memberLogins', { where: [['memberId', '==', memberIdStr]] })).map(d => d.data).sort((a, b) => b.invitedAt - a.invitedAt);

export const PORTAL_ADMIN_OPS = {
  'members.app': {
    perm: 'members.view',
    async run(ctx, input, me) {
      const m = await memberFor(ctx.deps.store, me, input.id);
      return { login: (await loginsOf(ctx.deps.store, m.id)).find(l => l.active) ?? null };
    }
  },

  'members.appInvite': {
    perm: 'members.edit',
    async run(ctx, input, me) {
      const { store, identity } = ctx.deps;
      const m = await memberFor(store, me, input.id);
      const email = String(m.email ?? '').trim().toLowerCase();
      if (!EMAIL.test(email)) throw new AppError(400, 'portal.needEmail');
      if (email === ctx.deps.serverEmail.toLowerCase()) throw new AppError(400, 'portal.emailTaken');
      const staff = (await store.query<StaffUser>('users', { where: [['email', '==', email]], limit: 1 }))[0];
      if (staff) throw new AppError(400, 'portal.emailStaff');
      const mine = await loginsOf(store, m.id);
      const same = await loginByEmail(store, email);
      if (same && same.memberId !== m.id) throw new AppError(400, 'portal.emailOther');

      let login: MemberLogin;
      if (same) {
        // Already has this login: switch it on (if it was off) and send the link again.
        login = { ...same, active: true, invitedAt: ctx.now, invitedBy: me.uid };
        await store.set(`memberLogins/${login.uid}`, login);
      } else {
        const made = await identity.createUser(email, randomBytes(24).toString('base64url'));
        if (made === 'exists') throw new AppError(409, 'portal.emailTaken');
        login = { uid: made.uid, memberId: m.id, email, sv: 1, active: true, invitedAt: ctx.now, invitedBy: me.uid, lastLoginAt: 0 };
        await store.set(`memberLogins/${login.uid}`, login);
      }
      // An older login of this member under another email stops working.
      for (const old of mine.filter(l => l.uid !== login.uid && l.active)) await store.set(`memberLogins/${old.uid}`, { ...old, active: false, sv: old.sv + 1 });
      await identity.sendReset(email, '/me');
      await audit(store, actorOf(me), { action: 'member.appInvite', targetType: 'member', targetId: m.id, branchId: branchOf(m), summary: `${m.name}: member app invite sent to ${email}`, at: ctx.now });
      return { login };
    }
  },

  'members.appOff': {
    perm: 'members.edit',
    async run(ctx, input, me) {
      const { store } = ctx.deps;
      const m = await memberFor(store, me, input.id);
      const on = (await loginsOf(store, m.id)).filter(l => l.active);
      for (const l of on) await store.set(`memberLogins/${l.uid}`, { ...l, active: false, sv: l.sv + 1 });
      if (on.length) await audit(store, actorOf(me), { action: 'member.appOff', targetType: 'member', targetId: m.id, branchId: branchOf(m), summary: `${m.name}: member app switched off`, at: ctx.now });
      return { ok: true as const };
    }
  }
} satisfies Partial<Record<Action, Def>>;
