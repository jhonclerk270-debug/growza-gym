/**
 * Attendance: who came, per day and per member, for today / this week / this month
 * (the counter screen), and any range or one member (owner / manager, up to a year).
 * Also "check in by name" for a member who forgot their card.
 */
import { addDays, type Checkin, type GateResult } from '@gym/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { GateCard, type Shown, useGateError } from '../checkin/scan';
import { StatusPill, useFmt, useToday } from '../gym';
import { useT } from '../i18n';
import { Chips, Empty, LoadError, Skeleton, useLoad, useToast } from '../ui';

type Range = 'today' | 'week' | 'month' | 'lastMonth' | 'custom';

/** Monday of the week of a YYYY-MM-DD day. */
const weekStart = (d: string) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;

export function AttendancePage() {
  const t = useT(), fmt = useFmt(), auth = useAuth(), today = useToday();
  const full = auth.can('reports.view');
  const [params, setParams] = useSearchParams();
  const memberId = params.get('member') ?? '', memberName = params.get('name') ?? '';
  const [range, setRange] = useState<Range>(memberId ? 'month' : 'today');
  const [custom, setCustom] = useState({ from: addDays(today, -30), to: today });
  const [q, setQ] = useState('');

  const span = useMemo(() => {
    if (range === 'week') return { from: weekStart(today), to: today };
    if (range === 'month') return { from: monthStart(today), to: today };
    if (range === 'lastMonth') { const end = addDays(monthStart(today), -1); return { from: monthStart(end), to: end }; }
    if (range === 'custom') return custom;
    return { from: today, to: today };
  }, [range, today, custom]);

  const { data, error, reload, setData } = useLoad(() => api('checkin.range', { ...span, memberId: memberId || undefined }), [span.from, span.to, memberId]);
  const oneDay = span.from === span.to;
  const ranges: { value: Range; label: string }[] = [
    { value: 'today', label: t('att.today') }, { value: 'week', label: t('att.week') }, { value: 'month', label: t('att.month') },
    ...(full ? [{ value: 'lastMonth' as const, label: t('att.lastMonth') }, { value: 'custom' as const, label: t('att.custom') }] : [])
  ];
  const needle = q.trim().toLowerCase();
  const people = (data?.members ?? []).filter(m => !needle || m.name.toLowerCase().includes(needle));
  const rows = (data?.checkins ?? []).filter(c => !needle || c.name.toLowerCase().includes(needle));
  const most = Math.max(1, ...(data?.days ?? []).map(d => d.visits));
  const when = (at: number) => new Intl.DateTimeFormat(undefined, { timeZone: fmt.settings.timeZone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(at);

  async function checkout(c: Checkin) {
    try { const r = await api('checkin.checkout', { id: c.id }); setData(d => d && { ...d, totals: { ...d.totals, inside: Math.max(0, d.totals.inside - 1) }, checkins: d.checkins.map(x => (x.id === c.id ? r.checkin : x)) }); }
    catch { reload(); }
  }

  return (
    <div className="stack">
      {span.to === today && !memberId && <LetIn onDone={reload} />}

      <div className="row wrap">
        <Chips label={t('nav.attendance')} value={[range]} onChange={v => v[0] && setRange(v[0])} options={ranges} />
        {range === 'custom' && (
          <div className="row">
            <label className="inline">{t('att.from')} <input type="date" value={custom.from} max={custom.to} onChange={e => e.target.value && setCustom(c => ({ ...c, from: e.target.value }))} /></label>
            <label className="inline">{t('att.to')} <input type="date" value={custom.to} min={custom.from} max={today} onChange={e => e.target.value && setCustom(c => ({ ...c, to: e.target.value }))} /></label>
          </div>
        )}
      </div>
      {memberId && (
        <p className="banner">
          {t('att.only', { name: memberName || memberId })}{' '}
          <button type="button" className="btn ghost sm" onClick={() => setParams({})}>{t('att.showAll')}</button>
        </p>
      )}
      {!full && <small className="muted">{t('att.counterNote')}</small>}

      {error ? <LoadError error={error} retry={reload} /> : !data ? <Skeleton rows={6} /> : <>
        <p className="muted sm">{oneDay ? fmt.day(data.from) : `${fmt.day(data.from)} → ${fmt.day(data.to)}`}</p>
        <section className="att-stats">
          <div className="card att-stat"><span>{t('att.visits')}</span><b>{data.totals.visits}</b></div>
          <div className="card att-stat"><span>{t('att.members')}</span><b>{data.totals.members}</b></div>
          {data.to === data.today && <div className="card att-stat"><span>{t('att.inside')}</span><b>{data.totals.inside}</b></div>}
          <div className="card att-stat warn"><span>{t('att.denied')}</span><b>{data.totals.denied}</b></div>
        </section>

        {!oneDay && (
          <section className="card stack">
            <h2>{t('att.perDay')}</h2>
            <div className="att-days" role="list">
              {data.days.map(d => (
                <div key={d.day} className="att-day" role="listitem" title={`${fmt.day(d.day)}: ${d.visits}`}>
                  <i ref={el => { el?.style.setProperty('--h', `${Math.round((d.visits / most) * 100)}%`); }} />
                  <small>{Number(d.day.slice(8))}</small>
                  <span className="sr">{fmt.day(d.day)}: {d.visits}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        <input type="search" placeholder={t('att.search')} aria-label={t('att.search')} value={q} onChange={e => setQ(e.target.value)} />

        {!oneDay && !memberId && (
          <section className="card stack">
            <h2>{t('att.byMember')}</h2>
            {people.length === 0 ? <Empty text={t('common.none')} /> : (
              <div className="tablewrap"><table>
                <thead><tr><th>{t('att.colMember')}</th><th className="num">{t('att.colVisits')}</th><th>{t('att.colLast')}</th></tr></thead>
                <tbody>{people.slice(0, 300).map(p => (
                  <tr key={p.memberId}>
                    <td><Link to={`/members/${p.memberId}`}>{p.name}</Link></td>
                    <td className="num"><b>{p.visits}</b></td>
                    <td className="muted nowrap">{when(p.lastAt)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </section>
        )}

        <section className="card stack">
          <h2>{t('att.list')}</h2>
          {rows.length === 0 ? <Empty text={t('common.none')} /> : (
            <div className="tablewrap"><table>
              <tbody>{rows.map(c => (
                <tr key={c.id} className={c.allowed === false || c.color === 'red' ? 'off' : ''}>
                  <td className="nowrap">{!oneDay && <>{fmt.day(c.day)} · </>}{fmt.time(c.at)}</td>
                  <td><Link to={`/members/${c.memberId}`}>{c.name}</Link> <StatusPill status={c.key} /></td>
                  <td className="muted">{t(`how.${c.how}`)}</td>
                  <td className="num">{c.checkoutAt ? `→ ${fmt.time(c.checkoutAt)}` : c.day === data.today && c.allowed !== false && c.color !== 'red'
                    ? <button type="button" className="btn ghost sm" onClick={() => void checkout(c)}>{t('gate.checkout')}</button> : ''}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          {data.checkins.length >= 1500 && <small className="muted">{t('att.more', { n: 1500 })}</small>}
        </section>
      </>}
    </div>
  );
}

/** Check in a member who forgot their card: search by name, member no. or phone. */
function LetIn({ onDone }: { onDone(): void }) {
  const t = useT(), gateErr = useGateError(), toast = useToast();
  const [q, setQ] = useState(''), [found, setFound] = useState<{ id: string; code: string; name: string; phone: string; color: GateResult['color']; key: Checkin['key'] }[]>([]);
  const [shown, setShown] = useState<Shown | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    let live = true;
    const h = window.setTimeout(() => void api('checkin.find', { q }).then(r => live && setFound(r.list), () => live && setFound([])), 250);
    return () => { live = false; window.clearTimeout(h); };
  }, [q]);
  const letIn = useCallback(async (id: string) => {
    try { const r = await api('checkin.enter', { id }); setShown({ kind: 'ok', r: r.result }); setQ(''); onDone(); }
    catch (e) { setShown({ kind: 'error', text: gateErr(e) }); toast(gateErr(e), 'bad'); }
  }, [gateErr, onDone, toast]);
  return (
    <section className="card stack">
      <h2>{t('att.checkIn')}</h2>
      <small className="muted">{t('att.checkInHelp')}</small>
      <input type="search" placeholder={t('gate.search')} aria-label={t('gate.search')} value={q} onChange={e => setQ(e.target.value)} autoComplete="off" />
      {found.length > 0 && (
        <ul className="list">{found.map(m => (
          <li key={m.id}>
            <div className="grow"><b>{m.name}</b> {m.code && <span className="tag">{m.code}</span>} <StatusPill status={m.key} /><small className="muted">{m.phone}</small></div>
            <button type="button" className={`btn sm ${m.color === 'red' ? 'ghost' : 'primary'}`} onClick={() => void letIn(m.id)}>{t('gate.letIn')}</button>
          </li>
        ))}</ul>
      )}
      {shown && <GateCard shown={shown} />}
    </section>
  );
}
