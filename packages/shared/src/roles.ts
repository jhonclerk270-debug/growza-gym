/**
 * Who may do what. The server checks these on every request (the real protection);
 * the admin site uses the same table to hide buttons and block routes.
 */
import type { StaffRole, StaffUser } from './types.js';

export const PERMISSIONS = [
  'settings.view', 'settings.edit',
  'branches.manage',
  'staff.view', 'staff.manage',
  'audit.view',
  'members.view', 'members.edit', 'members.delete',
  'plans.manage',
  'payments.record', 'payments.verify', 'payments.refund', 'payments.delete',
  'checkin.use',
  'reports.view',
  'expenses.manage', 'payroll.manage',
  'leads.manage', 'classes.manage',
  'trainer.self'
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const all = new Set<Permission>(PERMISSIONS);
const without = (...p: Permission[]) => new Set<Permission>(PERMISSIONS.filter(x => !p.includes(x)));

export const ROLE_PERMISSIONS: Record<StaffRole, ReadonlySet<Permission>> = {
  owner: all,
  // Everything for their branches, except gym-wide settings, branches and the audit log.
  manager: without('settings.edit', 'branches.manage', 'audit.view', 'trainer.self'),
  receptionist: new Set<Permission>(['settings.view', 'members.view', 'members.edit', 'payments.record', 'checkin.use', 'leads.manage', 'classes.manage']),
  trainer: new Set<Permission>(['settings.view', 'trainer.self', 'checkin.use'])
};

export const can = (u: Pick<StaffUser, 'role' | 'active'> | null | undefined, p: Permission): boolean =>
  !!u && u.active && ROLE_PERMISSIONS[u.role].has(p);

/** Roles this person may give to others. A manager can add receptionists and trainers only. */
export const assignableRoles = (actor: Pick<StaffUser, 'role'>): StaffRole[] =>
  actor.role === 'owner' ? ['owner', 'manager', 'receptionist', 'trainer'] : actor.role === 'manager' ? ['receptionist', 'trainer'] : [];

/** May `actor` change `target`'s account? (never their own role, never an equal or higher role unless owner) */
export function canManageStaff(actor: Pick<StaffUser, 'uid' | 'role' | 'branchIds' | 'active'>, target: Pick<StaffUser, 'uid' | 'role' | 'branchIds'>): boolean {
  if (!can(actor, 'staff.manage')) return false;
  if (actor.role === 'owner') return true;
  if (actor.uid === target.uid) return false;
  return assignableRoles(actor).includes(target.role) && target.branchIds.some(b => actor.branchIds.includes(b));
}

/** Branches this person may see. 'all' = every branch. */
export const branchScope = (u: Pick<StaffUser, 'role' | 'branchIds'>): 'all' | string[] => (u.role === 'owner' ? 'all' : u.branchIds);

export const inScope = (u: Pick<StaffUser, 'role' | 'branchIds'>, branchId: string): boolean => {
  const s = branchScope(u);
  return s === 'all' || s.includes(branchId);
};
