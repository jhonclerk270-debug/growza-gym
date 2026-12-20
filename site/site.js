/* The public website: motion (scroll reveals, 3D tilt, parallax, swipe carousels, review deck, counters), the mobile menu,
   the BMI / calorie tools and the free-trial form. Text comes from the page (#site-t). Styles only through CSSOM (CSP-safe). */
(function () {
  'use strict';
  const root = document.documentElement;
  root.classList.remove('no-js');
  root.classList.add('js');
  let T = {};
  try { T = JSON.parse(document.getElementById('site-t').textContent || '{}'); } catch { T = {}; }
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rtl = root.dir === 'rtl';
  const fine = window.matchMedia('(pointer: fine)').matches;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const fill = (s, v) => String(s || '').replace(/\{(\w+)\}/g, (m, k) => (v && v[k] !== undefined ? v[k] : m));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const num = (form, name) => { const el = form.elements[name]; return el ? parseFloat(String(el.value).replace(',', '.')) : NaN; };
  const show = (out, html, ok) => { out.className = 'out ' + (ok ? 'ok' : 'bad'); out.innerHTML = html; };
  const ready = fn => (document.readyState !== 'loading' ? fn() : document.addEventListener('DOMContentLoaded', fn));

  ready(() => {
    /* ----- header, progress bar, menu ----- */
    const top = $('.top'), bar = $('.progress span');
    const btn = $('.menu-btn'), nav = $('#nav');
    if (btn && nav) {
      btn.addEventListener('click', () => {
        const open = nav.classList.toggle('open');
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      nav.addEventListener('click', e => { if (e.target.closest('a')) { nav.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); } });
    }
    /* ----- light / dark switch (theme.js applies the saved choice before paint) ----- */
    const themeBtn = $('.theme-btn'), metaColor = $('meta[name="theme-color"]');
    const paintMeta = () => { if (metaColor) metaColor.setAttribute('content', root.dataset.theme === 'light' ? '#f7f6f4' : '#0a0a0b'); };
    paintMeta();
    if (themeBtn) themeBtn.addEventListener('click', () => {
      const next = root.dataset.theme === 'light' ? 'dark' : 'light';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('site.theme', next); } catch { /* private mode */ }
      paintMeta();
    });

    /* ----- stagger indexes (CSS reads --i) ----- */
    $$('.split').forEach(h => $$('.w > span', h).forEach((s, i) => s.style.setProperty('--i', i)));
    $$('.programs, .stats, .steps, .facts, .gallery, .plan-grid, .contact').forEach(g => Array.from(g.children).forEach((c, i) => c.style.setProperty('--i', i % 6)));

    /* ----- hero intro ----- */
    const hero = $('.hero');
    if (hero) requestAnimationFrame(() => requestAnimationFrame(() => { hero.classList.add('ready'); $$('.split .w > span', hero).forEach(s => s.classList.add('go')); }));

    /* ----- count up ----- */
    const countUp = b => {
      if (b.dataset.done) return;
      b.dataset.done = '1';
      const n = Number(b.dataset.count), pre = b.dataset.pre || '', post = b.dataset.post || '';
      if (calm || !n) return;
      const t0 = performance.now(), dur = 1600;
      const step = now => {
        const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
        b.textContent = pre + Math.round(n * e).toLocaleString('en') + post;
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };

    /* ----- reveal on scroll ----- */
    const revealEls = $$('[data-reveal], .page-head .split, .join .split');
    if ('IntersectionObserver' in window && !calm) {
      const io = new IntersectionObserver(list => list.forEach(en => {
        if (!en.isIntersecting) return;
        en.target.classList.add('in');
        $$('[data-count]', en.target).forEach(countUp);
        if (en.target.matches('[data-count]')) countUp(en.target);
        io.unobserve(en.target);
      }), { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
      revealEls.forEach(el => io.observe(el));
      const cio = new IntersectionObserver(list => list.forEach(en => { if (en.isIntersecting) { countUp(en.target); cio.unobserve(en.target); } }), { threshold: 0.6 });
      $$('.float [data-count]').forEach(b => cio.observe(b));
    } else revealEls.forEach(el => el.classList.add('in'));

    /* ----- scroll-linked: progress, header, parallax ----- */
    const par = $$('[data-parallax]');
    let ticking = false;
    const onScroll = () => {
      ticking = false;
      const y = window.scrollY, h = document.documentElement.scrollHeight - innerHeight;
      if (bar) bar.style.transform = 'scaleX(' + (h > 0 ? y / h : 0) + ')';
      if (top) top.classList.toggle('scrolled', y > 24);
      if (calm) return;
      par.forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.bottom < -200 || r.top > innerHeight + 200) return;
        const k = Number(el.dataset.parallax) || 0;
        el.style.translate = '0 ' + ((r.top + r.height / 2 - innerHeight / 2) * k).toFixed(1) + 'px';
      });
    };
    addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
    onScroll();

    /* ----- 3D tilt, cursor glow, magnetic buttons (mouse only) ----- */
    if (fine && !calm) {
      $$('[data-tilt]').forEach(el => {
        const stage = $('.stage', el) || el;
        el.addEventListener('pointermove', e => {
          const r = el.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
          stage.style.setProperty('--ry', (x * 16).toFixed(2) + 'deg');
          stage.style.setProperty('--rx', (-y * 12).toFixed(2) + 'deg');
        });
        el.addEventListener('pointerleave', () => { stage.style.setProperty('--ry', '0deg'); stage.style.setProperty('--rx', '0deg'); });
      });
      $$('[data-glow]').forEach(el => el.addEventListener('pointermove', e => {
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', ((e.clientX - r.left) / r.width * 100).toFixed(1) + '%');
        el.style.setProperty('--my', ((e.clientY - r.top) / r.height * 100).toFixed(1) + '%');
      }));
      $$('.programs .prog, .plan-grid .plan').forEach(card => {
        card.addEventListener('pointermove', e => {
          const r = card.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
          card.style.transform = 'perspective(900px) rotateY(' + (x * 10).toFixed(2) + 'deg) rotateX(' + (-y * 10).toFixed(2) + 'deg) translateY(-6px)';
        });
        card.addEventListener('pointerleave', () => { card.style.transform = ''; });
      });
      $$('.magnet').forEach(b => {
        b.addEventListener('pointermove', e => {
          const r = b.getBoundingClientRect();
          b.style.translate = ((e.clientX - r.left - r.width / 2) * 0.18).toFixed(1) + 'px ' + ((e.clientY - r.top - r.height / 2) * 0.3).toFixed(1) + 'px';
        });
        b.addEventListener('pointerleave', () => { b.style.translate = ''; });
      });
    }

    /* ----- swipe carousels (plans coverflow, trainers) ----- */
    $$('[data-carousel]').forEach(car => {
      const track = $('.track', car);
      if (!track) return;
      const items = Array.from(track.children);
      const sib = car.nextElementSibling;
      const navEl = sib && sib.classList.contains('car-nav') ? sib : $('.sec-head .car-nav', car.closest('section'));
      const step = () => (items[0] ? items[0].getBoundingClientRect().width + 19 : 300);
      if (navEl) $$('[data-dir]', navEl).forEach(b => b.addEventListener('click', () => {
        track.scrollBy({ left: Number(b.dataset.dir) * step() * (rtl ? -1 : 1), behavior: calm ? 'auto' : 'smooth' });
      }));
      if (car.classList.contains('coverflow') && !calm) {
        const flow = () => {
          const c = track.getBoundingClientRect(), mid = c.left + c.width / 2;
          items.forEach(it => {
            const r = it.getBoundingClientRect();
            const o = Math.max(-1.6, Math.min(1.6, (r.left + r.width / 2 - mid) / r.width));
            it.style.setProperty('--ry', (-o * 22).toFixed(1) + 'deg');
            it.style.setProperty('--sc', (1 - Math.min(1, Math.abs(o)) * 0.1).toFixed(3));
            it.style.setProperty('--op', (1 - Math.min(1, Math.abs(o)) * 0.35).toFixed(3));
          });
        };
        track.addEventListener('scroll', () => requestAnimationFrame(flow), { passive: true });
        addEventListener('resize', flow);
        const f = $('.featured', track);
        if (f) track.scrollLeft += f.getBoundingClientRect().left + f.offsetWidth / 2 - (track.getBoundingClientRect().left + track.clientWidth / 2);
        flow();
      }
      /* mouse drag (touch already swipes natively) */
      let down = false, sx = 0, sl = 0, moved = false;
      track.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') return; down = true; moved = false; sx = e.clientX; sl = track.scrollLeft; });
      addEventListener('pointermove', e => {
        if (!down) return;
        const dx = e.clientX - sx;
        if (Math.abs(dx) > 5) { moved = true; track.classList.add('drag'); }
        track.scrollLeft = sl - dx;
      });
      addEventListener('pointerup', () => {
        if (!down) return;
        down = false;
        track.classList.remove('drag');
        if (moved) { const w = step(); track.scrollTo({ left: Math.round(track.scrollLeft / w) * w, behavior: 'smooth' }); }
      });
      track.addEventListener('click', e => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
    });

    /* ----- review deck: swipe the top card away ----- */
    $$('[data-deck]').forEach(deck => {
      const cards = $$('.card-q', deck);
      if (!cards.length) return;
      let order = cards.map((_, i) => i);
      const layout = () => order.forEach((ci, pos) => {
        const c = cards[ci];
        c.style.setProperty('--d', Math.min(pos, 3));
        c.classList.toggle('top', pos === 0);
        c.setAttribute('aria-hidden', pos === 0 ? 'false' : 'true');
        c.style.transform = '';
      });
      const next = dir => {
        const c = cards[order[0]];
        c.style.transform = 'translateX(' + (dir * 130) + '%) rotate(' + (dir * 18) + 'deg)';
        c.classList.add('gone');
        setTimeout(() => { c.classList.remove('gone'); order = order.slice(1).concat(order[0]); layout(); }, calm ? 0 : 380);
      };
      const prev = () => { order = [order[order.length - 1]].concat(order.slice(0, -1)); layout(); };
      layout();
      const navEl = $('.car-nav', deck.parentElement);
      if (navEl) $$('[data-dir]', navEl).forEach(b => b.addEventListener('click', () => (Number(b.dataset.dir) > 0 ? next(rtl ? -1 : 1) : prev())));
      let sx = 0, dx = 0, dragging = null;
      deck.addEventListener('pointerdown', e => {
        const c = e.target.closest('.card-q.top');
        if (!c || cards.length < 2) return;
        dragging = c; sx = e.clientX; dx = 0;
        c.classList.add('dragging');
        c.setPointerCapture(e.pointerId);
      });
      deck.addEventListener('pointermove', e => {
        if (!dragging) return;
        dx = e.clientX - sx;
        dragging.style.transform = 'translateX(' + dx + 'px) rotate(' + (dx / 18) + 'deg)';
      });
      const end = () => {
        if (!dragging) return;
        const c = dragging; dragging = null;
        c.classList.remove('dragging');
        if (Math.abs(dx) > 90) next(dx > 0 ? 1 : -1); else c.style.transform = '';
      };
      deck.addEventListener('pointerup', end);
      deck.addEventListener('pointercancel', end);
      deck.tabIndex = 0;
      deck.addEventListener('keydown', e => { if (e.key === 'ArrowRight') next(1); if (e.key === 'ArrowLeft') prev(); });
      if (!calm && cards.length > 1) {
        let hover = false;
        deck.addEventListener('pointerenter', () => { hover = true; });
        deck.addEventListener('pointerleave', () => { hover = false; });
        setInterval(() => {
          const r = deck.getBoundingClientRect();
          if (!hover && !dragging && !document.hidden && r.top < innerHeight && r.bottom > 0) next(rtl ? -1 : 1);
        }, 6000);
      }
    });

    /* ----- BMI / calories (same maths as packages/shared/src/site.ts) ----- */
    const bmi = (h, w) => {
      if (!(h >= 80 && h <= 250 && w >= 20 && w <= 350)) return 0;
      const m = h / 100; return Math.round((w / (m * m)) * 10) / 10;
    };
    const band = b => (b < 18.5 ? 'under' : b < 25 ? 'normal' : b < 30 ? 'over' : 'obese');
    const ACT = { low: 1.2, light: 1.375, moderate: 1.55, high: 1.725, athlete: 1.9 };
    const fb = $('#bmi');
    if (fb) fb.addEventListener('submit', e => {
      e.preventDefault();
      const out = $('.out', fb), b = bmi(num(fb, 'h'), num(fb, 'w')), needle = $('.needle', fb);
      if (!b) return show(out, esc(T.bad), false);
      if (needle) { needle.style.setProperty('--pos', Math.max(0, Math.min(98, ((b - 12) / 28) * 100)) + '%'); needle.style.setProperty('--show', 1); }
      show(out, '<big>' + b + '</big>' + esc(fill(T.bmi, { bmi: b, band: (T.band || {})[band(b)] })), true);
    });
    const fk = $('#kcal');
    if (fk) fk.addEventListener('submit', e => {
      e.preventDefault();
      const out = $('.out', fk), h = num(fk, 'h'), w = num(fk, 'w'), age = num(fk, 'age');
      const sex = (fk.querySelector('input[name="sex"]:checked') || {}).value === 'female' ? 'female' : 'male';
      const act = ACT[fk.elements.act.value] || 1.375;
      if (!(age >= 14 && age <= 100) || !bmi(h, w)) return show(out, esc(T.bad), false);
      const kcal = Math.round(((10 * w + 6.25 * h - 5 * age + (sex === 'male' ? 5 : -161)) * act) / 10) * 10;
      show(out, '<big>' + kcal + ' kcal</big>' + esc(fill(T.cal, { kcal: kcal })), true);
    });

    /* ----- free-trial form → POST /api/app site.lead ----- */
    const ft = $('#trial');
    if (ft) {
      const shown = Date.now();
      let busy = false;
      // 'Join with this plan' on the home page: pick that plan in the form and scroll to it (no reload)
      $$('a[data-plan]').forEach(l => l.addEventListener('click', e => {
        const r = $$('input[name="interest"]', ft).find(i => i.value === l.dataset.plan);
        if (r) r.checked = true;
        e.preventDefault();
        $('#join').scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
        history.replaceState(null, '', '#join');
      }));
      ft.addEventListener('submit', e => {
        e.preventDefault();
        if (busy) return;
        const out = $('.out', ft), send = $('button[type="submit"]', ft), lbl = $('.lbl', send);
        const data = { action: 'site.lead', elapsed: Date.now() - shown };
        ['name', 'phone', 'email', 'interest', 'message', 'website'].forEach(k => { const el = ft.elements[k]; data[k] = el ? el.value : ''; });
        const bad = (field, key) => { const el = ft.elements[field]; if (el && el.focus) { el.setAttribute('aria-invalid', 'true'); el.focus(); } show(out, esc((T.errors || {})[key] || T.bad), false); };
        $$('[aria-invalid]', ft).forEach(el => el.removeAttribute('aria-invalid'));
        if (String(data.name).trim().length < 2) return bad('name', 'validation.required');
        if (String(data.phone).replace(/\D/g, '').length < 7) return bad('phone', 'validation.phone');
        busy = true; send.disabled = true;
        if (lbl) lbl.textContent = T.sending;
        const spin = document.createElement('span'); spin.className = 'spin'; spin.setAttribute('aria-hidden', 'true'); send.appendChild(spin);
        fetch('/api/app', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gym-App': '1' }, body: JSON.stringify(data), credentials: 'same-origin' })
          .then(r => r.json().then(j => ({ ok: r.ok, j: j })))
          .then(x => {
            if (x.ok) {
              let msg = '<div class="done" role="status"><svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="25" fill="none" stroke-width="4"/><path d="M31 43l8 8 15-17" fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
              msg += '<h3>' + esc(T.thanks) + '</h3>';
              if (T.wa) {
                const wa = 'https://wa.me/' + T.wa + '?text=' + encodeURIComponent(fill(T.waTrial, { gym: T.gym, name: String(data.name).trim() }));
                msg += '<p class="muted">' + esc(T.thanksWa) + '</p><a class="btn" rel="noopener" target="_blank" href="' + esc(wa) + '">WhatsApp</a>';
              }
              ft.innerHTML = msg + '</div>';
              const after = $('#wa-after'); if (after) after.hidden = true;
              return;
            }
            const code = x.j && x.j.code, field = x.j && x.j.field;
            show(out, esc((T.errors || {})[code] || T.error), false);
            if (field && ft.elements[field] && ft.elements[field].focus) ft.elements[field].focus();
          })
          .catch(() => show(out, esc(T.offline), false))
          .then(() => { busy = false; if (send.isConnected) { send.disabled = false; if (lbl) lbl.textContent = T.send; spin.remove(); } });
      });
    }
  });
})();
