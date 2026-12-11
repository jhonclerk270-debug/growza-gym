/* GET /api/ping → { live } — false (nothing set up yet) makes the site run as a browser demo. */
import { configured, send } from './_lib/core.js';
export default (req, res) => send(res, 200, { live: configured() });
