/* GET / and the other website pages (vercel.json rewrites them here with ?p=/path) — see server/site.ts. */
import { liveDeps } from '../server/deps.js';
import { createSiteHandler } from '../server/site.js';

export default createSiteHandler(liveDeps);
