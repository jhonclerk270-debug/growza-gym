/** One member: overview, payments & invoices, attendance, freezes; every action on the member. */
import { addDays, type MemberView, memberStatus, type Payment, paymentKind, paymentStatus, toE164, waLink } from '@gym/shared';
import { type ChangeEvent, type ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth, useSession } from '../auth';
import { cardLink, QrCode, shrinkPhoto, StatusPill, useAgo, useFmt, useGym, useStatusText, useToday, useWhatsApp } from '../gym';
import { useT } from '../i18n';
import { Confirm, Empty, LoadError, Modal, Skeleton, useErrorText, useLoad, useToast } from '../ui';
import { MemberForm } from './MemberForm';
import { CancelDialog, DuesDialog, FreezeDialog, RefundDialog, SaleDialog, UpgradeDialog } from './PayDialogs';

type Tab = 'overview' | 'payments' | 'attendance' | 'freezes';
type Dialog = 'edit' | 'sale' | 'upgrade' | 'dues' | 'refund' | 'freeze' | 'cancel' | 'card' | 'delete' | 'unfreeze' | 'newCard' | null;

export function MemberProfilePage() {
  const { id = '' } = useParams(), [params, setParams] = useSearchParams();
  const t = useT(), auth = useAuth(), nav = useNavigate(), toast = useToast(), errText = useErrorText();
  const { settings, branches } = useSession(), gym = useGym(), fmt = useFmt(), stText = useStatusText(), ago = useAgo(), today = useToday(), wa = useWhatsApp();
  const { data, error, reload, setData } = useLoad(() => api('members.get', { id }), [id]);
  const [tab, setTab] = useState<Tab>('overview');
  const [dialog, setDialog] = useState<Dialog>(null);

  useEffect(() => {
    if (params.get('pay') === '1' && data) { setDialog('sale'); setParams({}, { replace: true }); }
  }, [params, data, setParams]);

  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={5} />;
  const m = data.member;
  const st = memberStatus(m, settings, today);
  const setMember = (member: MemberView) => setData(d => (d ? { ...d, member } : d));
  const afterPay = () => { reload(); };
  const canPay = auth.can('payments.record'), canEdit = auth.can('members.edit');
  const trainer = gym.trainers.find(x => x.uid === m.trainerId)?.name;
  const branch = branches.find(b => b.id === (m.branchId || 'main'))?.name;

  async function whatsapp(kind: 'remind' | 'welcome' | 'gayab') {
    try {
      const token = kind === 'welcome' ? (await api('members.card', { id: m.id })).token : undefined;
      const link = wa({ name: m.name, phone: m.phone, fee: m.fee, dueDate: m.dueDate }, data!.templates, kind, { token });
      if (!link) return toast(t('mp.noPhone'), 'bad');
      window.open(link, '_blank', 'noopener');
      setMember((await api('members.reminded', { id: m.id, kind })).member);
    } catch (e) { toast(errText(e).text, 'bad'); }
  }
  async function photo(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await shrinkPhoto(file);
      const r = await api('members.photo', { id: m.id, dataUrl });
      setData(d => (d ? { ...d, member: r.member, photo: dataUrl } : d));
      toast(t('common.saved'));
    } catch (err) { toast(errText(err).text, 'bad'); }
  }
  async function simple(fn: () => Promise<{ member: MemberView }>) {
    try { setMember((await fn()).member); toast(t('common.saved')); setDialog(null); } catch (e) { toast(errText(e).text, 'bad'); }
  }

  const Action = ({ show, onClick, children, kind = 'ghost' }: { show: boolean; onClick(): void; children: ReactNode; kind?: string }) =>
    show ? <button type="button" className={`btn ${kind} sm`} onClick={onClick}>{children}</button> : null;

  return (
    <div className="stack">
      <Link to="/members" className="muted sm"><span className="flip">←</span> {t('mp.back')}</Link>
      <section className="card mhead">
        <div className="avatar">
          {data.photo ? <img src={data.photo} alt={m.name} /> : <span aria-hidden="true">{m.name.slice(0, 1).toUpperCase()}</span>}
          {canEdit && <label className="avatar-edit" title={t('mp.takePhoto')}><input type="file" accept="image/*" capture="user" className="sr" onChange={e => void photo(e)} /><span aria-hidden="true">📷</span><span className="sr">{t('mp.takePhoto')}</span></label>}
        </div>
        <div className="grow">
          <h2>{m.name} {m.code && <span className="tag">{m.code}</span>}</h2>
          <p className="row"><StatusPill status={st.key} /> <span>{stText(st.key, st.days, m.dueDate, m.freeze?.to)}</span></p>
          <p className="muted sm">{[gym.planName(m.planId), fmt.money(m.fee), m.phone, branches.length > 1 ? branch : '', trainer].filter(Boolean).join(' · ')}</p>
          {(m.dueAmount ?? 0) > 0 && <p><span className="pill tone-bad">{t('mp.owes')} {fmt.money(m.dueAmount ?? 0)}</span></p>}
          {m.left && m.cancelReason && <p className="muted sm">{t('mp.cancelledBecause', { reason: m.cancelReason })}</p>}
        </div>
        <div className="actions">
          <Action show={canPay && !m.left} kind="primary" onClick={() => setDialog('sale')}>{t('mp.takeFee')}</Action>
          <Action show={canPay && (m.dueAmount ?? 0) > 0} onClick={() => setDialog('dues')}>{t('mp.payDues')}</Action>
          <Action show={canPay && !m.left && st.key !== 'frozen'} onClick={() => setDialog('upgrade')}>{t('mp.changePlan')}</Action>
          <Action show={canEdit && !m.left && st.key !== 'expired' && !(m.freeze && m.freeze.to > today)} onClick={() => setDialog('freeze')}>{t('mp.freeze')}</Action>
          <Action show={canEdit && !!m.freeze && m.freeze.to > today} onClick={() => setDialog('unfreeze')}>{t('mp.unfreeze')}</Action>
          <Action show={true} onClick={() => void whatsapp(st.key === 'ok' ? 'welcome' : 'remind')}>{st.key === 'ok' ? t('mp.sendCard') : t('mp.sendReminder')}</Action>
          <Action show={!!m.lastIn && st.key !== 'expired' && st.key !== 'left'} onClick={() => void whatsapp('gayab')}>{t('mp.sendMiss')}</Action>
          <Action show={true} onClick={() => setDialog('card')}>{t('mp.card')}</Action>
          <Action show={canEdit} onClick={() => setDialog('edit')}>{t('common.edit')}</Action>
        </div>
      </section>

      <div className="tabs" role="tablist">
        {(['overview', 'payments', 'attendance', 'freezes'] as Tab[]).filter(x => x !== 'payments' || canPay).map(x => (
          <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)}>
            {t({ overview: 'mp.tabOverview', payments: 'mp.tabPayments', attendance: 'mp.tabAttendance', freezes: 'mp.tabFreeze' }[x])}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <section className="card">
          <dl className="facts">
            <div><dt>{t('mp.code')}</dt><dd>{m.code || '—'}</dd></div>
            <div><dt>{t('mp.joinedOn')}</dt><dd>{fmt.day(m.joined)}</dd></div>
            <div><dt>{t('mf.dueDate')}</dt><dd>{fmt.day(m.dueDate)}</dd></div>
            <div><dt>{t('mp.lastCame')}</dt><dd>{ago(m.lastIn, today)} · {t('mp.visits', { n: m.visits ?? 0 })} · <Link to={`/attendance?member=${encodeURIComponent(m.id)}&name=${encodeURIComponent(m.name)}`}>{t('att.see')}</Link></dd></div>
            {m.email && <div><dt>{t('mf.email')}</dt><dd>{m.email}</dd></div>}
            {m.dob && <div><dt>{t('mf.dob')}</dt><dd>{fmt.day(m.dob)}</dd></div>}
            {m.gender && <div><dt>{t('mf.gender')}</dt><dd>{t(`gender.${m.gender}`)}</dd></div>}
            {m.goal && <div><dt>{t('mf.goal')}</dt><dd>{m.goal}</dd></div>}
            {m.source && <div><dt>{t('mf.source')}</dt><dd>{t(`source.${m.source}`)}</dd></div>}
            {(m.emergencyName || m.emergencyPhone) && <div><dt>{t('mp.emergency')}</dt><dd>{[m.emergencyName, m.emergencyPhone].filter(Boolean).join(' · ')}</dd></div>}
            {m.health && <div className="wide"><dt>{t('mp.health')}</dt><dd className="warn">{m.health}</dd></div>}
            {m.address && <div className="wide"><dt>{t('mf.address')}</dt><dd>{m.address}</dd></div>}
            {(m.tags ?? []).length > 0 && <div><dt>{t('members.filterTag')}</dt><dd>{(m.tags ?? []).map(x => <span key={x} className="tag">{x}</span>)}</dd></div>}
            {m.note && <div className="wide"><dt>{t('mf.note')}</dt><dd>{m.note}</dd></div>}
            {m.remindedAt ? <div><dt>💬</dt><dd>{t('mp.remindedAgo', { when: ago(m.remindedAt, today) })}</dd></div> : null}
            <div><dt>{t('mf.waiver')}</dt><dd>{m.waiverSigned ? '✓' : '—'}</dd></div>
          </dl>
          {canEdit && (
            <div className="row danger-zone">
              {m.left
                ? <button type="button" className="btn ghost sm" onClick={() => void simple(() => api('members.restore', { memberId: m.id }))}>{t('mp.restore')}</button>
                : <button type="button" className="btn ghost sm" onClick={() => setDialog('cancel')}>{t('mp.cancel')}</button>}
              {data.photo && <button type="button" className="btn ghost sm" onClick={() => void api('members.photo', { id: m.id, dataUrl: '' }).then(r => setData(d => (d ? { ...d, member: r.member, photo: '' } : d)))}>{t('mp.removePhoto')}</button>}
              <button type="button" className="btn ghost sm" onClick={() => setDialog('newCard')}>{t('mp.newCard')}</button>
              {auth.can('members.delete') && <button type="button" className="btn ghost sm bad" onClick={() => setDialog('delete')}>{t('mp.delete')}</button>}
            </div>
          )}
        </section>
      )}

      {tab === 'overview' && !auth.desk && auth.has('memberApp') && <MemberApp member={m} canEdit={canEdit} />}
      {tab === 'payments' && <PaymentsTab payments={data.payments} canRefund={auth.can('payments.refund')} onRefund={() => setDialog('refund')} />}
      {tab === 'attendance' && <Attendance recent={m.recent ?? []} today={today} />}
      {tab === 'freezes' && (
        (m.freezeHistory ?? []).length === 0 ? <Empty text={t('mp.noFreezes')} /> : (
          <ul className="list">{[...(m.freezeHistory ?? [])].reverse().map(h => (
            <li key={h.at}><div className="grow"><b>{t('mp.frozenFromTo', { from: fmt.day(h.from), to: fmt.day(h.to) })}</b><small className="muted">{t('mp.freezeDays', { days: h.days })}{h.reason ? ` · ${h.reason}` : ''}</small></div></li>
          ))}</ul>
        )
      )}

      {dialog === 'edit' && <MemberForm member={m} onClose={() => setDialog(null)} onSaved={x => { setMember(x); setDialog(null); toast(t('common.saved')); }} />}
      {dialog === 'sale' && <SaleDialog member={m} templates={data.templates} onClose={() => setDialog(null)} onDone={afterPay} />}
      {dialog === 'upgrade' && <UpgradeDialog member={m} templates={data.templates} onClose={() => setDialog(null)} onDone={afterPay} />}
      {dialog === 'dues' && <DuesDialog member={m} templates={data.templates} onClose={() => setDialog(null)} onDone={afterPay} />}
      {dialog === 'refund' && <RefundDialog member={m} payments={data.payments} onClose={() => setDialog(null)} onDone={() => { setDialog(null); toast(t('common.saved')); reload(); }} />}
      {dialog === 'freeze' && <FreezeDialog member={m} onClose={() => setDialog(null)} onDone={x => { setMember(x); setDialog(null); toast(t('common.saved')); }} />}
      {dialog === 'cancel' && <CancelDialog member={m} onClose={() => setDialog(null)} onDone={x => { setMember(x); setDialog(null); toast(t('common.saved')); }} />}
      {dialog === 'unfreeze' && <Confirm text={t('mp.unfreezeConfirm', { name: m.name })} onNo={() => setDialog(null)} onYes={() => simple(() => api('members.unfreeze', { memberId: m.id }))} />}
      {dialog === 'newCard' && <Confirm danger text={t('mp.newCardConfirm')} onNo={() => setDialog(null)} onYes={async () => { try { await api('members.newCard', { id: m.id }); toast(t('mp.newCardDone')); setDialog('card'); } catch (e) { toast(errText(e).text, 'bad'); } }} />}
      {dialog === 'delete' && <Confirm danger text={t('mp.deleteConfirm', { name: m.name })} onNo={() => setDialog(null)} onYes={async () => { try { await api('members.delete', { id: m.id }); nav('/members'); } catch (e) { toast(errText(e).text, 'bad'); } }} />}
      {dialog === 'card' && <CardDialog member={m} photo={data.photo} gym={settings.name} onClose={() => setDialog(null)} />}
    </div>
  );
}

function PaymentsTab({ payments, canRefund, onRefund }: { payments: Payment[]; canRefund: boolean; onRefund(): void }) {
  const t = useT(), fmt = useFmt();
  return (
    <section className="stack">
      {canRefund && payments.some(p => p.amount > 0) && <div className="row end"><button type="button" className="btn ghost sm" onClick={onRefund}>{t('mp.refund')}</button></div>}
      {payments.length === 0 ? <Empty text={t('mp.noPayments')} /> : (
        <div className="tablewrap">
          <table>
            <thead><tr><th>{t('payments.colDate')}</th><th>{t('payments.colFor')}</th><th>{t('payments.colMethod')}</th><th className="num">{t('payments.colAmount')}</th><th /></tr></thead>
            <tbody>{payments.map(p => (
              <tr key={p.id}>
                <td>{fmt.day(p.day)}</td>
                <td>{t(`kind.${paymentKind(p)}`)}{p.plan ? ` · ${p.plan}` : ''}{p.to ? <small className="muted">{fmt.day(p.from)} → {fmt.day(p.to)}</small> : null}
                  {paymentStatus(p) !== 'completed' && <span className={`pill tone-${paymentStatus(p) === 'rejected' ? 'bad' : 'warn'}`}>{t(`pstatus.${paymentStatus(p)}`)}</span>}
                  {(p.dueAfter ?? 0) > 0 && <small className="bad">{t('pay.willOwe')}: {fmt.money(p.dueAfter ?? 0)}</small>}</td>
                <td>{fmt.method(p.method)}{p.reference ? <small className="muted">{p.reference}</small> : null}</td>
                <td className={`num${p.amount < 0 ? ' bad' : ''}`}>{fmt.money(p.amount)}</td>
                <td><a className="btn ghost sm" href={`/app/receipt/p/${p.id}`} target="_blank" rel="noopener">{p.invoiceNo ?? t('mp.receipt')}</a></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** 9 weeks, Monday first; a filled box = came that day (from member.recent, the last 62 days). */
function Attendance({ recent, today }: { recent: string[]; today: string }) {
  const t = useT(), fmt = useFmt();
  const came = new Set(recent);
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const start = addDays(today, -(7 * 8 + dow));
  const days = Array.from({ length: 7 * 8 + dow + 1 }, (_, i) => addDays(start, i));
  const weeks: string[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return (
    <section className="card">
      <p className="muted sm">{t('mp.attendanceHelp')}</p>
      <div className="cal" role="grid" aria-label={t('mp.tabAttendance')}>
        <div role="row" className="calrow head">{Array.from({ length: 7 }, (_, i) => <span key={i} role="columnheader">{t(`wd.${i}`)}</span>)}</div>
        {weeks.map(w => (
          <div role="row" key={w[0]} className="calrow">
            {w.map(d => <span key={d} role="gridcell" className={came.has(d) ? 'on' : d === today ? 'today' : ''} title={fmt.day(d)} aria-label={`${fmt.day(d)}${came.has(d) ? ' ✓' : ''}`}>{Number(d.slice(8))}</span>)}
          </div>
        ))}
      </div>
      <p className="muted sm">{t('mp.visits', { n: recent.length })}</p>
    </section>
  );
}

/** Printable ID card with the member's QR (the same link the classic card uses). */
function CardDialog({ member, photo, gym, onClose }: { member: MemberView; photo: string; gym: string; onClose(): void }) {
  const t = useT(), errText = useErrorText();
  const { data, error } = useLoad(() => api('members.card', { id: member.id }), [member.id, member.keyV]);
  return (
    <Modal title={t('mp.card')} onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>{t('common.close')}</button><button type="button" className="btn primary" onClick={() => window.print()}>{t('common.print')}</button></>}>
      {error ? <p className="banner bad">{errText(error).text}</p> : !data ? <Skeleton rows={2} /> : (
        <div className="idcard printable">
          <div className="idtop"><b>{gym}</b></div>
          <div className="idqr"><QrCode text={cardLink(data.token)} size={220} label={`QR ${member.name}`} /></div>
          <div className="idwho">
            {photo ? <img src={photo} alt="" /> : null}
            <b className="idname">{member.name}</b>
            {member.code && <span className="idcode">{member.code}</span>}
          </div>
          <p className="idscan">{t('mp.cardScan')}</p>
        </div>
      )}
    </Modal>
  );
}

/** Phase 3B: the member's own login for the member app (/me). */
function MemberApp({ member, canEdit }: { member: MemberView; canEdit: boolean }) {
  const t = useT(), toast = useToast(), errText = useErrorText(), { settings } = useSession(), fmt = useFmt(), today = useToday(), ago = useAgo();
  const { data, reload } = useLoad(() => api('members.app', { id: member.id }), [member.id]);
  const [busy, setBusy] = useState(false), [asking, setAsking] = useState(false);
  const login = data?.login ?? null;
  const link = `${location.origin}/me`;
  async function invite() {
    setBusy(true);
    try { await api('members.appInvite', { id: member.id }); toast(t('mapp.sent', { email: member.email ?? '' })); reload(); } catch (e) { toast(errText(e).text, 'bad'); } finally { setBusy(false); }
  }
  async function off() {
    try { await api('members.appOff', { id: member.id }); toast(t('common.saved')); reload(); } catch (e) { toast(errText(e).text, 'bad'); } finally { setAsking(false); }
  }
  const phone = toE164(member.phone, settings.phoneCode);
  const waText = t('mapp.waText', { name: member.name, gym: settings.name, link, email: member.email ?? '' });
  return (
    <section className="card stack">
      <div className="row"><h2 className="grow">{t('mapp.title')}</h2>{login ? <span className="pill tone-ok">{t('mapp.on')}</span> : <span className="pill tone-mute">{t('mapp.offPill')}</span>}</div>
      <p className="muted sm">{t('mapp.help')}</p>
      {login && <p className="sm">{login.email} · {login.lastLoginAt ? t('mapp.lastIn', { when: ago(login.lastLoginAt, today) }) : t('mapp.notYet', { day: fmt.day(new Intl.DateTimeFormat('en-CA', { timeZone: settings.timeZone }).format(login.invitedAt)) })}</p>}
      {!member.email && <p className="banner warn">{t('mapp.needEmail')}</p>}
      {canEdit && (
        <div className="row">
          {member.email && <button type="button" className="btn primary sm" disabled={busy} onClick={() => void invite()}>{login ? t('mapp.resend') : t('mapp.invite')}</button>}
          {login && phone && <a className="btn ghost sm" href={waLink(phone, waText)} target="_blank" rel="noopener">{t('mapp.whatsapp')}</a>}
          {login && <button type="button" className="btn ghost sm bad" onClick={() => setAsking(true)}>{t('mapp.turnOff')}</button>}
        </div>
      )}
      {asking && <Confirm danger text={t('mapp.offAsk', { name: member.name })} onNo={() => setAsking(false)} onYes={() => off()} />}
    </section>
  );
}
