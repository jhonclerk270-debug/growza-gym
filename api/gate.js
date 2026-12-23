/* POST /api/gate {action, ...} — the entrance screen (gate PIN or the owner's login). */
import { G, handle, login, requireSession, send, store, HttpError } from './_lib/core.js';
import { licenceHold } from './_lib/licence.js';

const gateStore = { ...store, members: () => store.membersCached() };

export default handle(async (req, res, b) => {
  if (await licenceHold()) throw new HttpError(402, 'This service is paused. Please contact Growza Development.');
  if (b.action === 'login') return send(res, 200, await login(req, b, 'gate'));
  await requireSession(req, ['owner', 'gate']);
  const fn = Object.hasOwn(G.actions.gate, b.action) && G.actions.gate[b.action];
  if (!fn) throw new HttpError(400, 'Unknown action.');
  send(res, 200, await fn(gateStore, b));
});
