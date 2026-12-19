/** Owner / manager: the check-in screen's PIN and address. The screen itself is a separate page (/checkin). */
import { type GatePin, formatDateTime } from '@gym/shared';
import { useState } from 'react';
import { api } from '../api';
import { useSession } from '../auth';
import { QrCode } from '../gym';
import { useT } from '../i18n';
import { Confirm, LoadError, Skeleton, useErrorText, useLoad, useToast } from '../ui';

export function GateScreenPage() {
  const t = useT(), toast = useToast(), errText = useErrorText(), { settings } = useSession();
  const { data, error, reload, setData } = useLoad(() => api('gate.info'));
  const [ask, setAsk] = useState<'' | 'new' | 'off'>(''), [busy, setBusy] = useState(false);
  const link = `${location.origin}/checkin`;

  async function run(kind: 'new' | 'off') {
    setAsk(''); setBusy(true);
    try {
      const r: GatePin = kind === 'new' ? await api('gate.newPin') : await api('gate.off');
      setData(r); toast(t(kind === 'new' ? 'gs.made' : 'gs.turnedOff'));
    } catch (e) { toast(errText(e).text, 'bad'); } finally { setBusy(false); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(link); toast(t('gs.copied')); } catch { /* the address is on screen anyway */ }
  }

  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={3} />;
  return (
    <div className="stack">
      <p className="muted">{t('gs.help')}</p>
      <section className="card stack">
        <h2>{t('gs.pin')}</h2>
        {data.on ? (
          <>
            <p className="bigpin mono" aria-label={data.pin.split('').join(' ')}>{data.pin}</p>
            {data.at ? <small className="muted">{t('gs.madeAt', { date: formatDateTime(data.at, settings) })}</small> : null}
          </>
        ) : <p className="banner warn">{t('gs.noPin')}</p>}
        <div className="row">
          <button type="button" className="btn primary" disabled={busy} onClick={() => (data.on ? setAsk('new') : void run('new'))}>{t('gs.newPin')}</button>
          {data.on && <button type="button" className="btn ghost" disabled={busy} onClick={() => setAsk('off')}>{t('gs.off')}</button>}
        </div>
        <small className="muted">{t('gs.oldGate')}</small>
      </section>
      <section className="card gslink">
        <div className="stack grow">
          <h2>{t('gs.link')}</h2>
          <p className="mono big">{link}</p>
          <div className="row">
            <a className="btn primary" href="/checkin" target="_blank" rel="noopener">{t('gs.open')}</a>
            <button type="button" className="btn ghost" onClick={() => void copy()}>{t('gs.copy')}</button>
          </div>
          <small className="muted">{t('gs.steps')}</small>
        </div>
        <QrCode text={link} size={150} label={link} />
      </section>
      {ask && <Confirm text={t(ask === 'new' ? 'gs.newPinAsk' : 'gs.offAsk')} danger={ask === 'off'} onYes={() => void run(ask)} onNo={() => setAsk('')} />}
    </div>
  );
}
