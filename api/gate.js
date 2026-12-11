/* POST /api/gate {action, ...} — the entrance screen (gate PIN or the owner's login). */
import { G, handle, login, requireSession, send, store, HttpError } from './_lib/core.js';

const gateStore = { ...store, members: () => store.membersCached() };

export default handle(async (req, res, b) => {
  if (b.action === 'login') return send(res, 200, await login(req, b, 'gate'));
  await requireSession(req, ['owner', 'gate']);
  const fn = Object.hasOwn(G.actions.gate, b.action) && G.actions.gate[b.action];
  if (!fn) throw new HttpError(400, 'Unknown action.');
  send(res, 200, await fn(gateStore, b));
});
