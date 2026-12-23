/* POST /api/admin {action, ...} — the owner's panel. Every action except login needs the owner's login. */
import { G, handle, login, requireSession, send, store, HttpError } from './_lib/core.js';
import { licenceHold } from './_lib/licence.js';

export default handle(async (req, res, b) => {
  if (await licenceHold()) throw new HttpError(402, 'This service is paused. Please contact Growza Development.');
  if (b.action === 'login') return send(res, 200, await login(req, b, 'owner'));
  await requireSession(req, ['owner']);
  const fn = Object.hasOwn(G.actions.owner, b.action) && G.actions.owner[b.action];
  if (!fn) throw new HttpError(400, 'Unknown action.');
  send(res, 200, await fn(store, b));
});
