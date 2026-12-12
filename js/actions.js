/* Growza Gym — what each screen may do. Shared by the server (Firestore) and the browser demo (localStorage),
 * so the demo behaves exactly like a real gym. Needs js/core.js first.
 *
 * A "store" gives the data:
 *   settings() / setSettings(s)      plans() / setPlans(list)
 *   members() / member(id) / findByKey(hash)
 *   createMembers([m]) / updateMember(id, fn) / deleteMember(id)
 *        fn(m) → { data: newMember | null, result }   (null data = no write; the store retries on a clash)
 *   addPayment(p) / payments(month)                  checkin(c) / checkins(day)
 *   gate() / setGate(g)                              tokenOf(id, v) / hashOf(token)   (may be async)
 *   alert(a)            add a security alert, or count one more scan on today's alert of that member
 *   alerts(sinceDay) / unseenAlerts() / memberAlerts(memberId) / putAlerts(list)
 */
(function (root) {
  const G = root.G;
  class ActionError extends Error { constructor(status, message) { super(message); this.status = status; } }
  G.ActionError = ActionError;
  const fail = (s, m) => { throw new ActionError(s, m); };
  const isId = v => typeof v === 'string' && /^[a-z0-9]{6,20}$/.test(v);
  const needMember = m => m || fail(404, 'Member not found. Refresh and try again.');

  async function ctx(store) {
    const [s, plans] = await Promise.all([store.settings(), store.plans()]);
    return { s, plans, today: G.today(s), now: Date.now() };
  }
  const planOf = (plans, id) => plans.find(p => p.id === id) || plans[0];
  /** What the owner's screens get for one member (no key hash) */
  const view = m => { const { keyHash, ...rest } = m; return rest; };
  const ALERT_DAYS = 7;
  const sortAlerts = l => l.sort((a, b) => b.at - a.at).slice(0, 300);

  async function withKey(store, m) {
    const v = m.keyV || 1;
    return { ...m, keyV: v, keyHash: await store.hashOf(await store.tokenOf(m.id, v)) };
  }

  /* ---------- check-in (gate) ---------- */
  async function checkin(store, id, how) {
    const { s, today, now } = await ctx(store);
    let out;
    await store.updateMember(id, m => {
      needMember(m);
      const st = G.status(m, s, today), color = G.gateColor(st.key);
      const again = (m.recent || []).includes(today);
      out = { id: m.id, name: m.name, phone: m.phone, key: st.key, color, text: G.statusText(m, s, today), dueDate: m.dueDate, again, fee: m.fee };
      if (color === 'red') return { data: null };
      if (again && m.lastIn && now - m.lastIn < 3 * 3600e3) return { data: null }; // scanned twice: count once
      const recent = [...new Set([...(m.recent || []), today])].sort().slice(-62);
      return { data: { ...m, lastIn: now, recent, visits: (m.visits || 0) + (again ? 0 : 1) } };
    });
    await store.checkin({ id: `${today}_${id}`, memberId: id, name: out.name, day: today, at: now, color: out.color, key: out.key, how });
    // Security alert: the member scanned (or was let in at the desk) while the fees are not paid.
    if (out.color !== 'green') await store.alert({ id: `${today}_${id}`, memberId: id, name: out.name, phone: out.phone, day: today, at: now, color: out.color, key: out.key, text: out.text, fee: out.fee, how });
    delete out.phone;
    return out;
  }

  /* ---------- owner actions ---------- */
  const owner = {
    async load(store, b) {
      const c = await ctx(store);
      const [members, payments, checkins, gate, alerts] = await Promise.all([store.members(), store.payments(G.month(c.s)), store.checkins(c.today), store.gate(), store.alerts(G.addDays(c.today, -(ALERT_DAYS - 1)))]);
      return { settings: c.s, plans: c.plans, members: members.map(view), payments, checkins, alerts: sortAlerts(alerts), gate: { on: !!(gate && gate.pin), pin: gate && gate.pin || '' }, today: c.today };
    },
    async saveSettings(store, b) {
      const s = G.cleanSettings(b.settings || {}, await store.settings());
      await store.setSettings(s); return { settings: s };
    },
    async savePlans(store, b) {
      const plans = G.cleanPlans(b.plans); await store.setPlans(plans); return { plans };
    },
    async saveMember(store, b) {
      const { s, plans, today, now } = await ctx(store);
      const f = G.cleanMember(b.member || {});
      if (!f.name) fail(400, 'Please write the member’s name.');
      const plan = planOf(plans, f.planId);
      if (b.id) {
        if (!isId(b.id)) fail(404, 'Member not found.');
        let saved;
        await store.updateMember(b.id, m => {
          needMember(m);
          saved = { ...m, ...f, planId: plan.id, joined: f.joined || m.joined, dueDate: f.dueDate || m.dueDate };
          return { data: saved };
        });
        return { member: view(saved) };
      }
      if ((await store.members()).length >= G.MAX_MEMBERS) fail(400, `This gym already has ${G.MAX_MEMBERS} members.`);
      const joined = f.joined || today, fee = f.fee || plan.price;
      let m = { id: G.uid(10), ...f, planId: plan.id, fee, joined, dueDate: f.dueDate || joined, visits: 0, recent: [], lastIn: 0, created: now };
      let payment = null;
      if (b.paidNow) {
        const method = G.country(s).methods.includes(b.method) ? b.method : 'Cash';
        m.dueDate = G.newDue(joined, plan.months);
        payment = { id: G.uid(12), memberId: m.id, name: m.name, amount: G.int(b.amount, 0, 10000000, fee), method, plan: plan.name, months: plan.months, from: joined, to: m.dueDate, at: now, day: today, month: today.slice(0, 7), first: true };
      }
      m = await withKey(store, m);
      await store.createMembers([m]);
      if (payment) await store.addPayment(payment);
      return { member: view(m), payment, token: await store.tokenOf(m.id, m.keyV) };
    },
    /** rows: [{name, phone, dueDate, planId}] — the owner's old register, at most 300 at a time */
    async importMembers(store, b) {
      const { plans, today, now } = await ctx(store);
      const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 300);
      const have = await store.members();
      if (have.length + rows.length > G.MAX_MEMBERS) fail(400, `Too many members (most ${G.MAX_MEMBERS}).`);
      const out = [];
      for (const r of rows) {
        const f = G.cleanMember(r); if (!f.name) continue;
        const plan = planOf(plans, f.planId);
        out.push(await withKey(store, { id: G.uid(10), ...f, planId: plan.id, fee: f.fee || plan.price, joined: f.joined || today, dueDate: f.dueDate || today, visits: 0, recent: [], lastIn: 0, created: now }));
      }
      if (!out.length) fail(400, 'No names found. Write one member per line.');
      for (let i = 0; i < out.length; i += 200) await store.createMembers(out.slice(i, i + 200));
      return { members: out.map(view) };
    },
    async deleteMember(store, b) {
      if (!isId(b.id)) fail(404, 'Member not found.');
      await store.deleteMember(b.id); return { ok: true };
    },
    /** Record a fee: moves the fee date forward by the plan's months. */
    async pay(store, b) {
      const { s, plans, today, now } = await ctx(store);
      if (!isId(b.id)) fail(404, 'Member not found.');
      const plan = planOf(plans, b.planId);
      const method = G.country(s).methods.includes(b.method) ? b.method : fail(400, 'Choose how the member paid.');
      const amount = G.int(b.amount, 0, 10000000, -1);
      if (amount < 0) fail(400, 'Write the amount.');
      let payment, member;
      await store.updateMember(b.id, m => {
        needMember(m);
        const from = b.from === 'today' ? today : G.renewStart(m, today);
        const to = G.newDue(from, plan.months);
        payment = { id: G.uid(12), memberId: m.id, name: m.name, amount, method, plan: plan.name, months: plan.months, from, to, at: now, day: today, month: today.slice(0, 7) };
        member = { ...m, dueDate: to, planId: plan.id, left: false, remindedAt: 0 };
        return { data: member };
      });
      await store.addPayment(payment);
      const open = (await store.memberAlerts(member.id)).filter(a => !a.paid);
      if (open.length) await store.putAlerts(open.map(a => ({ ...a, paid: true, paidAt: now, seen: true })));
      return { member: view(member), payment, token: await store.tokenOf(member.id, member.keyV || 1), alertsClosed: open.map(a => a.id) };
    },
    /** The owner sent a WhatsApp reminder (shows "reminded 2 days ago") */
    async reminded(store, b) {
      if (!isId(b.id)) fail(404, 'Member not found.');
      const now = Date.now(), kind = ['remind', 'gayab', 'welcome', 'receipt'].includes(b.kind) ? b.kind : 'remind';
      let member;
      await store.updateMember(b.id, m => { needMember(m); member = { ...m, remindedAt: now, remindKind: kind }; return { data: member }; });
      return { member: view(member) };
    },
    async day(store, b) {
      if (!G.isDate(b.day)) fail(400, 'Pick a day.');
      return { checkins: await store.checkins(b.day) };
    },
    async month(store, b) {
      if (!/^\d{4}-\d{2}$/.test(String(b.month))) fail(400, 'Pick a month.');
      return { payments: await store.payments(b.month) };
    },
    /** Link for the member's own page (their QR card) */
    async card(store, b) {
      const m = needMember(isId(b.id) && await store.member(b.id));
      return { token: await store.tokenOf(m.id, m.keyV || 1) };
    },
    /** New QR card: the old card stops working at once */
    async newCard(store, b) {
      if (!isId(b.id)) fail(404, 'Member not found.');
      let v;
      await store.updateMember(b.id, async m => { needMember(m); v = (m.keyV || 1) + 1; return { data: await withKey(store, { ...m, keyV: v }) }; });
      return { token: await store.tokenOf(b.id, v) };
    },
    async gatePin(store) {
      const g = await store.gate();
      const pin = String(100000 + Math.floor(Math.random() * 900000));
      await store.setGate({ pin, v: ((g && g.v) || 0) + 1, at: Date.now() });
      return { gate: { on: true, pin } };
    },
    async gateOff(store) {
      const g = await store.gate();
      await store.setGate({ pin: '', v: ((g && g.v) || 0) + 1, at: Date.now() });
      return { gate: { on: false, pin: '' } };
    },
    /** Security alerts of the last 7 days */
    async alerts(store) {
      const { today } = await ctx(store);
      return { alerts: sortAlerts(await store.alerts(G.addDays(today, -(ALERT_DAYS - 1)))) };
    },
    /** Cheap check the admin runs every few seconds: only alerts nobody has seen yet */
    async newAlerts(store) { return { alerts: sortAlerts(await store.unseenAlerts()) }; },
    /** ids: [...] or all: true */
    async seeAlerts(store, b) {
      const list = b.all ? await store.unseenAlerts() : (await store.unseenAlerts()).filter(a => (Array.isArray(b.ids) ? b.ids : []).includes(a.id));
      if (list.length) await store.putAlerts(list.map(a => ({ ...a, seen: true, seenAt: Date.now() })));
      return { seen: list.map(a => a.id) };
    },
    /** The owner can also let someone in from the admin */
    enter: (store, b) => isId(b.id) ? checkin(store, b.id, 'owner') : fail(404, 'Member not found.')
  };

  /* ---------- gate screen ---------- */
  const gate = {
    async info(store) { const s = await store.settings(); return { gym: { name: s.name, country: s.country }, today: G.today(s) }; },
    async scan(store, b) {
      const token = G.tokenFromText(b.text);
      if (!token) fail(404, 'This is not a member card of this gym.');
      const m = await store.findByKey(await store.hashOf(token));
      if (!m) fail(404, 'Card not found. It may be an old card — ask the desk for a new one.');
      return { result: await checkin(store, m.id, 'qr') };
    },
    /** Search by the last digits of the phone or by name (for members without their card) */
    async find(store, b) {
      const q = String(b.q || '').trim().toLowerCase(); if (q.length < 3) return { list: [] };
      const { s, today } = await ctx(store), digits = q.replace(/\D/g, '');
      const hit = m => (digits.length >= 3 && String(m.phone || '').replace(/\D/g, '').endsWith(digits)) || (!digits && m.name.toLowerCase().includes(q));
      const list = (await store.members()).filter(hit).slice(0, 8)
        .map(m => ({ id: m.id, name: m.name, phone: '•••' + String(m.phone || '').replace(/\D/g, '').slice(-4), color: G.gateColor(G.status(m, s, today).key), text: G.statusText(m, s, today) }));
      return { list };
    },
    enter: (store, b) => isId(b.id) ? checkin(store, b.id, 'desk').then(result => ({ result })) : fail(404, 'Member not found.'),
    async today(store) { const s = await store.settings(); return { checkins: await store.checkins(G.today(s)) }; }
  };

  /* ---------- the member's own page ---------- */
  async function memberCard(store, text) {
    const token = G.tokenFromText(text);
    const m = token && await store.findByKey(await store.hashOf(token));
    if (!m) fail(404, 'This card link is not valid anymore. Ask your gym for your new card.');
    const { s, plans, today } = await ctx(store);
    const st = G.status(m, s, today), plan = planOf(plans, m.planId);
    const month = today.slice(0, 7);
    return {
      gym: { name: s.name, phone: s.phone, city: s.city, country: s.country },
      member: { name: m.name, dueDate: m.dueDate, key: st.key, color: G.gateColor(st.key), text: G.statusText(m, s, today), plan: plan && plan.name, fee: m.fee, joined: m.joined, visitsMonth: (m.recent || []).filter(d => d.startsWith(month)).length, recent: (m.recent || []).slice(-40) },
      today, token
    };
  }

  /** Card text → token. A card QR holds a link like https://gym.example/m.html#k=TOKEN, or just the token. */
  G.tokenFromText = text => {
    const t = String(text || '').trim();
    const m = t.match(/[#?&]k=([A-Za-z0-9._-]{8,80})/) || t.match(/^([A-Za-z0-9._-]{8,80})$/);
    return m ? m[1] : '';
  };
  G.cardLink = (origin, token) => `${origin.replace(/\/$/, '')}/m.html#k=${token}`;

  G.actions = { owner, gate, memberCard };
})(typeof globalThis !== 'undefined' ? globalThis : window);
