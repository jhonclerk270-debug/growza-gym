/** Freezing a membership: used by the desk (members.freeze) and when staff approve a freeze asked for in the member app. */
import { addDays, dayIn, type GymSettings, isDay, type Member, memberStatus, type StaffUser } from '../packages/shared/src/index.js';
import { actorOf, type Ctx } from './def.js';
import { branchOf, memberFor, updateMember } from './gym.js';
import { AppError } from './http.js';
import { audit, getSettings } from './repo.js';

/** Freeze days still allowed in the member's current paid period. */
export function freezeDaysLeft(m: Pick<Member, 'freezeHistory' | 'periodFrom'>, s: Pick<GymSettings, 'maxFreezeDays'>): number {
  const used = (m.freezeHistory ?? []).filter(h => !m.periodFrom || h.from >= m.periodFrom).reduce((a, h) => a + h.days, 0);
  return Math.max(0, s.maxFreezeDays - used);
}

/** Throws the reason when this freeze is not allowed. */
export function checkFreeze(m: Member, s: GymSettings, day: string, from: string, days: number) {
  if (!isDay(from) || from < day || from > addDays(day, 60)) throw new AppError(400, 'validation.date', 'from');
  const st = memberStatus(m, s, day).key;
  if (st === 'left' || st === 'expired') throw new AppError(400, 'members.cannotFreeze');
  if (m.freeze && m.freeze.to > day) throw new AppError(400, 'members.alreadyFrozen');
  const left = freezeDaysLeft(m, s);
  if (days > left) throw new AppError(400, 'members.freezeLimit', 'days', { days: left });
}

/** The member is stopped at the gate during the freeze and the fee date moves forward by the same days. */
export async function freezeMember(ctx: Ctx, me: StaffUser, f: { memberId: string; from: string; days: number; reason: string }): Promise<Member> {
  const { store } = ctx.deps;
  const s = await getSettings(store), day = dayIn(s.timeZone, ctx.now);
  const m = await memberFor(store, me, f.memberId);
  const next = await updateMember(store, m.id, cur => {
    checkFreeze(cur, s, day, f.from, f.days);
    const to = addDays(f.from, f.days);
    return {
      ...cur, freeze: { from: f.from, to }, dueDate: isDay(cur.dueDate) ? addDays(cur.dueDate, f.days) : cur.dueDate,
      freezeHistory: [...(cur.freezeHistory ?? []), { from: f.from, to, days: f.days, reason: f.reason, by: me.uid, at: ctx.now }], updatedAt: ctx.now
    };
  });
  await audit(store, actorOf(me), { action: 'member.freeze', targetType: 'member', targetId: m.id, branchId: branchOf(m), summary: `${m.name} frozen ${f.days} days from ${f.from}; fee date ${m.dueDate} → ${next.dueDate}`, at: ctx.now });
  return next;
}
