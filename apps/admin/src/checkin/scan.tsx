/** Camera QR scanner, gate sounds and the big green / yellow / red result card for the check-in screen. */
import type { GateResult } from '@gym/shared';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api';
import { useFmt } from '../gym';
import { useT } from '../i18n';
import { useErrorText } from '../ui';

interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }
declare global { interface Window { BarcodeDetector?: new (o: { formats: string[] }) => Detector } }

export type CamState = 'off' | 'starting' | 'on' | 'failed';

/** Reads QR codes from the camera into onCode. The same code is ignored for 4 seconds. */
export function useScanner(video: RefObject<HTMLVideoElement | null>, onCode: (text: string) => void) {
  const [state, setState] = useState<CamState>('off');
  const stream = useRef<MediaStream | null>(null), timer = useRef(0), last = useRef({ text: '', at: 0 });
  const cb = useRef(onCode);
  useEffect(() => { cb.current = onCode; }, [onCode]);

  const stop = useCallback(() => {
    window.clearTimeout(timer.current);
    stream.current?.getTracks().forEach(tr => tr.stop());
    stream.current = null;
    setState('off');
  }, []);

  const start = useCallback(async () => {
    const el = video.current;
    if (!el || !navigator.mediaDevices?.getUserMedia) { setState('failed'); return; }
    setState('starting');
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
      el.srcObject = stream.current;
      await el.play();
      setState('on');
    } catch { stop(); setState('failed'); return; }
    let detect: (v: HTMLVideoElement) => Promise<string | null>;
    if (window.BarcodeDetector) {
      const d = new window.BarcodeDetector({ formats: ['qr_code'] });
      detect = async v => (await d.detect(v))[0]?.rawValue ?? null;
    } else {
      const { default: jsQR } = await import('jsqr');
      const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
      detect = async v => {
        if (!ctx || !v.videoWidth) return null;
        const scale = Math.min(1, 640 / v.videoWidth);
        canvas.width = Math.round(v.videoWidth * scale); canvas.height = Math.round(v.videoHeight * scale);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        return jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
      };
    }
    const tick = async () => {
      if (!stream.current) return;
      try {
        const text = await detect(el);
        const now = Date.now();
        if (text && (text !== last.current.text || now - last.current.at > 4000)) { last.current = { text, at: now }; cb.current(text); }
      } catch { /* a bad frame: try the next one */ }
      timer.current = window.setTimeout(() => void tick(), 220);
    };
    void tick();
  }, [video, stop]);

  useEffect(() => stop, [stop]);
  return { state, start, stop };
}

/* ---------- sounds (no files needed): soft sine/triangle notes with a gentle fade, never a buzzer ---------- */
let audio: AudioContext | null = null;
function play(notes: { f: number; at: number; len: number }[], type: OscillatorType, peak: number) {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
    for (const n of notes) {
      const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + n.at;
      o.type = type; o.frequency.value = n.f;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(peak, at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + n.len);
      o.connect(g).connect(audio.destination); o.start(at); o.stop(at + n.len + 0.05);
    }
  } catch { /* sound is optional */ }
}
/** green: a light two-note "ding"; yellow (fee due): a soft ding-dong; red: two low, quiet notes. */
export function beep(color: 'green' | 'yellow' | 'red') {
  if (color === 'green') play([{ f: 659, at: 0, len: 0.25 }, { f: 988, at: 0.11, len: 0.4 }], 'sine', 0.09);
  else if (color === 'yellow') play([{ f: 880, at: 0, len: 0.6 }, { f: 698, at: 0.28, len: 0.9 }], 'triangle', 0.08);
  else play([{ f: 392, at: 0, len: 0.35 }, { f: 294, at: 0.2, len: 0.6 }], 'sine', 0.09);
}
/** The counter screen's "new alert" note: three soft rising notes, quieter than the gate. */
export function chime() {
  play([{ f: 784, at: 0, len: 0.5 }, { f: 988, at: 0.14, len: 0.5 }, { f: 1175, at: 0.28, len: 0.8 }], 'sine', 0.06);
}

/* ---------- the big result ---------- */
export type Shown = { kind: 'ok'; r: GateResult } | { kind: 'error'; text: string };

function useResultText() {
  const t = useT(), fmt = useFmt();
  return (r: GateResult) => {
    if (r.shared) return { title: r.name, line: t('gate.shared', { time: fmt.time(r.sinceAt ?? 0) }), owes: '' };
    const title = t(r.again ? 'gate.welcomeBack' : 'gate.welcome', { name: r.name });
    let line: string;
    if (r.key === 'expired') line = t('gate.stopExpired');
    else if (r.key === 'frozen') line = t('gate.stopFrozen');
    else if (r.key === 'left') line = t('gate.stopLeft');
    else if (r.color === 'yellow') line = t('gate.payDesk');
    else line = r.days >= 0 ? t('gate.daysLeft', { n: r.days }) : '';
    // The check-in screen gets 0 here (no money on the screen); a desk with a staff login gets the amount.
    const owes = r.dueAmount > 0 ? t('gate.owes', { amount: fmt.money(r.dueAmount) }) : '';
    return { title, line, owes };
  };
}

export function GateCard({ shown, big }: { shown: Shown; big?: boolean }) {
  const t = useT(), text = useResultText();
  if (shown.kind === 'error') return <div className={`gate gate-red${big ? ' big' : ''}`} role="alert"><b className="gtitle">✋ {t('gate.denied')}</b><p>{shown.text}</p></div>;
  const r = shown.r, s = text(r);
  return (
    <div className={`gate gate-${r.color}${big ? ' big' : ''}`} role="status" aria-live="assertive">
      {r.photo ? <img src={r.photo} alt="" /> : <span className="gface" aria-hidden="true">{r.color === 'red' ? '✋' : r.color === 'yellow' ? '⚠️' : '✅'}</span>}
      <div>
        <b className="gtitle">{s.title}</b>
        {r.code && <span className="tag">{r.code}</span>}
        {s.line && <p>{s.line}</p>}
        {s.owes && <p><b>{s.owes}</b></p>}
        {!big && r.plan && <small>{r.plan}</small>}
      </div>
    </div>
  );
}

export function useGateError() {
  const errText = useErrorText(), t = useT();
  return useCallback((e: unknown) => (e instanceof ApiError && e.code.startsWith('gate.') ? t(e.code) : errText(e).text), [errText, t]);
}
