/* POST /api/app — the new admin's single endpoint (see server/app.ts). */
import { createHandler } from '../server/app.js';
import { liveDeps } from '../server/deps.js';

export default createHandler(liveDeps);
