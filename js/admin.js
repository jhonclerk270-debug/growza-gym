/* Growza Gym — the owner's panel: Home, Members, Fees, Gayab, Settings. */
(function () {
  const G = window.G, U = G.ui, { $, esc } = U;
  const S = { tab: 'home', filter: 'all', q: '', feeTab: 'late', shown: 150, day: '', dayList: null };
  const BASE = location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
  const st = m => G.status(m, S.settings, S.today);
  const sText = m => G.statusText(m, S.settings, S.today);
  const planOf = id => S.plans.find(p => p.id === id) || S.plans[0];
  const money = n => G.money(n, S.settings);
  const byId = id => S.members.find(m => m.id === id);
  const methods = () => G.country(S.settings).methods;

  /* ---------- start ---------- */
  async function start() {
    const live = await G.api.init();
    document.body.classList.toggle('demo', !live);
    if (!G.api.token('admin')) return loginView();
    try { await load(); } catch (e) { if (e.signedOut || e.status === 401) return loginView(); return fatal(e.message); }
    render(); startPolling();
  }
  async function load() {
    const d = await G.api.admin('load');
    Object.assign(S, d);
    S.day = S.day || d.today;
    if (S.day === d.today) S.dayList = d.checkins;
    S.alertTab = S.alertTab || 'new';
  }
  const fatal = msg => { $('app').innerHTML = `<div class="center"><div class="card"><h2>Could not open</h2><p class="muted">${esc(msg)}</p><button class="btn primary" data-reload>Try again</button></div></div>`; };

  function loginView(msg = '') {
    const demo = !G.api.live;
    $('app').innerHTML = `<div class="center"><form class="card login" id="loginForm" autocomplete="off">
      <div class="logo big" aria-hidden="true">💪</div><h1>Gym owner</h1>
      <p class="muted">Enter your owner PIN</p>
      <input id="pin" class="pinin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="current-password" aria-label="Owner PIN" required>
      <p class="err" id="loginErr" role="alert">${esc(msg)}</p>
      <button class="btn primary block" type="submit">Open</button>
      ${demo ? `<p class="demo-note">Demo — the PIN is <b>${G.api.DEMO_OWNER_PIN}</b>. Everything stays in this browser.</p>` : ''}
    </form></div>`;
    $('pin').focus();
    $('loginForm').onsubmit = async e => {
      e.preventDefault();
      const btn = e.target.querySelector('button'); btn.disabled = true;
      try { const r = await G.api.admin('login', { pin: $('pin').value }); G.api.setToken('admin', r.token); await load(); render(); startPolling(); }
      catch (er) { $('loginErr').textContent = er.message; btn.disabled = false; $('pin').select(); }
    };
  }

  /* ---------- layout ---------- */
  const TABS = [['home', 'Dashboard', '🏠'], ['alerts', 'Security alerts', '🚨'], ['members', 'Members', '👥'], ['fees', 'Fees due', '💸'], ['gayab', 'Gayab members', '😴'], ['checkins', 'Attendance', '✅'], ['settings', 'Settings', '⚙️']];
  const unseen = () => (S.alerts || []).filter(a => !a.seen);
  function counts() {
    const late = [], soon = [], gayab = [];
    for (const m of S.members) {
      const k = st(m).key;
      if (k === 'grace' || k === 'expired') late.push(m); else if (k === 'soon') soon.push(m);
      if (G.isGayab(m, S.settings, S.today)) gayab.push(m);
    }
    return { late, soon, gayab };
  }
  /* Left sidebar with every section; on a phone it slides in from the ☰ button. */
  function render() {
    const c = counts();
    const title = (TABS.find(t => t[0] === S.tab) || TABS[0])[1];
    $('app').innerHTML = `
      <div class="shell">
        <aside class="side" id="side" aria-label="Admin menu">
          <div class="brand"><span class="logo" aria-hidden="true">💪</span><div><b>${esc(S.settings.name)}</b><small>${G.api.live ? 'Owner panel' : 'Demo gym'}</small></div></div>
          <nav class="snav" id="snav" aria-label="Sections">${navHtml(c)}</nav>
          <div class="sfoot">
            <a class="btn block" href="gate.html">🚪 Open gate screen</a>
            <button class="btn ghost block" data-logout>Log out</button>
          </div>
        </aside>
        <div class="scrim" data-menu aria-hidden="true"></div>
        <div class="content">
          <header class="top">
            <button class="btn sm ghost menubtn" data-menu aria-label="Open menu" aria-controls="side">☰</button>
            <div class="ptitle"><h1>${esc(title)}</h1><small>${esc(G.fmtDate(S.today))}${G.api.live ? '' : ' · Demo'}</small></div>
            <div class="topbtns">
              <button class="btn sm bell${unseen().length ? ' hot' : ''}" data-tab="alerts" aria-label="Security alerts: ${unseen().length} new" id="bell">🚨 <span id="bellN">${unseen().length || ''}</span></button>
              <button class="btn sm ghost" data-refresh title="Refresh" aria-label="Refresh">↻</button>
            </div>
          </header>
          <main id="main" tabindex="-1"></main>
        </div>
      </div>`;
    renderTab(c);
  }
  function navHtml(c = counts()) {
    const badge = { alerts: unseen().length, fees: c.late.length, gayab: c.gayab.length };
    return TABS.map(([k, l, i]) => `<button data-tab="${k}" aria-current="${S.tab === k ? 'page' : 'false'}"><i aria-hidden="true">${i}</i><span>${l}</span>${badge[k] ? `<em class="${k === 'alerts' ? 'hot' : ''}">${badge[k]}</em>` : ''}</button>`).join('');
  }
  /** Badges and the bell, without redrawing the page (used by the live alert check) */
  function refreshBadges() {
    if ($('snav')) $('snav').innerHTML = navHtml();
    const n = unseen().length;
    if ($('bell')) { $('bell').classList.toggle('hot', !!n); $('bellN').textContent = n || ''; $('bell').setAttribute('aria-label', `Security alerts: ${n} new`); }
    document.title = (n ? `(${n}) ` : '') + 'Gym Admin';
  }
  function renderTab(c = counts()) {
    const main = $('main');
    main.innerHTML = { home, alerts, members, fees, gayab, checkins, settings }[S.tab](c);
    if (S.tab === 'members') bindMembers();
    if (S.tab === 'settings') bindSettings();
    refreshBadges();
  }
  const go = tab => { S.tab = tab; document.body.classList.remove('menu-open'); render(); window.scrollTo(0, 0); };

  /* ---------- rows ---------- */
  function memberRow(m, extra = '') {
    const s = st(m), p = planOf(m.planId);
    return `<div class="mrow">
      <button class="av" data-edit="${m.id}" aria-label="Open ${esc(m.name)}">${esc(U.initials(m.name))}</button>
      <div class="mi"><button class="link" data-edit="${m.id}">${esc(m.name)}</button><small>${esc(m.phone || 'No phone')} · ${esc(p ? p.name : '')} · ${money(m.fee)}</small>${extra}</div>
      <div class="ms">${U.pill(s.key, sText(m))}</div>
      <div class="ma">
        ${s.key === 'left' ? '' : `<button class="btn sm primary" data-fee="${m.id}">💸 Fee</button>`}
        <button class="btn sm wa" data-wa="${m.id}|${s.key === 'ok' ? 'welcome' : 'remind'}" title="${s.key === 'ok' ? 'Send card on WhatsApp' : 'Send fee reminder on WhatsApp'}" aria-label="WhatsApp ${esc(m.name)}">💬</button>
        <button class="btn sm ghost" data-card="${m.id}" title="Member card (QR)" aria-label="Card of ${esc(m.name)}">🪪</button>
      </div></div>`;
  }
  const reminded = (m, kind) => m.remindedAt && (!kind || m.remindKind === kind) ? `<small class="sent">✓ WhatsApp sent ${esc(U.ago(m.remindedAt))}</small>` : '';

  /* ---------- Home ---------- */
  function home(c) {
    const today = S.today;
    const active = S.members.filter(m => ['ok', 'soon', 'grace'].includes(st(m).key)).length;
    const monthTotal = S.payments.reduce((a, p) => a + p.amount, 0);
    const todayPays = S.payments.filter(p => p.day === today);
    const todayTotal = todayPays.reduce((a, p) => a + p.amount, 0);
    const lateAmt = c.late.reduce((a, m) => a + (m.fee || 0), 0);
    const inCount = (S.checkins || []).filter(x => x.color !== 'red').length;
    const fresh = unseen();
    const todayAlerts = (S.alerts || []).filter(x => x.day === today);
    const urgent = [...c.late].sort((a, b) => (b.dueDate < a.dueDate ? -1 : 1)).filter(m => st(m).days >= -31).slice(0, 5);
    return `
      ${!G.api.live ? `<div class="banner">👋 This is a demo gym with sample members. Try: take a fee, send a WhatsApp reminder, open the Gate screen and scan a member card.</div>` : ''}
      ${fresh.length ? `<button class="alertbar" data-tab="alerts"><span class="pulse" aria-hidden="true"></span><b>🚨 ${fresh.length} new security alert${fresh.length > 1 ? 's' : ''}</b><span>${esc(fresh.slice(0, 3).map(x => x.name).join(', '))}${fresh.length > 3 ? '…' : ''} scanned without paid fees</span><i aria-hidden="true">›</i></button>` : ''}
      <section class="stats">
        <div class="stat"><small>Collected this month</small><b>${money(monthTotal)}</b><span>${S.payments.length} payments</span></div>
        <div class="stat"><small>Collected today</small><b>${money(todayTotal)}</b><span>${todayPays.length} payments</span></div>
        <button class="stat${c.late.length ? ' warn' : ''}" data-tab="fees"><small>Fees late</small><b>${c.late.length}</b><span>${money(lateAmt)} pending</span></button>
        <div class="stat"><small>Active members</small><b>${active}</b><span>${S.members.filter(m => !m.left).length} total</span></div>
        <button class="stat" data-tab="checkins"><small>Came today</small><b>${inCount}</b><span>checked in</span></button>
        <button class="stat${todayAlerts.length ? ' warn' : ''}" data-tab="alerts"><small>Unpaid scans today</small><b>${todayAlerts.length}</b><span>security alerts</span></button>
      </section>
      <section class="card"><div class="chead"><h3>Fees to collect</h3><button class="btn sm ghost" data-tab="fees">See all</button></div>
        ${urgent.length ? urgent.map(m => memberRow(m, reminded(m, 'remind'))).join('') : '<p class="empty">🎉 No late fees right now.</p>'}</section>
      <section class="card"><div class="chead"><h3>😴 Gayab members</h3><button class="btn sm ghost" data-tab="gayab">See all (${c.gayab.length})</button></div>
        <p class="muted small">${c.gayab.length ? `${c.gayab.length} paid member${c.gayab.length > 1 ? 's have' : ' has'} not come for ${S.settings.gayabDays}+ days. A friendly WhatsApp brings many back.` : 'Everyone is coming 💪'}</p></section>
      <div class="quick"><button class="btn primary" data-add>＋ Add member</button><a class="btn" href="gate.html">🚪 Open gate screen</a></div>`;
  }

  /* ---------- Security alerts ---------- */
  const HOW = { qr: 'QR card', desk: 'let in at the gate desk', owner: 'let in by the owner' };
  function alertCard(a) {
    const m = byId(a.memberId), red = a.color === 'red';
    const when = a.day === S.today ? 'Today' : G.fmtShort(a.day);
    return `<article class="acard ${a.color}${a.seen ? '' : ' new'}">
      <div class="aic" aria-hidden="true">${red ? '✕' : '!'}</div>
      <div class="abody">
        <div class="atop"><b>${esc(a.name)}</b>${a.seen ? '' : '<span class="tag new">NEW</span>'}${a.paid ? '<span class="tag ok">✓ Paid after the alert</span>' : ''}</div>
        <p>${red ? '<b class="redt">Stopped at the gate</b>' : '<b class="yelt">Came in</b>'} — fees not paid · ${esc(a.text)}${a.fee ? ` · ${money(a.fee)}` : ''}</p>
        <small>${esc(when)} at ${esc(G.fmtTime(a.at, S.settings))} · ${a.count > 1 ? `scanned <b>${a.count} times</b>` : 'scanned once'} · ${esc(HOW[a.how] || 'QR card')}${a.phone ? ` · ${esc(a.phone)}` : ''}</small>
      </div>
      <div class="aact">
        ${m && !a.paid ? `<button class="btn sm primary" data-fee="${m.id}">💸 Take fee</button><button class="btn sm wa" data-wa="${m.id}|remind" aria-label="WhatsApp reminder to ${esc(a.name)}">💬 Remind</button>` : ''}
        ${a.seen ? '' : `<button class="btn sm ghost" data-seen="${esc(a.id)}">✓ Seen</button>`}
      </div></article>`;
  }
  function alerts() {
    const all = S.alerts || [], fresh = unseen();
    const list = S.alertTab === 'all' ? all : fresh;
    return `<div class="banner danger">🚨 When a member scans their QR (or is let in at the desk) and the fees are <b>not paid</b>, it shows here at once — with a sound on this screen. Taking the fee closes the alert.</div>
      <div class="row spread">
        <div class="chips" role="group" aria-label="Which alerts">
          <button data-alerttab="new" aria-pressed="${S.alertTab !== 'all'}">🔔 New (${fresh.length})</button>
          <button data-alerttab="all" aria-pressed="${S.alertTab === 'all'}">All — last 7 days (${all.length})</button></div>
        ${fresh.length ? '<button class="btn sm ghost" data-seeall>✓ Mark all as seen</button>' : ''}
      </div>
      <div class="alist">${list.length ? list.map(alertCard).join('') : `<p class="empty card">${S.alertTab === 'all' ? 'No alerts in the last 7 days. 🎉' : '✅ No new alerts. Everyone who scanned has paid.'}</p>`}</div>`;
  }

  /* ---------- Attendance (check-ins of a day) ---------- */
  function checkins() {
    const list = S.dayList;
    const ok = (list || []).filter(x => x.color !== 'red').length;
    return `<section class="card"><div class="chead"><h3>${S.day === S.today ? 'Today' : esc(G.fmtDate(S.day))}${list ? ` · ${ok} came in` : ''}</h3>
        <div class="row"><input type="date" id="dayPick" value="${esc(S.day)}" max="${esc(S.today)}" aria-label="Day"><button class="btn sm ghost" data-dayload aria-label="Reload">↻</button></div></div>
        ${list ? (list.length ? `<div class="clist">${list.map(x => `<div class="crow"><span class="time">${esc(G.fmtTime(x.at, S.settings))}</span><b>${esc(x.name)}</b>${U.pill(x.color === 'red' ? 'expired' : x.color === 'yellow' ? 'grace' : 'ok', x.color === 'red' ? 'Stopped — fees due' : x.color === 'yellow' ? 'In — fees due' : 'In')}</div>`).join('')}</div>` : '<p class="empty">Nobody checked in on this day.</p>') : '<p class="empty">Loading…</p>'}
      </section>`;
  }

  /* ---------- Members ---------- */
  const FILTERS = [['all', 'All'], ['ok', 'Active'], ['soon', 'Due soon'], ['late', 'Late'], ['left', 'Left']];
  function memberList() {
    const q = S.q.trim().toLowerCase(), digits = q.replace(/\D/g, '');
    return S.members.filter(m => {
      const k = st(m).key;
      if (S.filter === 'late' ? !(k === 'grace' || k === 'expired') : S.filter !== 'all' && k !== S.filter) return false;
      if (S.filter === 'all' && k === 'left') return false;
      if (!q) return true;
      return m.name.toLowerCase().includes(q) || (digits.length >= 3 && String(m.phone || '').replace(/\D/g, '').includes(digits));
    }).sort((a, b) => a.name.localeCompare(b.name));
  }
  function members() {
    const list = memberList();
    return `<div class="toolbar">
        <input id="mq" type="search" placeholder="Search name or phone" value="${esc(S.q)}" aria-label="Search members">
        <button class="btn primary" data-add>＋ Add</button><button class="btn ghost" data-import>⬆ Import list</button></div>
      <div class="chips" role="group" aria-label="Filter">${FILTERS.map(([k, l]) => `<button data-filter="${k}" aria-pressed="${S.filter === k}">${l}</button>`).join('')}</div>
      <p class="muted small" id="mcount">${list.length} member${list.length === 1 ? '' : 's'}</p>
      <div class="card list" id="mlist">${listHtml(list)}</div>`;
  }
  const listHtml = list => list.length ? list.slice(0, S.shown).map(m => memberRow(m)).join('') + (list.length > S.shown ? `<button class="btn ghost block" data-more>Show more (${list.length - S.shown})</button>` : '') : `<p class="empty">${S.members.length ? 'No member matches.' : 'No members yet. Add your first member or import your old register.'}</p>`;
  function bindMembers() {
    const q = $('mq');
    q.oninput = () => { S.q = q.value; S.shown = 150; const l = memberList(); $('mlist').innerHTML = listHtml(l); $('mcount').textContent = `${l.length} member${l.length === 1 ? '' : 's'}`; };
  }

  /* ---------- Fees ---------- */
  function fees(c) {
    const late = [...c.late].sort((a, b) => (b.dueDate < a.dueDate ? -1 : 1));
    const soon = [...c.soon].sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1));
    const list = S.feeTab === 'late' ? late : soon;
    const amt = list.reduce((a, m) => a + (m.fee || 0), 0);
    const old = late.filter(m => st(m).days < -60).length;
    return `<div class="chips" role="group" aria-label="Which fees">
        <button data-feetab="late" aria-pressed="${S.feeTab === 'late'}">🔴 Late (${late.length})</button>
        <button data-feetab="soon" aria-pressed="${S.feeTab === 'soon'}">🟡 Due in ${S.settings.soonDays} days (${soon.length})</button></div>
      <div class="sumbar"><span>${list.length} member${list.length === 1 ? '' : 's'}</span><b>${money(amt)}</b></div>
      <p class="muted small">💬 opens WhatsApp with a ready reminder. You only press send.</p>
      <div class="card list">${list.length ? list.map(m => memberRow(m, reminded(m, 'remind'))).join('') : `<p class="empty">${S.feeTab === 'late' ? '🎉 Nobody is late.' : 'Nobody is due in the next days.'}</p>`}</div>
      ${S.feeTab === 'late' && old ? `<p class="muted small">${old} member${old > 1 ? 's are' : ' is'} more than 2 months late. If they stopped coming, open them and tick “Left the gym” so they leave this list.</p>` : ''}`;
  }

  /* ---------- Gayab ---------- */
  function gayab(c) {
    const list = c.gayab.map(m => ({ m, away: G.awayDays(m, S.settings, S.today) })).sort((a, b) => (b.away ?? 999) - (a.away ?? 999));
    return `<div class="banner soft">😴 Members who paid but stopped coming for ${S.settings.gayabDays}+ days. A friendly message brings many back — before they leave for good.</div>
      <div class="card list">${list.length ? list.map(({ m, away }) => {
        const s = st(m);
        return `<div class="mrow"><button class="av" data-edit="${m.id}" aria-label="Open ${esc(m.name)}">${esc(U.initials(m.name))}</button>
          <div class="mi"><button class="link" data-edit="${m.id}">${esc(m.name)}</button><small>${away == null ? 'Never came since joining' : `Last came ${away} days ago`} · ${esc(sText(m))}</small>${reminded(m, 'gayab')}</div>
          <div class="ms">${U.pill('grace', away == null ? 'Never came' : `${away} days away`)}</div>
          <div class="ma"><button class="btn sm wa" data-wa="${m.id}|gayab">💬 Miss you</button>${s.key !== 'ok' ? `<button class="btn sm primary" data-fee="${m.id}">💸 Fee</button>` : ''}</div></div>`;
      }).join('') : '<p class="empty">💪 Everyone is coming. No gayab members.</p>'}</div>`;
  }

  /* ---------- Settings ---------- */
  function settings() {
    const s = S.settings, g = S.gate || {};
    const tplHelp = '{name} {gym} {due} {amount} {days} {link} {method}';
    return `
      <section class="card"><h3>Gym</h3><form id="gymForm" class="form">
        <label>Gym name<input name="name" maxlength="60" value="${esc(s.name)}" required></label>
        <label>City<input name="city" maxlength="60" value="${esc(s.city)}"></label>
        <label>Gym WhatsApp / phone<input name="phone" maxlength="20" inputmode="tel" value="${esc(s.phone)}"></label>
        <label>Country<select name="country">${Object.entries(G.COUNTRIES).map(([k, c]) => `<option value="${k}" ${s.country === k ? 'selected' : ''}>${c.label} (${c.currency})</option>`).join('')}</select></label>
        <label>Remind before fee date (days)<input name="soonDays" type="number" min="0" max="15" value="${s.soonDays}"></label>
        <label>Extra days after the fee date (may still enter)<input name="graceDays" type="number" min="0" max="30" value="${s.graceDays}"></label>
        <label>“Gayab” after (days without coming)<input name="gayabDays" type="number" min="3" max="60" value="${s.gayabDays}"></label>
        <button class="btn primary" type="submit">Save</button></form></section>

      <section class="card"><h3>Plans & fees</h3><p class="muted small">What members can pay for. Months = how far one payment moves the fee date.</p>
        <div id="plans">${S.plans.map(planRow).join('')}</div>
        <div class="row"><button class="btn ghost" data-addplan>＋ Add plan</button><button class="btn primary" data-saveplans>Save plans</button></div></section>

      <section class="card"><h3>🚪 Gate screen</h3>
        <p class="muted small">Put a phone or tablet at the entrance. Members show their card QR → <b>green</b> = come in, <b>red</b> = fees due.</p>
        ${g.on ? `<div class="gatepin"><small>Gate PIN</small><b>${esc(g.pin)}</b></div>
          <p class="small">On the gate phone open <a href="gate.html" class="mono">${esc(BASE)}gate.html</a> and type this PIN.</p>
          <div class="row"><button class="btn ghost" data-gatepin>New PIN</button><button class="btn ghost danger" data-gateoff>Turn off</button></div>`
        : `<button class="btn primary" data-gatepin>Make gate PIN</button>`}
        <p class="muted small">You can also open the gate screen on this phone — your owner login works there.</p></section>

      <section class="card"><h3>💬 WhatsApp messages</h3><p class="muted small">You can use: <span class="mono">${esc(tplHelp)}</span></p>
        <form id="tplForm" class="form">
          ${[['remind', 'Fee reminder'], ['receipt', 'Receipt after fees'], ['gayab', 'Gayab (miss you)'], ['welcome', 'Welcome + member card']].map(([k, l]) => `<label>${l}<textarea name="${k}" rows="3" maxlength="600">${esc(s.tpl[k])}</textarea></label>`).join('')}
          <div class="row"><button class="btn primary" type="submit">Save messages</button><button class="btn ghost" type="button" data-tplreset>Back to default</button></div></form></section>

      <section class="card"><h3>📊 Month report</h3>
        <div class="row"><input type="month" id="repMonth" value="${esc(S.today.slice(0, 7))}" max="${esc(S.today.slice(0, 7))}" aria-label="Month"><button class="btn ghost" data-report>Show</button></div>
        <div id="report"></div></section>

      <section class="card"><h3>Account</h3><div class="row">
        <button class="btn ghost" data-logout>Log out</button>
        ${G.api.live ? '' : '<button class="btn ghost danger" data-resetdemo>Reset demo data</button>'}</div>
        ${G.api.live ? '<p class="muted small">To change the owner PIN, change ADMIN_PIN in the server settings (Vercel). Every phone is then logged out.</p>' : ''}</section>`;
  }
  const planRow = p => `<div class="planrow" data-plan="${esc(p.id)}">
    <input data-k="name" value="${esc(p.name)}" maxlength="40" aria-label="Plan name" placeholder="Plan name">
    <label class="mini">Months<input data-k="months" type="number" min="1" max="24" value="${p.months}"></label>
    <label class="mini">Price<input data-k="price" type="number" min="0" value="${p.price}"></label>
    <button class="btn sm ghost" data-delplan aria-label="Remove plan">✕</button></div>`;
  function bindSettings() {
    $('gymForm').onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      await save(() => G.api.admin('saveSettings', { settings: { ...S.settings, ...f } }), d => { S.settings = d.settings; }, 'Saved');
    };
    $('tplForm').onsubmit = async e => {
      e.preventDefault();
      const tpl = Object.fromEntries(new FormData(e.target));
      await save(() => G.api.admin('saveSettings', { settings: { ...S.settings, tpl } }), d => { S.settings = d.settings; }, 'Messages saved');
    };
  }
  async function save(fn, apply, msg) {
    try { const d = await fn(); apply(d); render(); if (msg) U.toast('✓ ' + msg, 'ok'); return d; }
    catch (e) { U.toast(e.message, 'bad'); if (e.signedOut) loginView(e.message); return null; }
  }

  /* ---------- WhatsApp ---------- */
  async function whatsapp(m, kind, extra = {}) {
    if (!G.waPhone(m.phone, S.settings)) return U.toast('This member has no correct phone number. Edit the member first.', 'bad');
    const tpl = S.settings.tpl[kind] || '';
    const win = window.open('', '_blank'); // open now, or the phone blocks the pop-up after waiting
    try {
      let token = extra.token;
      if (!token && tpl.includes('{link}')) token = (await G.api.admin('card', { id: m.id })).token;
      const text = G.fill(tpl, { name: m.name, gym: S.settings.name, due: G.fmtDate(m.dueDate), amount: money(extra.amount ?? m.fee), days: G.awayDays(m, S.settings, S.today) ?? S.settings.gayabDays, link: token ? G.cardLink(BASE, token) : '', method: extra.method || '' });
      const url = G.waLink(m.phone, S.settings, text);
      if (win) win.location.href = url; else location.href = url;
      if (kind !== 'receipt') {
        const d = await G.api.admin('reminded', { id: m.id, kind });
        replaceMember(d.member);
        if (S.tab !== 'members') renderTab();
      }
    } catch (e) { if (win) win.close(); U.toast(e.message, 'bad'); }
  }
  const replaceMember = m => { const i = S.members.findIndex(x => x.id === m.id); if (i >= 0) S.members[i] = m; else S.members.push(m); };

  /* ---------- Fee ---------- */
  function feeModal(m) {
    const start = G.renewStart(m, S.today);
    const box = U.modal(`<h3>💸 Fees — ${esc(m.name)}</h3><p class="muted">${esc(sText(m))}</p>
      <form id="feeForm" class="form">
        <label>Plan<select id="fPlan">${S.plans.map(p => `<option value="${esc(p.id)}" ${p.id === m.planId ? 'selected' : ''}>${esc(p.name)} — ${money(p.price)}</option>`).join('')}</select></label>
        <label>Amount received<input id="fAmt" type="number" inputmode="numeric" min="0" required></label>
        <fieldset><legend>Paid with</legend><div class="chips" id="fMeth">${methods().map((x, i) => `<button type="button" data-m="${esc(x)}" aria-pressed="${i === 0}">${esc(x)}</button>`).join('')}</div></fieldset>
        ${start !== S.today ? `<fieldset><legend>New month starts from</legend>
          <label class="radio"><input type="radio" name="from" value="due" checked> Fee date (${esc(G.fmtDate(start))}) <small>keeps the same date every month</small></label>
          <label class="radio"><input type="radio" name="from" value="today"> Today (${esc(G.fmtDate(S.today))})</label></fieldset>` : ''}
        <div class="preview">New fee date: <b id="fNew"></b></div>
        <div class="mfoot"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">Save fees</button></div></form>`);
    const plan = () => S.plans.find(p => p.id === $('fPlan').value) || S.plans[0];
    const from = () => (box.querySelector('input[name=from]:checked') || {}).value || 'due';
    const upd = (amt) => {
      const p = plan(); if (amt) $('fAmt').value = p.id === m.planId && m.fee ? m.fee * p.months / (planOf(m.planId).months || 1) : p.price;
      $('fNew').textContent = G.fmtDate(G.newDue(from() === 'today' ? S.today : start, p.months));
    };
    upd(true);
    $('fPlan').onchange = () => upd(true);
    box.querySelectorAll('input[name=from]').forEach(r => (r.onchange = () => upd(false)));
    $('fMeth').onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; $('fMeth').querySelectorAll('[data-m]').forEach(x => x.setAttribute('aria-pressed', x === b)); };
    $('feeForm').onsubmit = async e => {
      e.preventDefault();
      const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
      const method = $('fMeth').querySelector('[aria-pressed=true]').dataset.m;
      try {
        const d = await G.api.admin('pay', { id: m.id, planId: plan().id, amount: Number($('fAmt').value), method, from: from() });
        replaceMember(d.member); S.payments.unshift(d.payment);
        (d.alertsClosed || []).forEach(id => { const x = (S.alerts || []).find(y => y.id === id); if (x) Object.assign(x, { paid: true, seen: true }); });
        render();
        paidModal(d.member, d.payment, d.token);
      } catch (er) { U.toast(er.message, 'bad'); btn.disabled = false; }
    };
  }
  function paidModal(m, p, token) {
    const box = U.modal(`<div class="done"><div class="tick" aria-hidden="true">✓</div><h3>${money(p.amount)} received</h3>
      <p>${esc(m.name)} · ${esc(p.method)}<br>Paid till <b>${esc(G.fmtDate(m.dueDate))}</b></p></div>
      <div class="mfoot"><button class="btn ghost" data-close>Done</button><button class="btn wa" data-sendreceipt>💬 Send receipt on WhatsApp</button></div>`);
    box.querySelector('[data-sendreceipt]').onclick = () => { whatsapp(m, 'receipt', { amount: p.amount, method: p.method, token }); U.closeModal(); };
  }

  /* ---------- Add / edit member ---------- */
  function memberModal(m) {
    const isNew = !m;
    m = m || { name: '', phone: '', planId: S.plans[0].id, fee: S.plans[0].price, joined: S.today, dueDate: S.today, note: '' };
    const away = !isNew && G.awayDays(m, S.settings, S.today);
    const box = U.modal(`<h3>${isNew ? '＋ New member' : esc(m.name)}</h3>
      ${isNew ? '' : `<p class="muted small">${U.pill(st(m).key, sText(m))} · ${m.visits || 0} visits · last came ${away == null ? 'never' : away === 0 ? 'today' : away + ' days ago'} · joined ${esc(G.fmtDate(m.joined))}</p>`}
      <form id="memForm" class="form">
        <label>Name<input name="name" maxlength="60" value="${esc(m.name)}" required autofocus></label>
        <label>Phone (WhatsApp)<input name="phone" maxlength="20" inputmode="tel" value="${esc(m.phone)}" placeholder="${S.settings.country === 'in' ? '98765 43210' : '0300 1234567'}"></label>
        <label>Plan<select name="planId" id="mPlan">${S.plans.map(p => `<option value="${esc(p.id)}" ${p.id === m.planId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
        <label>Fee for this plan<input name="fee" id="mFee" type="number" min="0" inputmode="numeric" value="${m.fee}"></label>
        <label>Joined<input name="joined" type="date" value="${esc(m.joined)}"></label>
        ${isNew ? `<label class="check"><input type="checkbox" id="mPaid" checked> Fees received now</label>
          <div id="mPaidBox"><div class="chips" id="mMeth">${methods().map((x, i) => `<button type="button" data-m="${esc(x)}" aria-pressed="${i === 0}">${esc(x)}</button>`).join('')}</div></div>
          <label id="mDueBox" hidden>Next fee date<input name="dueDate" type="date" value="${esc(S.today)}"></label>`
        : `<label>Next fee date<input name="dueDate" type="date" value="${esc(m.dueDate)}"></label>
          <label>Note<input name="note" maxlength="200" value="${esc(m.note || '')}"></label>
          <label class="check"><input type="checkbox" name="left" ${m.left ? 'checked' : ''}> Left the gym (no reminders, red at the gate)</label>`}
        <div class="mfoot">${isNew ? '' : '<button type="button" class="btn ghost danger" data-delmember>Delete</button>'}<button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">${isNew ? 'Add member' : 'Save'}</button></div>
      </form>`);
    $('mPlan').onchange = () => { const p = planOf($('mPlan').value); $('mFee').value = p.price; };
    if (isNew) {
      $('mPaid').onchange = () => { $('mPaidBox').hidden = !$('mPaid').checked; $('mDueBox').hidden = $('mPaid').checked; };
      $('mMeth').onclick = e => { const b = e.target.closest('[data-m]'); if (b) $('mMeth').querySelectorAll('[data-m]').forEach(x => x.setAttribute('aria-pressed', x === b)); };
    } else {
      box.querySelector('[data-delmember]').onclick = async () => {
        if (!(await U.confirm(`Delete ${m.name}?`, 'The member and their card are removed. Their old payments stay in the reports.', 'Delete', true))) return;
        await save(() => G.api.admin('deleteMember', { id: m.id }), () => { S.members = S.members.filter(x => x.id !== m.id); }, 'Member deleted');
      };
    }
    $('memForm').onsubmit = async e => {
      e.preventDefault();
      const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
      const f = Object.fromEntries(new FormData(e.target)); f.left = !!f.left;
      try {
        if (isNew) {
          const paidNow = $('mPaid').checked;
          const d = await G.api.admin('saveMember', { member: f, paidNow, method: paidNow ? $('mMeth').querySelector('[aria-pressed=true]').dataset.m : '', amount: Number(f.fee) });
          replaceMember(d.member); if (d.payment) S.payments.unshift(d.payment);
          render(); addedModal(d.member, d.payment, d.token);
        } else {
          const d = await G.api.admin('saveMember', { id: m.id, member: f });
          replaceMember(d.member); U.closeModal(); render(); U.toast('✓ Saved', 'ok');
        }
      } catch (er) { U.toast(er.message, 'bad'); btn.disabled = false; }
    };
  }
  function addedModal(m, p, token) {
    const box = U.modal(`<div class="done"><div class="tick" aria-hidden="true">✓</div><h3>${esc(m.name)} added</h3>
      <p>${p ? `${money(p.amount)} received · paid till <b>${esc(G.fmtDate(m.dueDate))}</b>` : `Fee date: <b>${esc(G.fmtDate(m.dueDate))}</b>`}</p></div>
      <p class="muted small center-t">Send the member their gym card. They show its QR at the gate.</p>
      <div class="mfoot"><button class="btn ghost" data-close>Later</button><button class="btn ghost" data-showcard>🪪 Show card</button><button class="btn wa" data-sendcard>💬 Send card on WhatsApp</button></div>`);
    box.querySelector('[data-sendcard]').onclick = () => { whatsapp(m, 'welcome', { token }); U.closeModal(); };
    box.querySelector('[data-showcard]').onclick = () => cardModal(m, token);
  }

  /* ---------- Member card ---------- */
  async function cardModal(m, token) {
    try { token = token || (await G.api.admin('card', { id: m.id })).token; } catch (e) { return U.toast(e.message, 'bad'); }
    const link = G.cardLink(BASE, token);
    const box = U.modal(`<div class="printcard"><small>${esc(S.settings.name)}</small><h3>${esc(m.name)}</h3>${U.qrSvg(link, 'Member card QR for ' + m.name)}<p>Show this QR at the gate</p></div>
      <div class="mfoot wrap"><button class="btn ghost" data-newcard>New QR</button><a class="btn ghost" href="${esc(link)}" target="_blank" rel="noopener">Open card</a><button class="btn ghost" data-print>🖨️ Print</button><button class="btn wa" data-sendcard>💬 Send on WhatsApp</button></div>
      <p class="muted small">Lost phone or someone else uses the card? “New QR” makes a new card — the old one stops working.</p>`);
    box.querySelector('[data-print]').onclick = () => window.print();
    box.querySelector('[data-sendcard]').onclick = () => whatsapp(m, 'welcome', { token });
    box.querySelector('[data-newcard]').onclick = async () => {
      if (!(await U.confirm('Make a new QR?', 'The old card stops working at once. Send the new card to the member.', 'New QR'))) return cardModal(m, token);
      try { const d = await G.api.admin('newCard', { id: m.id }); cardModal(m, d.token); U.toast('✓ New card made', 'ok'); } catch (e) { U.toast(e.message, 'bad'); }
    };
  }

  /* ---------- Import old register ---------- */
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  /** "5/2/2026", "05-02-2026", "2026-02-05", "5 Feb 2026" → '2026-02-05' (day first, as in Pakistan and India) */
  function parseDay(t) {
    t = String(t || '').trim().toLowerCase(); let y, m, d, x;
    if ((x = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [, y, m, d] = x;
    else if ((x = t.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/))) [, d, m, y] = x;
    else if ((x = t.match(/^(\d{1,2})\s*([a-z]{3})[a-z]*\.?,?\s*(\d{2,4})$/)) && MON[x[2]]) { d = x[1]; m = MON[x[2]]; y = x[3]; }
    else return '';
    y = Number(y); if (y < 100) y += 2000;
    const out = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return G.isDate(out) && Number(m) <= 12 && Number(d) <= 31 && new Date(out + 'T00:00:00Z').getUTCDate() === Number(d) ? out : '';
  }
  function parseRows(text) {
    return String(text).split(/\n/).map(l => l.trim()).filter(Boolean).map(l => {
      const parts = l.split(/\s*[,;\t|]\s*/);
      const name = parts[0] || '', phone = (parts.find((p, i) => i > 0 && /\d{7,}/.test(p.replace(/\D/g, ''))) || '');
      const dateTxt = parts.slice(1).find(p => p !== phone && parseDay(p)) || '';
      return { name, phone, dueDate: parseDay(dateTxt), bad: !name || /^\d+$/.test(name) };
    });
  }
  function importModal() {
    const box = U.modal(`<h3>⬆ Import your old register</h3>
      <p class="muted small">One member per line: <b>Name, Phone, Next fee date</b>. Copy from Excel or type. No date = fee due today.</p>
      <textarea id="impText" rows="8" placeholder="Ali Raza, 0300 1234567, 5/1/2027&#10;Usman Khan, 0321 7654321, 12 Jan 2027&#10;Hamza Ahmed, 0333 1112223"></textarea>
      <label>Plan for all<select id="impPlan">${S.plans.map(p => `<option value="${esc(p.id)}">${esc(p.name)} — ${money(p.price)}</option>`).join('')}</select></label>
      <p id="impPrev" class="small"></p>
      <div class="mfoot"><button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="impGo" disabled>Import</button></div>`, { wide: true });
    const prev = () => {
      const rows = parseRows($('impText').value), ok = rows.filter(r => !r.bad);
      $('impPrev').innerHTML = rows.length ? `<b>${ok.length}</b> member${ok.length === 1 ? '' : 's'} ready · ${ok.filter(r => r.dueDate).length} with a fee date${rows.length > ok.length ? ` · <span class="err">${rows.length - ok.length} line(s) without a name skipped</span>` : ''}` : '';
      $('impGo').disabled = !ok.length || ok.length > 300;
      if (ok.length > 300) $('impPrev').innerHTML += ' · <span class="err">at most 300 at a time</span>';
    };
    $('impText').oninput = prev;
    $('impGo').onclick = async () => {
      const planId = $('impPlan').value, rows = parseRows($('impText').value).filter(r => !r.bad).map(r => ({ name: r.name, phone: r.phone, dueDate: r.dueDate, planId }));
      $('impGo').disabled = true;
      await save(() => G.api.admin('importMembers', { rows }), d => { d.members.forEach(replaceMember); U.closeModal(); S.tab = 'members'; }, `${rows.length} members imported`);
      $('impGo') && ($('impGo').disabled = false);
    };
  }

  /* ---------- Month report ---------- */
  async function report() {
    const month = $('repMonth').value; if (!month) return;
    $('report').innerHTML = '<p class="empty">Loading…</p>';
    try {
      const { payments } = await G.api.admin('month', { month });
      const total = payments.reduce((a, p) => a + p.amount, 0);
      const by = {}; payments.forEach(p => (by[p.method] = (by[p.method] || 0) + p.amount));
      $('report').innerHTML = `<div class="sumbar"><span>${payments.length} payments</span><b>${money(total)}</b></div>
        <p class="small">${Object.entries(by).map(([k, v]) => `${esc(k)}: <b>${money(v)}</b>`).join(' · ') || 'No payments this month.'}</p>
        ${payments.length ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Member</th><th>Plan</th><th>Paid with</th><th class="r">Amount</th></tr></thead><tbody>
        ${payments.map(p => `<tr><td>${esc(G.fmtShort(p.day))}</td><td>${esc(p.name)}</td><td>${esc(p.plan)}</td><td>${esc(p.method)}</td><td class="r">${money(p.amount)}</td></tr>`).join('')}</tbody></table></div>
        <button class="btn ghost" data-csv="${esc(month)}">⬇ Download for Excel</button>` : ''}`;
      S.report = payments;
    } catch (e) { $('report').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }
  function csv(month) {
    const q = v => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [['Date', 'Member', 'Plan', 'Months', 'Paid with', 'Amount', 'From', 'Paid till'].map(q).join(',')]
      .concat((S.report || []).map(p => [p.day, p.name, p.plan, p.months, p.method, p.amount, p.from, p.to].map(q).join(',')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `${S.settings.name.replace(/[^\w]+/g, '-')}-fees-${month}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------- clicks ---------- */
  document.addEventListener('click', async e => {
    const t = e.target.closest('button, a'); if (!t || !$('app').contains(t) && !t.closest('#modal')) return;
    const d = t.dataset, id = v => byId(v);
    if (d.tab) return go(d.tab);
    if ('menu' in d) return document.body.classList.toggle('menu-open');
    if (d.alerttab) { S.alertTab = d.alerttab; return renderTab(); }
    if (d.seen) return seeAlerts({ ids: [d.seen] });
    if ('seeall' in d) return seeAlerts({ all: true });
    if (d.fee) return feeModal(id(d.fee));
    if (d.wa) { const [mid, kind] = d.wa.split('|'); return whatsapp(id(mid), kind); }
    if (d.card) return cardModal(id(d.card));
    if (d.edit) return memberModal(id(d.edit));
    if ('add' in d) return memberModal(null);
    if ('import' in d) return importModal();
    if (d.filter) { S.filter = d.filter; S.shown = 150; return renderTab(); }
    if (d.feetab) { S.feeTab = d.feetab; return renderTab(); }
    if ('more' in d) { S.shown += 300; return renderTab(); }
    if ('refresh' in d) { t.disabled = true; try { await load(); render(); U.toast('✓ Up to date', 'ok'); } catch (er) { U.toast(er.message, 'bad'); t.disabled = false; } return; }
    if ('dayload' in d) return loadDay();
    if ('addplan' in d) { $('plans').insertAdjacentHTML('beforeend', planRow({ id: 'p' + G.uid(5), name: '', months: 1, price: 0 })); return; }
    if ('delplan' in d) { if ($('plans').children.length > 1) t.closest('.planrow').remove(); else U.toast('Keep at least one plan.', 'bad'); return; }
    if ('saveplans' in d) {
      const plans = [...$('plans').querySelectorAll('.planrow')].map(r => ({ id: r.dataset.plan, ...Object.fromEntries([...r.querySelectorAll('[data-k]')].map(i => [i.dataset.k, i.value])) }));
      return save(() => G.api.admin('savePlans', { plans }), x => { S.plans = x.plans; }, 'Plans saved');
    }
    if ('gatepin' in d) {
      if (S.gate && S.gate.on && !(await U.confirm('Make a new gate PIN?', 'The gate phone is logged out and needs the new PIN.', 'New PIN'))) return;
      return save(() => G.api.admin('gatePin'), x => { S.gate = x.gate; }, 'Gate PIN ready');
    }
    if ('gateoff' in d) { if (!(await U.confirm('Turn off the gate screen?', 'The gate phone is logged out. You can make a new PIN any time.', 'Turn off', true))) return; return save(() => G.api.admin('gateOff'), x => { S.gate = x.gate; }, 'Gate screen off'); }
    if ('tplreset' in d) { $('tplForm').querySelectorAll('textarea').forEach(a => (a.value = G.DEFAULT_TPL[a.name])); return U.toast('Default messages filled in — press Save'); }
    if ('report' in d) return report();
    if (d.csv) return csv(d.csv);
    if ('logout' in d) { G.api.setToken('admin', ''); return loginView(); }
    if ('resetdemo' in d) { if (!(await U.confirm('Reset the demo?', 'All demo members and payments go back to the sample data.', 'Reset', true))) return; G.api.resetDemo(); await load(); render(); return U.toast('Demo reset'); }
  });
  document.addEventListener('change', e => { if (e.target.id === 'dayPick') loadDay(); });
  async function loadDay() {
    const day = $('dayPick').value || S.today; S.day = day; S.dayList = null; renderTab();
    try { S.dayList = (await G.api.admin('day', { day })).checkins; } catch (er) { S.dayList = []; U.toast(er.message, 'bad'); }
    if (S.tab === 'checkins') renderTab();
  }

  /* ---------- live security alerts ----------
     While the admin is open it asks every 20 seconds (60 in a background tab) for alerts nobody has seen.
     A new one plays a sound, shows a message and updates the badges. */
  const known = new Set();
  let polling = 0;
  async function seeAlerts(b) {
    try {
      const { seen } = await G.api.admin('seeAlerts', b);
      seen.forEach(id => { const x = (S.alerts || []).find(y => y.id === id); if (x) x.seen = true; });
      renderTab();
    } catch (e) { U.toast(e.message, 'bad'); }
  }
  let ticks = 0;
  const reloadedFor = new Set(); // reload once per unknown member (a deleted member must not reload every time)
  async function pollAlerts(force) {
    ticks++;
    // visible: every 20 s; in a background tab: every 60 s (the sound still plays there)
    if (!force && document.hidden && ticks % 3) return;
    if (!S.settings || !G.api.token('admin')) return;
    let fresh;
    try { fresh = (await G.api.admin('newAlerts')).alerts; } catch (e) { if (e.signedOut) loginView(e.message); return; }
    const isNew = fresh.filter(a => !known.has(a.id + ':' + a.count));
    fresh.forEach(a => known.add(a.id + ':' + a.count));
    // merge into the 7-day list
    S.alerts = S.alerts || [];
    for (const a of fresh) { const i = S.alerts.findIndex(x => x.id === a.id); if (i >= 0) S.alerts[i] = a; else S.alerts.unshift(a); }
    S.alerts.sort((a, b) => b.at - a.at);
    // a member added on another phone or PC: get the fresh list so the alert can take the fee
    const missing = fresh.filter(a => !byId(a.memberId) && !reloadedFor.has(a.memberId));
    if (missing.length) { missing.forEach(a => reloadedFor.add(a.memberId)); try { await load(); } catch { /* next time */ } }
    if (isNew.length && polling > 0) {
      U.unlockSound(); U.sound('red');
      U.toast(`🚨 ${isNew[0].name} scanned — fees not paid${isNew.length > 1 ? ` (+${isNew.length - 1} more)` : ''}`, 'bad');
      if (S.tab === 'alerts' || S.tab === 'home') renderTab(); else refreshBadges();
    } else refreshBadges();
    polling++;
  }
  // first answer only fills the list (no sound for old alerts); later ones ring
  const startPolling = () => { if (startPolling.on) return; startPolling.on = true; (S.alerts || []).filter(a => !a.seen).forEach(a => known.add(a.id + ':' + a.count)); polling = 1; setInterval(pollAlerts, 20000); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && startPolling.on) pollAlerts(true); });
  // sounds need one tap on the page first (browser rule)
  document.addEventListener('pointerdown', () => U.unlockSound(), { once: true });

  start();
})();
