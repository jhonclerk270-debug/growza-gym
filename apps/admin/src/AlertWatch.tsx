/**
 * Counter screen: every 20 seconds (only while the screen is visible) ask for alerts newer than the last check.
 * A new one plays a soft three-note chime once and shows a small card in the corner for 15 seconds. No loops, no buzzers.
 */
import type { Alert } from '@gym/shared';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api';
import { chime } from './checkin/scan';
import { useFmt } from './gym';
import { useT } from './i18n';
import { Icon } from './icons';

const EVERY_MS = 20_000, SHOW_MS = 15_000;

export function AlertWatch() {
  const t = useT(), fmt = useFmt();
  const [shown, setShown] = useState<{ a: Alert; more: number } | null>(null);
  const since = useRef(0), hide = useRef(0);

  useEffect(() => {
    let stop = false, timer = 0;
    async function poll() {
      if (stop) return;
      if (document.visibilityState === 'visible') {
        try {
          const r = await api('alerts.since', { since: since.current });
          const first = since.current === 0;
          since.current = r.now;
          if (!first && r.alerts.length && !stop) {
            chime();
            setShown({ a: r.alerts[0]!, more: r.alerts.length - 1 });
            window.clearTimeout(hide.current);
            hide.current = window.setTimeout(() => setShown(null), SHOW_MS);
          }
        } catch { /* offline or signed out: the next round tries again */ }
      }
      timer = window.setTimeout(() => void poll(), EVERY_MS);
    }
    void poll();
    return () => { stop = true; window.clearTimeout(timer); window.clearTimeout(hide.current); };
  }, []);

  if (!shown) return null;
  const { a, more } = shown;
  return (
    <div className="softalert" role="status" aria-live="polite">
      <Icon name="bell" />
      <div className="grow">
        <b>{a.share ? t('alerts.shared') : a.color === 'red' ? t('alerts.stopped') : t('alerts.cameIn')}: {a.name}</b>
        <small>{a.text} · {fmt.time(a.at)}{more > 0 ? ` · +${more}` : ''}</small>
        <div className="row">
          <Link className="btn sm" to="/alerts" onClick={() => setShown(null)}>{t('alerts.open')}</Link>
          <button type="button" className="btn ghost sm" onClick={() => setShown(null)}>{t('common.close')}</button>
        </div>
      </div>
    </div>
  );
}
