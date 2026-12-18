/** Staff accounts: invite by email, change role / branches, switch off, resend password link. */
import { assignableRoles, canManageStaff, type StaffRole, staffInviteSchema, staffUpdateSchema, type StaffView } from '@gym/shared';
import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { useAuth, useSession } from '../auth';
import { useForm } from '../form';
import { useT } from '../i18n';
import { Chips, Confirm, Empty, Field, LoadError, Modal, Skeleton, TextField, useErrorText, useLoad, useToast } from '../ui';

export function StaffPage() {
  const t = useT(), auth = useAuth(), { user: me, branches } = useSession(), toast = useToast(), errText = useErrorText();
  const manage = auth.can('staff.manage');
  const { data, error, reload, setData } = useLoad(() => api('staff.list').then(r => r.staff));
  const [editing, setEditing] = useState<StaffView | 'new' | null>(null);
  const [offing, setOffing] = useState<StaffView | null>(null);
  const branchName = (id: string) => branches.find(b => b.id === id)?.name ?? id;

  const saved = (u: StaffView) => setData(l => { const list = l ?? []; return list.some(x => x.uid === u.uid) ? list.map(x => (x.uid === u.uid ? u : x)) : [...list, u]; });
  async function setActive(u: StaffView, active: boolean) {
    try {
      saved((await api('staff.update', { uid: u.uid, name: u.name, phone: u.phone, role: u.role, branchIds: u.branchIds, active })).user);
      toast(t('common.saved')); setOffing(null);
    } catch (e) { toast(errText(e).text, 'bad'); }
  }
  async function resend(u: StaffView) {
    try { await api('staff.resend', { uid: u.uid }); toast(t('staff.resent')); } catch (e) { toast(errText(e).text, 'bad'); }
  }

  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton />;
  return (
    <div className="stack">
      {manage && <div className="row end"><button type="button" className="btn primary" onClick={() => setEditing('new')}>+ {t('staff.invite')}</button></div>}
      {data.length === 0 ? <Empty text={t('common.none')} /> : (
        <ul className="list">
          {data.map(u => {
            const mine = u.uid === me.uid, can = manage && !mine && canManageStaff({ ...me, active: me.active }, u);
            return (
              <li key={u.uid} className={u.active ? '' : 'off'}>
                <div className="grow">
                  <b>{u.name}</b> {mine && <span className="pill">{t('staff.you')}</span>} <span className="pill role">{t(`role.${u.role}`)}</span> {!u.active && <span className="pill">{t('common.inactive')}</span>}
                  <small className="muted">{u.email} · {u.role === 'owner' ? t('common.all') : u.branchIds.map(branchName).join(', ')}</small>
                </div>
                {can && <div className="row">
                  <button type="button" className="btn ghost sm" onClick={() => setEditing(u)}>{t('common.edit')}</button>
                  <button type="button" className="btn ghost sm" onClick={() => void resend(u)}>{t('staff.resend')}</button>
                  {u.active
                    ? <button type="button" className="btn ghost sm" onClick={() => setOffing(u)}>{t('staff.switchOff')}</button>
                    : <button type="button" className="btn ghost sm" onClick={() => void setActive(u, true)}>{t('staff.switchOn')}</button>}
                </div>}
              </li>
            );
          })}
        </ul>
      )}
      {editing && <StaffForm user={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
        onSaved={(u, isNew) => { saved(u); setEditing(null); toast(isNew ? t('staff.invited', { name: u.name }) : t('common.saved')); }} />}
      {offing && <Confirm danger text={t('staff.switchOffConfirm', { name: offing.name })} onNo={() => setOffing(null)} onYes={() => setActive(offing, false)} />}
    </div>
  );
}

function StaffForm({ user, onClose, onSaved }: { user: StaffView | null; onClose(): void; onSaved(u: StaffView, isNew: boolean): void }) {
  const t = useT(), { user: me, branches } = useSession();
  const roles = assignableRoles(me);
  const myBranches = branches.filter(b => b.active && (me.role === 'owner' || me.branchIds.includes(b.id)));
  const f = useForm({
    name: user?.name ?? '', email: user?.email ?? '', phone: user?.phone ?? '',
    role: (user?.role ?? roles[roles.length - 1] ?? 'receptionist') as StaffRole,
    branchIds: user?.branchIds ?? (myBranches.length === 1 ? [myBranches[0]!.id] : []),
    active: user?.active ?? true
  });
  const [err, setErr] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    if (user) {
      const v = f.check(staffUpdateSchema); if (!v) return;
      setErr(await f.submit(async () => onSaved((await api('staff.update', { ...v, uid: user.uid })).user, false)));
    } else {
      const v = f.check(staffInviteSchema); if (!v) return;
      setErr(await f.submit(async () => onSaved((await api('staff.invite', v)).user, true)));
    }
  }
  const tf = { form: f.form, set: f.set, errors: f.errors };
  return (
    <Modal title={user ? t('staff.edit') : t('staff.invite')} onClose={onClose}>
      <form noValidate onSubmit={save}>
        {!user && <p className="muted">{t('staff.inviteHelp')}</p>}
        <TextField {...tf} name="name" label={t('staff.name')} maxLength={60} autoFocus />
        {user ? <p className="muted">{user.email}</p> : <TextField {...tf} name="email" label={t('staff.email')} type="email" maxLength={120} />}
        <TextField {...tf} name="phone" label={t('staff.phone')} type="tel" maxLength={30} />
        <Field label={t('staff.role')} error={f.errors.role}>
          {id => <select id={id} value={f.form.role} onChange={e => f.set('role', e.target.value as StaffRole)}>
            {roles.map(r => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
          </select>}
        </Field>
        <p className="muted sm">{t(`role.${f.form.role}Help`)}</p>
        <Chips multi label={t('staff.branches')} value={f.form.branchIds} onChange={v => f.set('branchIds', v)}
          options={myBranches.map(b => ({ value: b.id, label: b.name }))} />
        {f.errors.branchIds && <small className="err" role="alert">{f.errors.branchIds}</small>}
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={f.busy}>{f.busy ? t('common.saving') : t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}
