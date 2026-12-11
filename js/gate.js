/* Growza Gym — gate screen at the entrance: scan the member's card QR → green (come in) / yellow (come in, pay at the desk) / red (fees due).
 * Uses the phone's built-in QR reader (BarcodeDetector) where there is one, otherwise jsQR (js/vendor/jsQR.js). */
(function () {
  const G = window.G, U = G.ui, { $, esc } = U;
  const S = { facing: localStorage.getItem('gym.cam') || 'environment', stream: null, detector: null, busy: false, last: '', lastAt: 0, inToday: 0, gym: null, timer: 0, wake: null };

  async function start() {
    const live = await G.api.init();
    document.body.classList.toggle('demo', !live);
    if (!G.api.token('gate')) return loginView();
    try { const d = await G.api.gate('info'); S.gym = d.gym; } catch (e) { if (e.signedOut || e.status === 401) return loginView(e.message); return fail(e.message); }
    mainView();
  }
  const fail = msg => { $('app').innerHTML = `<div class="center"><div class="card"><h2>Gate screen</h2><p class="err">${esc(msg)}</p><button class="btn primary" data-reload>Try again</button></div></div>`; };

  function loginView(msg = '') {
    $('app').innerHTML = `<div class="center"><form class="card login" id="gForm" autocomplete="off">
      <div class="logo big" aria-hidden="true">🚪</div><h1>Gate screen</h1>
      <p class="muted">Type the 6-digit gate PIN.<br><small>The owner finds it in Admin → Settings → Gate screen.</small></p>
      <input id="gpin" class="pinin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" aria-label="Gate PIN" required>
      <p class="err" role="alert">${esc(msg)}</p>
      <button class="btn primary block">Open gate</button>
      <p class="small"><a href="./">Owner? Open the admin</a></p>
      ${G.api.live ? '' : '<p class="demo-note">Demo — make a gate PIN in the admin (Settings → Gate screen), or log in to the admin first (PIN 1234) and the gate opens by itself.</p>'}
    </form></div>`;
    $('gpin').focus();
    $('gForm').onsubmit = async e => {
      e.preventDefault();
      try { const r = await G.api.gate('login', { pin: $('gpin').value }); G.api.setToken('gate', r.token); start(); }
      catch (er) { e.target.querySelector('.err').textContent = er.message; $('gpin').select(); }
    };
  }

  function mainView() {
    $('app').innerHTML = `
      <header class="gtop"><div><b>${esc(S.gym.name)}</b><small id="clock"></small></div>
        <div class="gin"><small>In today</small><b id="inToday">…</b></div></header>
      <section class="scanner" id="scanner">
        <video id="video" playsinline muted aria-label="Camera"></video>
        <div class="frame" aria-hidden="true"></div>
        <div class="camstart" id="camStart"><button class="btn primary big" id="startBtn">📷 Start scanning</button><p class="small">Allow the camera when asked.</p></div>
        <p class="hint">Hold the member card QR in the box</p>
      </section>
      <section class="gbar">
        <form id="findForm" class="row" autocomplete="off"><input id="findQ" type="search" inputmode="search" placeholder="No card? Last 4 digits of phone or name" aria-label="Find member"><button class="btn">Find</button></form>
        <div id="found"></div>
        <div class="row small"><button class="btn sm ghost" id="flip">🔄 Switch camera</button><a class="btn sm ghost" href="./">Admin</a></div>
        ${G.api.live ? '' : '<div class="demoscan"><small>Demo: tap to act like a member scanned their card</small><div id="demoCards" class="chips"></div></div>'}
      </section>
      <div id="result" class="result" hidden role="alert" aria-live="assertive"></div>
      <canvas id="cv" hidden></canvas>`;
    tick(); setInterval(tick, 15000);
    $('startBtn').onclick = () => { U.unlockSound(); startCam(); };
    $('flip').onclick = () => { S.facing = S.facing === 'environment' ? 'user' : 'environment'; localStorage.setItem('gym.cam', S.facing); if (S.stream) startCam(); };
    $('findForm').onsubmit = e => { e.preventDefault(); find(); };
    $('result').onclick = hideResult;
    loadToday();
    if (!G.api.live) demoCards();
    keepAwake();
  }
  const tick = () => { const c = $('clock'); if (c) c.textContent = new Date().toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
  async function loadToday() {
    try { const d = await G.api.gate('today'); S.inToday = d.checkins.filter(x => x.color !== 'red').length; $('inToday').textContent = S.inToday; } catch { $('inToday').textContent = '—'; }
  }
  async function keepAwake() {
    try { if ('wakeLock' in navigator) S.wake = await navigator.wakeLock.request('screen'); } catch { /* not allowed: fine */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && $('scanner')) { keepAwake(); loadToday(); } });

  /* ---------- camera ---------- */
  async function startCam() {
    stopCam();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return camError('This browser can’t use the camera here. Open the gate link in Chrome (https).');
    try {
      S.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: S.facing, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    } catch (e) { return camError(e && e.name === 'NotAllowedError' ? 'Camera blocked. Allow the camera for this site in the browser settings, then reload.' : 'No camera found. Use “Find” below to let members in.'); }
    const v = $('video'); v.srcObject = S.stream; v.classList.toggle('mirror', S.facing === 'user');
    try { await v.play(); } catch { /* autoplay */ }
    $('camStart').hidden = true;
    if (!S.detector && 'BarcodeDetector' in window) {
      try { const f = await window.BarcodeDetector.getSupportedFormats(); if (f.includes('qr_code')) S.detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { S.detector = null; }
    }
    if (!S.detector && !window.jsQR) await loadScript('js/vendor/jsQR.js');
    loop();
  }
  const stopCam = () => { clearTimeout(S.timer); if (S.stream) S.stream.getTracks().forEach(t => t.stop()); S.stream = null; };
  const camError = msg => { const c = $('camStart'); c.hidden = false; c.innerHTML = `<p class="err">${esc(msg)}</p><button class="btn primary" id="startBtn">Try again</button>`; $('startBtn').onclick = startCam; };
  const loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });

  async function readFrame() {
    const v = $('video'); if (!v || v.readyState < 2 || !v.videoWidth) return '';
    if (S.detector) { const c = await S.detector.detect(v); return c[0] ? c[0].rawValue : ''; }
    const cv = $('cv'), w = 480, h = Math.round(v.videoHeight * w / v.videoWidth);
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.drawImage(v, 0, 0, w, h);
    const r = window.jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
    return r ? r.data : '';
  }
  async function loop() {
    if (!S.stream) return;
    if (!S.busy && $('result').hidden) {
      try {
        const text = await readFrame();
        if (text && !(text === S.last && Date.now() - S.lastAt < 6000)) { S.last = text; S.lastAt = Date.now(); await scan(text); }
      } catch { /* keep scanning */ }
    }
    S.timer = setTimeout(loop, 180);
  }

  /* ---------- results ---------- */
  async function scan(text) {
    if (!G.tokenFromText(text)) return show({ color: 'red', name: 'Not a member card', text: 'This QR is not a card of this gym.' });
    S.busy = true;
    try { const d = await G.api.gate('scan', { text }); show(d.result); }
    catch (e) { if (e.signedOut) return loginView(e.message); show({ color: 'red', name: 'Card not found', text: e.message }); }
    finally { S.busy = false; }
  }
  function show(r) {
    const el = $('result');
    const head = r.color === 'green' ? (r.again ? 'Welcome back' : 'Welcome') : r.color === 'yellow' ? 'Come in — fees due' : r.key ? 'Stop — fees due' : '';
    const sub = r.color === 'green' ? r.text : r.color === 'yellow' ? `${r.text}. Please pay at the desk.` : r.key ? `${r.text}. Please pay ${r.fee ? G.money(r.fee, S.gym) + ' ' : ''}at the desk first.` : r.text;
    el.className = `result ${r.color}`;
    el.innerHTML = `<div class="ricon" aria-hidden="true">${r.color === 'green' ? '✓' : r.color === 'yellow' ? '!' : '✕'}</div>
      <small>${esc(head)}</small><h2>${esc(r.name)}</h2><p>${esc(sub)}</p><span class="tap">Tap to close</span>`;
    el.hidden = false;
    U.sound(r.color);
    if (r.key && r.color !== 'red' && !r.again) { S.inToday++; $('inToday').textContent = S.inToday; }
    clearTimeout(S.hide); S.hide = setTimeout(hideResult, r.color === 'red' ? 6000 : 3500);
  }
  function hideResult() { $('result').hidden = true; clearTimeout(S.hide); }

  async function find() {
    const q = $('findQ').value.trim();
    if (q.length < 3) return ($('found').innerHTML = '<p class="small muted">Type at least 3 letters or digits.</p>');
    try {
      const { list } = await G.api.gate('find', { q });
      $('found').innerHTML = list.length ? list.map(m => `<button class="frow" data-enter="${esc(m.id)}"><b>${esc(m.name)}</b><small>${esc(m.phone)} · ${esc(m.text)}</small><span class="dot ${m.color}" aria-hidden="true"></span></button>`).join('') : '<p class="small muted">No member found.</p>';
    } catch (e) { if (e.signedOut) return loginView(e.message); $('found').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-enter]'); if (!b) return;
    U.unlockSound();
    try { const d = await G.api.gate('enter', { id: b.dataset.enter }); show(d.result); $('found').innerHTML = ''; $('findQ').value = ''; }
    catch (er) { U.toast(er.message, 'bad'); }
  });

  /* Demo only: act like a member scanned a card (one of each colour) */
  async function demoCards() {
    try {
      const d = await G.api.admin('load'), all = d.members, s = d.settings, today = G.today(s);
      const pick = c => all.find(m => G.gateColor(G.status(m, s, today).key) === c);
      const list = ['green', 'yellow', 'red'].map(pick).filter(Boolean);
      $('demoCards').innerHTML = list.map(m => `<button data-demoscan="${esc(m.id)}"><span class="dot ${G.gateColor(G.status(m, s, today).key)}"></span>${esc(m.name)}</button>`).join('');
      $('demoCards').onclick = async e => {
        const b = e.target.closest('[data-demoscan]'); if (!b) return;
        U.unlockSound();
        const { token } = await G.api.admin('card', { id: b.dataset.demoscan });
        scan(G.cardLink(location.href.replace(/[^/]*([?#].*)?$/, ''), token));
      };
    } catch { $('demoCards').closest('.demoscan').hidden = true; }
  }

  start();
})();
