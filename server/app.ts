/**
 * POST /api/app  {action, ...input}
 * 1. Refuses anything without the X-Gym-App header (stops other websites posting forms here).
 * 2. Reads the staff session cookie, loads users/{uid} and checks active + session version.
 * 3. Checks the action's permission (the real protection; the admin only hides buttons).
 */
import { API_HEADER, type StaffUser } from '../packages/shared/src/index.js';
import { ACTIONS, allowed, type Ctx, type Deps, isAction } from './actions.js';
import { AppError, clientIp, cookie, header, readCookie, readJson, type Req, type Res, send, sendError } from './http.js';
import { IdentityError } from './identity.js';
import { getUser } from './repo.js';
import { cookieMaxAge, decodeSession, encodeSession, REFRESH_MS, SESSION_COOKIE, type SessionData } from './session.js';
import { StoreConfigError } from './store.js';

export function createHandler(getDeps: () => Deps) {
  return async function handler(req: Req, res: Res) {
    const cookies: string[] = [];
    try {
      if (req.method !== 'POST') throw new AppError(405, 'error.notFound');
      if (header(req, API_HEADER) !== '1') throw new AppError(403, 'error.forbidden');
      const deps = getDeps();
      const body = await readJson(req);
      const action = body.action;
      if (!isAction(action)) throw new AppError(400, 'error.notFound');
      const def = ACTIONS[action];
      const now = Date.now();
      if (!deps.configured && action !== 'auth.status') throw new AppError(503, 'error.notConfigured');

      // ----- who is calling -----
      let session: SessionData | null = null, user: StaffUser | null = null;
      const raw = readCookie(req, SESSION_COOKIE);
      if (raw && deps.configured) {
        session = decodeSession(deps.sessionSecret, raw, now);
        user = session ? await getUser(deps.store, session.uid) : null;
        if (!user || !session || !user.active || user.sv !== session.sv) { user = null; session = null; cookies.push(cookie(SESSION_COOKIE, '', 0)); }
      }

      let signedIn: StaffUser | null | undefined;
      const ctx: Ctx = { deps, ip: clientIp(req), now, user, signIn: u => { signedIn = u; } };

      if (!def.public) {
        if (!user) throw new AppError(401, raw ? 'auth.expired' : 'error.forbidden');
        if (!allowed(def, user)) throw new AppError(403, 'error.forbidden');
      }
      const out = await def.run(ctx, stripAction(body), user as StaffUser);

      // ----- session cookie -----
      if (signedIn === null) cookies.push(cookie(SESSION_COOKIE, '', 0));
      else if (signedIn) {
        const d: SessionData = { uid: signedIn.uid, sv: signedIn.sv, start: now, iat: now };
        cookies.push(cookie(SESSION_COOKIE, encodeSession(deps.sessionSecret, d), cookieMaxAge(d, now)));
      } else if (session && user && now - session.iat > REFRESH_MS) {
        const d: SessionData = { ...session, iat: now }; // sliding idle timeout
        cookies.push(cookie(SESSION_COOKIE, encodeSession(deps.sessionSecret, d), cookieMaxAge(d, now)));
      }
      send(res, 200, out, cookies);
    } catch (e) {
      if (e instanceof AppError) return sendError(res, e, cookies);
      console.error('[api/app]', e);
      if (e instanceof StoreConfigError) return sendError(res, new AppError(503, 'error.notConfigured'), cookies);
      if (e instanceof IdentityError) return sendError(res, new AppError(503, 'common.error'), cookies);
      return sendError(res, new AppError(503, 'common.offline'), cookies);
    }
  };
}

const stripAction = ({ action: _a, ...rest }: Record<string, unknown>) => rest;
