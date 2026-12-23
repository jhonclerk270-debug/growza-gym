/* POST /api/member {text} — a member's own card page (the link on their card is their key). */
import { G, handle, HttpError, send, store } from './_lib/core.js';
import { licenceHold } from './_lib/licence.js';

export default handle(async (req, res, b) => {
  if (await licenceHold()) throw new HttpError(402, 'This service is paused. Please contact Growza Development.');
  send(res, 200, await G.actions.memberCard(store, b.text));
});
