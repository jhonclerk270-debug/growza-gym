/** Small SVG charts for the dashboard: columns, grouped columns, labelled bars and a heat map.
 *  Colours come from CSS variables (--series-1/2, --heat-1..6) so light and dark each get their own steps.
 *  Every chart has a hover tooltip and a table view underneath. */
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { useT } from '../i18n';

interface Tip { x: number; y: number; lines: ReactNode[] }

function useTip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const node = tip && (
    <div className="ctip" style={{ left: tip.x, top: tip.y }} role="presentation">
      {tip.lines.map((l, i) => <div key={i}>{l}</div>)}
    </div>
  );
  return { tip: node, show: setTip, hide: () => setTip(null) };
}

/** Real pixel width of the box, so 11px text stays 11px on a phone. */
function useWidth(): [RefObject<HTMLElement | null>, number] {
  const ref = useRef<HTMLElement>(null), [w, setW] = useState(640);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => { if (e) setW(Math.max(260, Math.round(e.contentRect.width))); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Rounded only at the data end (top), square at the baseline. */
function bar(x: number, y: number, w: number, h: number, r = 4) {
  if (h <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v)), n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

const H = 220, PADL = 44, PADB = 26, PADT = 10;

function Axis({ W, max, fmt }: { W: number; max: number; fmt(n: number): string }) {
  return (
    <g className="axis">
      {[0, 0.25, 0.5, 0.75, 1].map(f => {
        const y = PADT + (H - PADT - PADB) * (1 - f);
        return <g key={f}><line x1={PADL} x2={W} y1={y} y2={y} /><text x={PADL - 6} y={y + 4} textAnchor="end">{fmt(max * f)}</text></g>;
      })}
    </g>
  );
}

function TableView({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  const t = useT();
  return (
    <details className="ctable">
      <summary>{t('dash.table')}</summary>
      <div className="tablewrap"><table>
        <thead><tr>{head.map((h, i) => <th key={h} className={i ? 'num' : ''}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j ? 'num' : ''}>{c}</td>)}</tr>)}</tbody>
      </table></div>
    </details>
  );
}

/** One measure over time (e.g. collection per month). */
export function Columns({ title, data, fmt, axisFmt, head }: { title: string; data: { label: string; value: number }[]; fmt(n: number): string; axisFmt(n: number): string; head: [string, string] }) {
  const { tip, show, hide } = useTip(), id = useId(), [box, W] = useWidth();
  const max = niceMax(Math.max(...data.map(d => d.value), 0));
  const step = (W - PADL) / Math.max(1, data.length), bw = Math.max(6, step * 0.62), ph = H - PADT - PADB;
  return (
    <figure className="chart" ref={box}>
      <figcaption id={id}>{title}</figcaption>
      <div className="cbox">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-labelledby={id} onMouseLeave={hide}>
          <Axis W={W} max={max} fmt={axisFmt} />
          {data.map((d, i) => {
            const h = (d.value / max) * ph, x = PADL + i * step + (step - bw) / 2;
            return (
              <g key={d.label}>
                <path className="s1" d={bar(x, PADT + ph - h, bw, h)} />
                {(step >= 34 || i % 2 === 0) && <text className="xl" x={x + bw / 2} y={H - 8} textAnchor="middle">{d.label}</text>}
                <rect className="hit" x={PADL + i * step} y={0} width={step} height={H}
                  onMouseEnter={() => show({ x: x + bw / 2, y: PADT + ph - h, lines: [<b key="l">{d.label}</b>, fmt(d.value)] })} />
              </g>
            );
          })}
        </svg>
        {tip}
      </div>
      <TableView head={head} rows={data.map(d => [d.label, fmt(d.value)])} />
    </figure>
  );
}

/** Two measures side by side per period (e.g. joined vs lost). */
export function Pairs({ title, data, names, head }: { title: string; data: { label: string; a: number; b: number }[]; names: [string, string]; head: string }) {
  const { tip, show, hide } = useTip(), id = useId(), [box, W] = useWidth();
  const max = Math.max(4, Math.ceil(niceMax(Math.max(...data.flatMap(d => [d.a, d.b]), 0)) / 4) * 4);
  const step = (W - PADL) / Math.max(1, data.length), bw = Math.max(4, step * 0.32), ph = H - PADT - PADB;
  return (
    <figure className="chart" ref={box}>
      <figcaption id={id}>{title}</figcaption>
      <ul className="legend"><li><i className="s1" />{names[0]}</li><li><i className="s2" />{names[1]}</li></ul>
      <div className="cbox">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-labelledby={id} onMouseLeave={hide}>
          <Axis W={W} max={max} fmt={n => String(Math.round(n))} />
          {data.map((d, i) => {
            const x0 = PADL + i * step + (step - (bw * 2 + 2)) / 2, ha = (d.a / max) * ph, hb = (d.b / max) * ph;
            return (
              <g key={d.label}>
                <path className="s1" d={bar(x0, PADT + ph - ha, bw, ha)} />
                <path className="s2" d={bar(x0 + bw + 2, PADT + ph - hb, bw, hb)} />
                {(step >= 34 || i % 2 === 0) && <text className="xl" x={x0 + bw + 1} y={H - 8} textAnchor="middle">{d.label}</text>}
                <rect className="hit" x={PADL + i * step} y={0} width={step} height={H}
                  onMouseEnter={() => show({ x: x0 + bw + 1, y: PADT + ph - Math.max(ha, hb), lines: [<b key="l">{d.label}</b>, `${names[0]}: ${d.a}`, `${names[1]}: ${d.b}`] })} />
              </g>
            );
          })}
        </svg>
        {tip}
      </div>
      <TableView head={[head, ...names]} rows={data.map(d => [d.label, d.a, d.b])} />
    </figure>
  );
}

/** Parts of a whole with the value written beside each bar (e.g. money by method). */
export function Bars({ title, data, fmt }: { title: string; data: { label: string; value: number }[]; fmt(n: number): string }) {
  const max = Math.max(...data.map(d => d.value), 1);
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <ul className="hbars">{data.map(d => (
        <li key={d.label}><span>{d.label}</span><span className="track"><i className="s1" style={{ inlineSize: `${(d.value / max) * 100}%` }} /></span><b>{fmt(d.value)}</b></li>
      ))}</ul>
    </figure>
  );
}

/** Weekday × hour counts, one hue light→dark. */
export function Heat({ title, data, days, low, high, head }: { title: string; data: number[][]; days: string[]; low: string; high: string; head: [string, string, string] }) {
  const { tip, show, hide } = useTip(), id = useId(), [box, bw] = useWidth();
  const max = Math.max(...data.flat(), 1);
  const L = 40, CW = Math.min(30, (bw - L) / 24), CH = 22, T = 4, w = L + 24 * CW, h = T + 7 * CH + 20;
  const step = (n: number) => (n <= 0 ? 0 : Math.min(6, 1 + Math.floor((n / max) * 5.999)));
  const busiest = data.flatMap((r, d) => r.map((n, hr) => ({ d, hr, n }))).filter(c => c.n > 0).sort((a, b) => b.n - a.n).slice(0, 10);
  return (
    <figure className="chart" ref={box}>
      <figcaption id={id}>{title}</figcaption>
      <div className="cbox">
        <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" aria-labelledby={id} onMouseLeave={hide}>
          {data.map((row, d) => (
            <g key={d}>
              <text className="xl" x={L - 6} y={T + d * CH + CH / 2 + 4} textAnchor="end">{days[d]}</text>
              {row.map((n, hr) => (
                <rect key={hr} className={`heat h${step(n)}`} x={L + hr * CW + 1} y={T + d * CH + 1} width={CW - 2} height={CH - 2} rx={3}
                  onMouseEnter={() => show({ x: L + hr * CW + CW / 2, y: T + d * CH, lines: [<b key="l">{days[d]} {String(hr).padStart(2, '0')}:00</b>, String(n)] })} />
              ))}
            </g>
          ))}
          {Array.from({ length: 8 }, (_, i) => <text key={i} className="xl" x={L + i * 3 * CW + CW / 2} y={h - 4} textAnchor="middle">{String(i * 3).padStart(2, '0')}</text>)}
        </svg>
        {tip}
      </div>
      <div className="hlegend" aria-hidden="true"><span>{low}</span>{[0, 1, 2, 3, 4, 5, 6].map(i => <i key={i} className={`heat h${i}`} />)}<span>{high}</span></div>
      <TableView head={head} rows={busiest.map(c => [days[c.d], `${String(c.hr).padStart(2, '0')}:00`, c.n])} />
    </figure>
  );
}
