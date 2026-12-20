/* POST /api/portal — the member app (/me), see server/portal.ts. */
import { liveDeps } from '../server/deps.js';
import { createPortalHandler } from '../server/portal.js';

export default createPortalHandler(liveDeps);
