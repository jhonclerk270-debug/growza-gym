/* Growza Gym — the member's own card: their QR (to show at the gate), fee date and visits.
 * The link itself is the card: m.html#k=TOKEN. The QR shows straight away, even without internet. */
(function () {
  const G = window.G, U = G.ui, { $, esc } = U;
  const CACHE = 'gym.card';

  async function start() {
    const token = G.tokenFromText(location.hash);
    if (!token) { $('app').innerHTML = `<div class="center"><div class="card"><h2>Gym card</h2><p class="muted">Open the card link your gym sent you on WhatsApp.</p></div></div>`; return; }
    const link = location.href.split('#')[0] + '#k=' + token;
    let cached = null; try { cached = JSON.parse(localStorage.getItem(CACHE)); } catch { /* none */ }
    render(link, cached && cached.token === token ? cached : null, '');
    try {
      const d = await G.api.member(link);
      localStorage.setItem(CACHE, JSON.stringify(d));
      render(link, d, '');
    } catch (e) { render(link, cached && cached.token === token ? cached : null, e.status === 404 ? e.message : 'No internet — showing your saved card.'); }
  }

  function render(link, d, msg) {
    const m = d && d.member, gym = d && d.gym;
    const color = m ? m.color : '';
    $('app').innerHTML = `<main class="mcard">
      <header><small>${esc(gym ? gym.name : 'Gym card')}</small><h1>${esc(m ? m.name : '')}</h1></header>
      <div class="qrbox ${color}">${U.qrSvg(link, 'Your gym card QR')}<p>Show this at the gate</p></div>
      ${msg ? `<p class="${m ? 'muted' : 'err'} small center-t">${esc(msg)}</p>` : ''}
      ${m ? `<section class="mstat ${color}"><b>${color === 'green' ? '✓' : color === 'yellow' ? '!' : '✕'} ${esc(m.text)}</b>
          <span>Fee date: ${esc(G.fmtDate(m.dueDate))}${m.fee ? ` · ${esc(G.money(m.fee, gym))}` : ''}${m.plan ? ` · ${esc(m.plan)}` : ''}</span></section>
        <section class="card"><div class="chead"><h3>This month</h3><b class="big">${m.visitsMonth} visit${m.visitsMonth === 1 ? '' : 's'}</b></div>${days(m.recent, d.today)}</section>
        ${gym.phone ? `<div class="row center-t"><a class="btn wa" href="${esc(G.waLink(gym.phone, gym, `Hi, this is ${m.name} (member).`) || '#')}" target="_blank" rel="noopener">💬 WhatsApp the gym</a><a class="btn ghost" href="tel:${esc(gym.phone.replace(/[^\d+]/g, ''))}">📞 Call</a></div>` : ''}
        <p class="muted small center-t">Tip: add this page to your home screen to open your card in one tap.</p>` : ''}
    </main>`;
  }

  /* Last 5 weeks as dots: filled = came */
  function days(recent, today) {
    const set = new Set(recent || []), cells = [];
    for (let i = 34; i >= 0; i--) { const day = G.addDays(today, -i); cells.push(`<i class="${set.has(day) ? 'on' : ''}${i === 0 ? ' today' : ''}" title="${esc(G.fmtShort(day))}"></i>`); }
    return `<div class="dots" role="img" aria-label="${set.size} visits in the last 5 weeks">${cells.join('')}</div><p class="muted small">Last 5 weeks · each dot is a day</p>`;
  }

  window.addEventListener('hashchange', start);
  start();
})();
