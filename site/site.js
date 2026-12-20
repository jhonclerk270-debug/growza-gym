/* The public website: mobile menu, BMI / calorie tools and the free-trial form. Text comes from the page (#site-t). */
(function () {
  'use strict';
  document.documentElement.classList.add('js');
  var T = {};
  try { T = JSON.parse(document.getElementById('site-t').textContent || '{}'); } catch { T = {}; }
  var fill = function (s, v) { return String(s || '').replace(/\{(\w+)\}/g, function (m, k) { return v && v[k] !== undefined ? v[k] : m; }); };
  var num = function (form, name) { var el = form.elements[name]; return el ? parseFloat(String(el.value).replace(',', '.')) : NaN; };
  var show = function (out, html, ok) { out.className = 'out ' + (ok ? 'ok' : 'bad'); out.innerHTML = html; };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  function ready(fn) { if (document.readyState !== 'loading') fn(); else document.addEventListener('DOMContentLoaded', fn); }

  ready(function () {
    /* menu */
    var btn = document.querySelector('.menu-btn'), nav = document.getElementById('nav');
    if (btn && nav) btn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    /* BMI (same maths as packages/shared/src/site.ts) */
    var bmi = function (h, w) {
      if (!(h >= 80 && h <= 250 && w >= 20 && w <= 350)) return 0;
      var m = h / 100; return Math.round((w / (m * m)) * 10) / 10;
    };
    var band = function (b) { return b < 18.5 ? 'under' : b < 25 ? 'normal' : b < 30 ? 'over' : 'obese'; };
    var ACT = { low: 1.2, light: 1.375, moderate: 1.55, high: 1.725, athlete: 1.9 };

    var fb = document.getElementById('bmi');
    if (fb) fb.addEventListener('submit', function (e) {
      e.preventDefault();
      var out = fb.querySelector('.out'), b = bmi(num(fb, 'h'), num(fb, 'w'));
      if (!b) return show(out, esc(T.bad), false);
      show(out, '<big>' + b + '</big>' + esc(fill(T.bmi, { bmi: b, band: (T.band || {})[band(b)] })), true);
    });

    var fk = document.getElementById('kcal');
    if (fk) fk.addEventListener('submit', function (e) {
      e.preventDefault();
      var out = fk.querySelector('.out'), h = num(fk, 'h'), w = num(fk, 'w'), age = num(fk, 'age');
      var sex = (fk.querySelector('input[name="sex"]:checked') || {}).value === 'female' ? 'female' : 'male';
      var act = ACT[fk.elements.act.value] || 1.375;
      if (!(age >= 14 && age <= 100) || !bmi(h, w)) return show(out, esc(T.bad), false);
      var kcal = Math.round(((10 * w + 6.25 * h - 5 * age + (sex === 'male' ? 5 : -161)) * act) / 10) * 10;
      show(out, '<big>' + kcal + ' kcal</big>' + esc(fill(T.cal, { kcal: kcal })), true);
    });

    /* free-trial form → POST /api/app site.lead */
    var ft = document.getElementById('trial');
    if (ft) {
      var shown = Date.now(), busy = false;
      ft.addEventListener('submit', function (e) {
        e.preventDefault();
        if (busy) return;
        var out = ft.querySelector('.out'), send = ft.querySelector('button[type="submit"]');
        var data = { action: 'site.lead', elapsed: Date.now() - shown };
        ['name', 'phone', 'email', 'interest', 'message', 'website'].forEach(function (k) { data[k] = ft.elements[k] ? ft.elements[k].value : ''; });
        if (String(data.name).trim().length < 2) { ft.elements.name.focus(); return show(out, esc((T.errors || {})['validation.required'] || T.bad), false); }
        if (String(data.phone).replace(/\D/g, '').length < 7) { ft.elements.phone.focus(); return show(out, esc((T.errors || {})['validation.phone'] || T.bad), false); }
        busy = true; send.disabled = true; send.textContent = T.sending;
        fetch('/api/app', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gym-App': '1' }, body: JSON.stringify(data), credentials: 'same-origin' })
          .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
          .then(function (x) {
            if (x.ok) {
              var msg = '<p>' + esc(T.thanks) + '</p>';
              if (T.wa) {
                var wa = 'https://wa.me/' + T.wa + '?text=' + encodeURIComponent(fill(T.waTrial, { gym: T.gym, name: String(data.name).trim() }));
                msg += '<p class="fine">' + esc(T.thanksWa) + '</p><a class="btn" rel="noopener" target="_blank" href="' + esc(wa) + '">WhatsApp</a>';
              }
              ft.innerHTML = '';
              var p = document.createElement('div'); p.className = 'out ok'; p.setAttribute('role', 'status'); p.innerHTML = msg; ft.appendChild(p);
              var after = document.getElementById('wa-after'); if (after && after.parentNode) after.parentNode.hidden = true;
              return;
            }
            var code = x.j && x.j.code, field = x.j && x.j.field;
            show(out, esc((T.errors || {})[code] || T.error), false);
            if (field && ft.elements[field]) ft.elements[field].focus();
          })
          .catch(function () { show(out, esc(T.offline), false); })
          .then(function () { busy = false; if (send.isConnected) { send.disabled = false; send.textContent = T.send; } });
      });
    }
  });
})();
