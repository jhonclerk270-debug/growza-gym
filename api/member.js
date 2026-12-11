/* POST /api/member {text} — a member's own card page (the link on their card is their key). */
import { G, handle, send, store } from './_lib/core.js';

export default handle(async (req, res, b) => send(res, 200, await G.actions.memberCard(store, b.text)));
