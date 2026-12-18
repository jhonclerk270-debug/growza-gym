import { type Branch, branchSchema } from '@gym/shared';
import { type FormEvent, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { useForm } from '../form';
import { useT } from '../i18n';
import { Confirm, Empty, LoadError, Modal, Skeleton, TextField, useErrorText, useLoad, useToast } from '../ui';

export function BranchesPage() {
  const t = useT(), auth = useAuth(), toast = useToast(), errText = useErrorText();
  const manage = auth.can('branches.manage');
  const { data, error, reload, setData } = useLoad(() => api('branches.list').then(r => r.branches));
  const [editing, setEditing] = useState<Branch | 'new' | null>(null);
  const [closing, setClosing] = useState<Branch | null>(null);

  function saved(b: Branch) {
    setData(l => { const list = l ?? []; return list.some(x => x.id === b.id) ? list.map(x => (x.id === b.id ? b : x)) : [...list, b]; });
    auth.update(s => ({ ...s, branches: s.branches.some(x => x.id === b.id) ? s.branches.map(x => (x.id === b.id ? b : x)) : [...s.branches, b] }));
  }
  async function setActive(b: Branch, active: boolean) {
    try { saved((await api('branches.setActive', { id: b.id, active })).branch); toast(t('common.saved')); setClosing(null); } catch (e) { toast(errText(e).text, 'bad'); }
  }

  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton />;
  return (
    <div className="stack">
      {manage && <div className="row end"><button type="button" className="btn primary" onClick={() => setEditing('new')}>+ {t('branches.add')}</button></div>}
      {data.length === 0 ? <Empty text={t('common.none')} /> : (
        <ul className="list">
          {data.map(b => (
            <li key={b.id} className={b.active ? '' : 'off'}>
              <div className="grow">
                <b>{b.name}</b> {!b.active && <span className="pill">{t('common.inactive')}</span>}
                <small className="muted">{[b.address, b.phone, b.hours].filter(Boolean).join(' · ')}</small>
              </div>
              {manage && <div className="row">
                <button type="button" className="btn ghost sm" onClick={() => setEditing(b)}>{t('common.edit')}</button>
                {b.active
                  ? <button type="button" className="btn ghost sm" onClick={() => setClosing(b)}>{t('branches.archive')}</button>
                  : <button type="button" className="btn ghost sm" onClick={() => void setActive(b, true)}>{t('branches.restore')}</button>}
              </div>}
            </li>
          ))}
        </ul>
      )}
      {editing && <BranchForm branch={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={b => { saved(b); setEditing(null); toast(t('common.saved')); }} />}
      {closing && <Confirm danger text={t('branches.archiveConfirm', { name: closing.name })} onNo={() => setClosing(null)} onYes={() => setActive(closing, false)} />}
    </div>
  );
}

function BranchForm({ branch, onClose, onSaved }: { branch: Branch | null; onClose(): void; onSaved(b: Branch): void }) {
  const t = useT();
  const f = useForm({ name: branch?.name ?? '', address: branch?.address ?? '', phone: branch?.phone ?? '', hours: branch?.hours ?? '', capacity: String(branch?.capacity ?? 0) });
  const [err, setErr] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const v = f.check(branchSchema); if (!v) return;
    setErr(await f.submit(async () => onSaved((await api('branches.save', { ...v, ...(branch ? { id: branch.id } : {}) })).branch)));
  }
  const tf = { form: f.form, set: f.set, errors: f.errors };
  return (
    <Modal title={branch ? t('branches.edit') : t('branches.add')} onClose={onClose}>
      <form noValidate onSubmit={save}>
        <TextField {...tf} name="name" label={t('branches.name')} maxLength={60} autoFocus />
        <TextField {...tf} name="address" label={t('branches.address')} maxLength={200} />
        <TextField {...tf} name="phone" label={t('branches.phone')} type="tel" maxLength={30} />
        <TextField {...tf} name="hours" label={t('branches.hours')} maxLength={200} />
        <TextField {...tf} name="capacity" label={t('branches.capacity')} type="number" min={0} max={10000} />
        {err && <p className="banner bad" role="alert">{err}</p>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>{t('common.cancel')}</button>
          <button className="btn primary" disabled={f.busy}>{f.busy ? t('common.saving') : t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}
