/* Growza Gym — small page helpers shared by the admin, the gate and the member card. */
(function () {
  const G = window.G;
  const U = (G.ui = {});
  U.$ = id => document.getElementById(id);
  U.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  U.initials = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();

  /* ---------- toast ---------- */
  let tt;
  U.toast = (msg, kind = '') => {
    let t = U.$('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); document.body.appendChild(t); }
    t.textContent = msg; t.className = 'show ' + kind;
    clearTimeout(tt); tt = setTimeout(() => (t.className = ''), 3200);
  };

  /* ---------- modal ---------- */
  let lastFocus = null;
  U.modal = (html, { wide = false, onClose } = {}) => {
    U.closeModal();
    lastFocus = document.activeElement;
    const w = document.createElement('div');
    w.id = 'modal'; w.className = 'mwrap';
    w.innerHTML = `<div class="mbox${wide ? ' wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
    w.addEventListener('click', e => { if (e.target === w || e.target.closest('[data-close]')) U.closeModal(); });
    w._onClose = onClose;
    document.body.appendChild(w); document.body.classList.add('noscroll');
    const f = w.querySelector('[autofocus], input, select, textarea, button'); if (f) setTimeout(() => f.focus(), 30);
    return w.firstElementChild;
  };
  U.closeModal = () => {
    const w = U.$('modal'); if (!w) return;
    w.remove(); document.body.classList.remove('noscroll');
    if (w._onClose) w._onClose();
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') U.closeModal(); });
  document.addEventListener('click', e => { if (e.target.closest('[data-reload]')) location.reload(); });

  /** Ask before something that can't be undone. */
  U.confirm = (title, text, yes = 'Yes', danger = false) => new Promise(res => {
    const box = U.modal(`<h3>${U.esc(title)}</h3><p class="muted">${U.esc(text)}</p>
      <div class="mfoot"><button class="btn ghost" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${U.esc(yes)}</button></div>`, { onClose: () => res(false) });
    box.querySelector('[data-yes]').onclick = () => { const w = U.$('modal'); w._onClose = null; U.closeModal(); res(true); };
  });

  /* ---------- QR ---------- */
  U.qrSvg = (text, label = 'QR code') => {
    const q = window.qrcode(0, 'M'); q.addData(text); q.make();
    const n = q.getModuleCount(), pad = 2; let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + pad} ${r + pad}h1v1h-1z`;
    return `<svg class="qr" viewBox="0 0 ${n + pad * 2} ${n + pad * 2}" role="img" aria-label="${U.esc(label)}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  };

  /* ---------- sound (gate) ---------- */
  let ac = null;
  U.unlockSound = () => { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch { ac = null; } };
  const tone = (f, at, dur, type = 'sine', vol = 0.25) => {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = f; o.connect(g); g.connect(ac.destination);
    g.gain.setValueAtTime(0.0001, ac.currentTime + at); g.gain.exponentialRampToValueAtTime(vol, ac.currentTime + at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + at + dur); o.start(ac.currentTime + at); o.stop(ac.currentTime + at + dur + 0.05);
  };
  U.sound = color => {
    if (!ac) return;
    try {
      if (color === 'green') { tone(880, 0, 0.12); tone(1320, 0.12, 0.18); }
      else if (color === 'yellow') { tone(660, 0, 0.18); tone(660, 0.25, 0.18); }
      else { tone(180, 0, 0.35, 'square', 0.2); tone(150, 0.45, 0.45, 'square', 0.2); }
    } catch { /* no sound */ }
    if (navigator.vibrate) navigator.vibrate(color === 'red' ? [300, 120, 300] : 80);
  };

  /** Pill for a member status: icon + words, never colour alone */
  U.pill = (key, text) => {
    const c = key === 'ok' ? 'green' : key === 'soon' || key === 'grace' ? 'yellow' : key === 'left' ? 'grey' : 'red';
    const ic = c === 'green' ? '✓' : c === 'yellow' ? '!' : c === 'grey' ? '–' : '✕';
    return `<span class="pill ${c}"><b aria-hidden="true">${ic}</b>${U.esc(text)}</span>`;
  };
  U.ago = (ms, now = Date.now()) => {
    if (!ms) return 'never';
    const m = Math.round((now - ms) / 60000);
    if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60); if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
    const d = Math.round(h / 24); return `${d} day${d === 1 ? '' : 's'} ago`;
  };
})();
