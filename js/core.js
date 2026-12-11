/* Growza Gym — shared rules. Runs in the browser (classic script) and on the server (imported once).
 * Everything that decides money or entry lives here, so the gate, the admin and the demo all agree.
 *
 * Dates are plain 'YYYY-MM-DD' strings in the gym's own time zone (settings.tz = minutes from UTC).
 * member.dueDate = the next fee date. Status around it:
 *   ok      more than soonDays left
 *   soon    0..soonDays days left (fee date today counts as soon)
 *   grace   fee date passed, still inside graceDays → may enter, pay at the desk
 *   expired after the grace days → red screen at the gate
 *   left    the owner marked the member as left (no reminders, red at the gate)
 */
(function (root) {
  const G = (root.G = root.G || {});

  /* ---------- settings ---------- */
  G.COUNTRIES = {
    pk: { label: 'Pakistan', currency: 'Rs', code: '92', tz: 300, methods: ['Cash', 'JazzCash', 'Easypaisa', 'Bank', 'Card'] },
    in: { label: 'India', currency: '₹', code: '91', tz: 330, methods: ['Cash', 'UPI', 'Bank', 'Card'] }
  };
  G.TPL_KEYS = ['remind', 'receipt', 'gayab', 'welcome'];
  G.DEFAULT_TPL = {
    remind: 'Hi {name}! 👋 {gym} se reminder: aapki gym fees {due} ko due hai ({amount}). Time pe fees de kar training jaari rakhein 💪',
    receipt: '✅ Fees received — {gym}\nName: {name}\nAmount: {amount} ({method})\nValid till: {due}\nYour gym card: {link}\nShukriya! 💪',
    gayab: 'Hi {name}! {gym} mein aapki kami mehsoos ho rahi hai 🙂 {days} din se aap nahi aaye. Sab theek hai? Aaj aa jaiye, aapka intezaar hai 💪',
    welcome: 'Welcome to {gym}, {name}! 💪 Ye aapka gym card hai — gate par ye QR dikhayein: {link}'
  };
  G.DEFAULT_SETTINGS = {
    name: 'My Gym', city: '', phone: '', country: 'pk', tz: 300,
    soonDays: 3, graceDays: 3, gayabDays: 10,
    tpl: { ...G.DEFAULT_TPL }
  };
  G.DEFAULT_PLANS = [
    { id: 'm1', name: 'Monthly', months: 1, price: 3000 },
    { id: 'm3', name: '3 months', months: 3, price: 8000 },
    { id: 'm12', name: '1 year', months: 12, price: 30000 }
  ];
  G.country = s => G.COUNTRIES[(s && s.country) || 'pk'] || G.COUNTRIES.pk;

  const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
  const int = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  G.str = str; G.int = int;

  /** Cleans settings coming from the admin form (server + demo use the same rules). */
  G.cleanSettings = (b = {}, cur = G.DEFAULT_SETTINGS) => {
    const country = G.COUNTRIES[b.country] ? b.country : cur.country || 'pk';
    const tpl = {};
    for (const k of G.TPL_KEYS) {
      const v = b.tpl && typeof b.tpl[k] === 'string' ? b.tpl[k].replace(/\r/g, '').slice(0, 600).trim() : '';
      tpl[k] = v || (cur.tpl && cur.tpl[k]) || G.DEFAULT_TPL[k];
    }
    return {
      name: str(b.name, 60) || cur.name || 'My Gym',
      city: str(b.city, 60),
      phone: str(b.phone, 20).replace(/[^\d+\-\s]/g, ''),
      country,
      tz: G.COUNTRIES[country].tz,
      soonDays: int(b.soonDays, 0, 15, cur.soonDays ?? 3),
      graceDays: int(b.graceDays, 0, 30, cur.graceDays ?? 3),
      gayabDays: int(b.gayabDays, 3, 60, cur.gayabDays ?? 10),
      tpl
    };
  };
  G.cleanPlans = list => {
    const out = [], seen = new Set();
    for (const p of (Array.isArray(list) ? list : []).slice(0, 20)) {
      const name = str(p && p.name, 40); if (!name) continue;
      let id = str(p.id, 20).replace(/[^a-z0-9_-]/gi, '') || 'p' + Math.random().toString(36).slice(2, 8);
      while (seen.has(id)) id += 'x';
      seen.add(id);
      out.push({ id, name, months: int(p.months, 1, 24, 1), price: int(p.price, 0, 10000000, 0) });
    }
    return out.length ? out : G.DEFAULT_PLANS.map(p => ({ ...p }));
  };

  /* ---------- dates ---------- */
  const pad = n => String(n).padStart(2, '0');
  const parse = d => { const [y, m, dd] = String(d).split('-').map(Number); return { y, m, d: dd }; };
  G.isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d)) && !isNaN(Date.parse(d + 'T00:00:00Z'));
  /** Today in the gym's time zone (default Pakistan, UTC+5). */
  G.today = (s, now = Date.now()) => new Date(now + ((s && s.tz) ?? 300) * 60000).toISOString().slice(0, 10);
  G.month = (s, now) => G.today(s, now).slice(0, 7);
  G.addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  /** Same day next month(s); 31 Jan + 1 month = 28/29 Feb. */
  G.addMonths = (d, n) => {
    const { y, m, d: dd } = parse(d);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(Math.min(dd, last))}`;
  };
  /** b − a in whole days */
  G.daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  G.fmtDate = d => { if (!G.isDate(d)) return '—'; const { y, m, d: dd } = parse(d); return `${dd} ${MON[m - 1]} ${y}`; };
  G.fmtShort = d => { if (!G.isDate(d)) return '—'; const { m, d: dd } = parse(d); return `${dd} ${MON[m - 1]}`; };
  G.fmtTime = (ms, s) => { const t = new Date(ms + ((s && s.tz) ?? 300) * 60000); let h = t.getUTCHours(); const ap = h < 12 ? 'AM' : 'PM'; h = h % 12 || 12; return `${h}:${pad(t.getUTCMinutes())} ${ap}`; };
  /** Day (gym time) of a timestamp */
  G.dayOf = (ms, s) => G.today(s, ms);

  /* ---------- money & phones ---------- */
  G.money = (n, s) => { const c = G.country(s); return `${c.currency}${c.currency === '₹' ? '' : ' '}${Math.round(Number(n) || 0).toLocaleString(s && s.country === 'in' ? 'en-IN' : 'en-US')}`; };
  /** International digits for wa.me: 0300 1234567 → 923001234567, 98765 43210 → 919876543210 */
  G.waPhone = (phone, s) => {
    let p = String(phone || '').replace(/\D/g, '');
    if (p.startsWith('00')) p = p.slice(2);
    const c = G.country(s).code;
    if (c === '92') { if (/^03\d{9}$/.test(p)) return '92' + p.slice(1); if (/^3\d{9}$/.test(p)) return '92' + p; }
    if (c === '91') { if (/^[6-9]\d{9}$/.test(p)) return '91' + p; if (/^0[6-9]\d{9}$/.test(p)) return '91' + p.slice(1); }
    return p.length >= 10 ? p : '';
  };
  G.waLink = (phone, s, text) => { const p = G.waPhone(phone, s); return p ? `https://wa.me/${p}?text=${encodeURIComponent(text)}` : ''; };
  G.fill = (tpl, v) => String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (v[k] == null ? m : String(v[k])));

  /* ---------- members ---------- */
  G.STATUS = {
    ok: { label: 'Active', color: 'green' },
    soon: { label: 'Fee due soon', color: 'yellow' },
    grace: { label: 'Fees due', color: 'yellow' },
    expired: { label: 'Expired', color: 'red' },
    left: { label: 'Left', color: 'grey' }
  };
  /** { key, days } — days = days left (≥ 0) or days late (< 0) */
  G.status = (m, s, today = G.today(s)) => {
    if (!m || m.left) return { key: 'left', days: 0 };
    if (!G.isDate(m.dueDate)) return { key: 'expired', days: -999 };
    const d = G.daysBetween(today, m.dueDate);
    if (d > (s.soonDays ?? 3)) return { key: 'ok', days: d };
    if (d >= 0) return { key: 'soon', days: d };
    return { key: -d <= (s.graceDays ?? 3) ? 'grace' : 'expired', days: d };
  };
  /** Short human text: "Paid till 5 Feb", "Fee due today", "Due in 2 days", "12 days late" */
  G.statusText = (m, s, today = G.today(s)) => {
    const st = G.status(m, s, today);
    if (st.key === 'left') return 'Left the gym';
    if (st.days === -999) return 'No fee date';
    if (st.key === 'ok') return `Paid till ${G.fmtShort(m.dueDate)}`;
    if (st.days === 0) return 'Fee due today';
    if (st.days > 0) return `Due in ${st.days} day${st.days === 1 ? '' : 's'}`;
    return `${-st.days} day${st.days === -1 ? '' : 's'} late`;
  };
  /** Gate colour: green (enter), yellow (enter, pay at the desk), red (stop). */
  G.gateColor = key => (key === 'ok' || key === 'soon' ? 'green' : key === 'grace' ? 'yellow' : 'red');
  /** Days since the member last came (null = never) */
  G.awayDays = (m, s, today = G.today(s)) => (m.lastIn ? G.daysBetween(G.dayOf(m.lastIn, s), today) : null);
  /** Paid-up members who stopped coming */
  G.isGayab = (m, s, today = G.today(s)) => {
    const st = G.status(m, s, today).key;
    if (st === 'left' || st === 'expired') return false;
    const away = G.awayDays(m, s, today);
    const since = away == null ? (G.isDate(m.joined) ? G.daysBetween(m.joined, today) : 0) : away;
    return since >= (s.gayabDays ?? 10);
  };

  G.cleanMember = (b = {}) => ({
    name: str(b.name, 60),
    phone: str(b.phone, 20).replace(/[^\d+\-\s]/g, ''),
    planId: str(b.planId, 20),
    fee: int(b.fee, 0, 10000000, 0),
    joined: G.isDate(b.joined) ? b.joined : '',
    dueDate: G.isDate(b.dueDate) ? b.dueDate : '',
    note: str(b.note, 200),
    left: !!b.left
  });

  /** Where a renewal starts: the old fee date (keeps the monthly date fixed) unless it is
      more than 31 days in the past (a returning member starts again from today). */
  G.renewStart = (m, today) => (G.isDate(m.dueDate) && G.daysBetween(m.dueDate, today) <= 31 ? m.dueDate : today);
  /** New fee date after paying for `months` months from `start` */
  G.newDue = (start, months) => G.addMonths(start, Math.max(1, months | 0));

  /** Members a gym may keep in one database (keeps every list fast and cheap). */
  G.MAX_MEMBERS = 3000;
  G.uid = (n = 10) => { const a = 'abcdefghijkmnpqrstuvwxyz23456789'; let o = ''; const r = (root.crypto && root.crypto.getRandomValues) ? root.crypto.getRandomValues(new Uint8Array(n)) : Array.from({ length: n }, () => Math.random() * 256 | 0); for (let i = 0; i < n; i++) o += a[r[i] % a.length]; return o; };
})(typeof globalThis !== 'undefined' ? globalThis : window);
