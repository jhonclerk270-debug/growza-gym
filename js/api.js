/* Growza Gym — talks to the server, or runs the whole gym inside this browser (demo).
 * Live when /api/ping says live:true. Otherwise (no server set up, or opened as a file) it is a demo:
 * the same rules from js/actions.js run on sample data kept in this browser's storage.
 */
(function () {
  const G = window.G;
  const KEY = { admin: 'gym.owner', gate: 'gym.gate' };
  const DEMO_KEY = 'gym.demo.v2';

  /* ---------- demo store ---------- */
  const clone = o => JSON.parse(JSON.stringify(o));
  const NAMES = ['Ali Raza', 'Usman Khan', 'Hamza Ahmed', 'Bilal Hussain', 'Saad Malik', 'Faizan Ali', 'Zain Abbas', 'Ahmed Butt', 'Hassan Javed', 'Umer Farooq',
    'Daniyal Shah', 'Talha Iqbal', 'Ayesha Noor', 'Hira Khan', 'Sana Tariq', 'Fatima Zahra', 'Rohan Mehta', 'Arjun Singh', 'Waqas Ahmed', 'Shoaib Akhtar',
    'Kamran Aslam', 'Junaid Anwar', 'Noman Saeed', 'Areeb Qureshi', 'Moiz Rehman', 'Haris Sohail', 'Asad Mirza', 'Imran Yousaf'];
  function seed() {
    const s = { ...G.DEFAULT_SETTINGS, name: 'Iron Fit Gym', city: 'Lahore', phone: '0300 1234567' };
    const today = G.today(s), now = Date.now();
    // fee date offsets (days from today) and days since last visit — a realistic mix
    const due = [20, 12, 2, 0, -2, -5, 25, 8, 1, -12, -40, 15, 18, 3, -1, 28, 10, 6, -20, 22, 14, -3, 9, 27, 11, 5, -70, 16];
    const away = [0, 0, 1, 0, 3, 0, 14, 0, 2, 0, 30, 0, 12, 0, 1, 0, 18, 0, 25, 0, 4, 0, 0, 11, 0, 2, 80, 0];
    const members = NAMES.map((name, i) => {
      const id = 'demo' + String(i + 1).padStart(3, '0');
      const dueDate = G.addDays(today, due[i]), plan = i % 9 === 4 ? 'm3' : 'm1';
      const recent = []; for (let d = 34; d >= away[i]; d--) if ((d + i) % 3 !== 0 || d === away[i]) recent.push(G.addDays(today, -d));
      const lastIn = now - away[i] * 864e5 - ((i * 37) % 300) * 60000;
      return { id, name, phone: `03${String(10 + (i * 7) % 40).padStart(2, '0')}${String(1000000 + i * 345679 % 9000000).slice(0, 7)}`, planId: plan, fee: plan === 'm3' ? 8000 : 3000,
        joined: G.addDays(today, -60 - i * 9), dueDate, note: '', left: false, visits: recent.length + 20, recent, lastIn, created: now, keyV: 1, keyHash: `demo${id}v1` };
    });
    const payments = [], checkins = [];
    members.forEach((m, i) => {
      if (due[i] > 0 && due[i] < 31) {
        const from = G.addMonths(m.dueDate, -1), at = Date.parse(from + 'T09:00:00Z') + (i % 8) * 3600e3;
        if (from.slice(0, 7) === today.slice(0, 7) && from <= today) payments.push({ id: 'pay' + i, memberId: m.id, name: m.name, amount: m.fee, method: ['Cash', 'JazzCash', 'Cash', 'Easypaisa', 'Bank'][i % 5], plan: 'Monthly', months: 1, from, to: m.dueDate, at, day: from, month: from.slice(0, 7) });
      }
      if (away[i] === 0) { const st = G.status(m, s, today); checkins.push({ id: `${today}_${m.id}`, memberId: m.id, name: m.name, day: today, at: m.lastIn, color: G.gateColor(st.key), key: st.key, how: 'qr' }); }
    });
    // two expired members tried to come in today
    for (const i of [9, 26]) { const m = members[i]; checkins.splice(0, checkins.length, ...checkins.filter(c => c.memberId !== m.id)); checkins.push({ id: `${today}_${m.id}`, memberId: m.id, name: m.name, day: today, at: now - (i + 5) * 60000, color: 'red', key: 'expired', how: 'qr' }); }
    const alerts = checkins.filter(c => c.color !== 'green').map((c, n) => { const m = members.find(x => x.id === c.memberId), st = G.status(m, s, today);
      return { id: c.id, memberId: m.id, name: m.name, phone: m.phone, day: today, at: c.at, firstAt: c.at - (n % 2) * 1200000, count: 1 + (n % 2), color: c.color, key: c.key, text: G.statusText(m, s, today), fee: m.fee, how: 'qr', seen: n > 1, paid: false }; });
    return { settings: s, plans: G.DEFAULT_PLANS, members, payments, checkins, alerts, gate: { pin: '', v: 0 } };
  }
  let db = null;
  const load = () => { if (!db) { try { db = JSON.parse(localStorage.getItem(DEMO_KEY)); } catch { db = null; } if (!db || !db.members) { db = seed(); save(); } } return db; };
  const save = () => { try { localStorage.setItem(DEMO_KEY, JSON.stringify(db)); } catch { /* full: keep in memory */ } };
  const demoStore = {
    settings: async () => clone(load().settings),
    setSettings: async s => { load().settings = clone(s); save(); },
    plans: async () => clone(load().plans),
    setPlans: async p => { load().plans = clone(p); save(); },
    members: async () => clone(load().members),
    member: async id => clone(load().members.find(m => m.id === id) || null),
    findByKey: async h => clone(load().members.find(m => m.keyHash === h) || null),
    createMembers: async list => { load().members.push(...clone(list)); save(); },
    async updateMember(id, fn) {
      const d = load(), i = d.members.findIndex(m => m.id === id);
      const out = await fn(i < 0 ? null : clone(d.members[i]));
      if (out && out.data) { d.members[i] = clone(out.data); save(); }
      return out && out.result;
    },
    deleteMember: async id => { const d = load(); d.members = d.members.filter(m => m.id !== id); save(); },
    addPayment: async p => { load().payments.push(clone(p)); save(); },
    payments: async month => clone(load().payments.filter(p => p.month === month).sort((a, b) => b.at - a.at)),
    checkin: async c => { const d = load(); d.checkins = d.checkins.filter(x => x.id !== c.id); d.checkins.push(clone(c)); if (d.checkins.length > 3000) d.checkins = d.checkins.slice(-3000); save(); },
    checkins: async day => clone(load().checkins.filter(c => c.day === day).sort((a, b) => b.at - a.at)),
    async alert(x) {
      const d = load(); d.alerts = d.alerts || [];
      const i = d.alerts.findIndex(y => y.id === x.id), cur = d.alerts[i];
      const next = cur ? { ...cur, at: x.at, color: x.color, key: x.key, text: x.text, fee: x.fee, how: x.how, count: (cur.count || 1) + 1, seen: false, paid: false } : { ...clone(x), firstAt: x.at, count: 1, seen: false, paid: false };
      if (cur) d.alerts[i] = next; else d.alerts.push(next);
      save();
    },
    alerts: async since => clone((load().alerts || []).filter(x => x.day >= since)),
    unseenAlerts: async () => clone((load().alerts || []).filter(x => !x.seen)),
    memberAlerts: async id => clone((load().alerts || []).filter(x => x.memberId === id)),
    putAlerts: async list => { const d = load(); d.alerts = d.alerts || []; list.forEach(x => { const i = d.alerts.findIndex(y => y.id === x.id); if (i >= 0) d.alerts[i] = clone(x); else d.alerts.push(clone(x)); }); save(); },
    gate: async () => clone(load().gate),
    setGate: async g => { load().gate = clone(g); save(); },
    tokenOf: (id, v) => `demo${id}v${v}`,
    hashOf: t => t
  };
  const DEMO_OWNER_PIN = '1234';
  async function demoCall(ep, b, token) {
    await new Promise(r => setTimeout(r, 120)); // feel like a network
    const A = G.actions, err = (status, error, extra) => Object.assign(new Error(error), { status, ...extra });
    b = clone(b || {});
    if (ep === 'member') return A.memberCard(demoStore, b.text);
    if (b.action === 'login') {
      if (ep === 'admin') { if (b.pin !== DEMO_OWNER_PIN) throw err(401, `Wrong PIN. (Demo PIN: ${DEMO_OWNER_PIN})`); return { token: 'demo-owner', role: 'owner' }; }
      const g = load().gate;
      if (!g.pin) throw err(409, 'The gate screen has no PIN yet. The owner makes one in Admin → Settings → Gate screen.');
      if (b.pin !== g.pin) throw err(401, 'Wrong PIN. Try again.');
      return { token: `demo-gate-${g.v}`, role: 'gate' };
    }
    const okOwner = token === 'demo-owner', okGate = token === `demo-gate-${load().gate.v}` && load().gate.pin;
    if (ep === 'admin' ? !okOwner : !(okOwner || okGate)) throw err(401, 'Please sign in again.', { signedOut: true });
    const fn = (ep === 'admin' ? A.owner : A.gate)[b.action];
    if (!fn) throw err(400, 'Unknown action.');
    try { return clone(await fn(demoStore, b)); } catch (e) { throw err(e.status || 400, e.message); }
  }

  /* ---------- live ---------- */
  async function liveCall(ep, b, token) {
    let r;
    try {
      r = await fetch(`/api/${ep}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(b || {}) });
    } catch { throw Object.assign(new Error('No internet. Check the connection and try again.'), { status: 0 }); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || `Error ${r.status}`), { status: r.status, signedOut: !!d.signedOut });
    return d;
  }

  G.api = {
    live: null,
    async init() {
      if (this.live !== null) return this.live;
      if (location.protocol === 'file:' || /[?&]demo\b/.test(location.search)) return (this.live = false);
      try { const r = await fetch('/api/ping', { cache: 'no-store' }); this.live = r.ok && !!(await r.json()).live; } catch { this.live = false; }
      return this.live;
    },
    token: ep => localStorage.getItem(KEY[ep]) || (ep === 'gate' ? localStorage.getItem(KEY.admin) : '') || '',
    setToken: (ep, t) => (t ? localStorage.setItem(KEY[ep], t) : localStorage.removeItem(KEY[ep])),
    /** ep: 'admin' | 'gate' | 'member' */
    async call(ep, body) {
      const live = await this.init();
      try { return await (live ? liveCall : demoCall)(ep, body, ep === 'member' ? '' : this.token(ep)); }
      catch (e) { if (e.signedOut) this.setToken(ep, ''); throw e; }
    },
    admin(action, b) { return this.call('admin', { ...b, action }); },
    gate(action, b) { return this.call('gate', { ...b, action }); },
    member(text) { return this.call('member', { text }); },
    resetDemo() { localStorage.removeItem(DEMO_KEY); db = null; },
    DEMO_OWNER_PIN
  };
})();
