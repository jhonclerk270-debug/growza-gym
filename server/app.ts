/**
 * POST /api/app  {action, ...input}
 * 1. Refuses anything without the X-Gym-App header (stops other websites posting forms here).
 * 2. Reads the staff session cookie, loads users/{uid} and checks active + session version.
 * 3. Checks the action's permission (the real protection; the admin only hides buttons).
 * 4. The check-in screen has its own cookie (check-in PIN) and may call only actions marked gate: true.
 * 5. The counter screen (/reception) sends X-Gym-Desk: reception. Then only that screen's own PIN
 *    cookie counts (never the admin login), and only DESK_ACTIONS are allowed, on top of the person's role.
 */
import { API_HEADER, DESK_HEADER, type StaffUser } from '../packages/shared/src/index.js';
import { decodeDesk, DESK_ACTIONS, deskCookie, deskMaxAge, deskUser, encodeDesk, isDeskScreen, type DeskSession } from './desk.js';
import { ACTIONS, allowed, type Ctx, type Deps, isAction } from './actions.js';
import { AppError, clientIp, cookie, header, readCookie, readJson, type Req, type Res, send, sendError } from './http.js';
import { IdentityError } from './identity.js';
import { checkLicence, getLicence } from './licence.js';
import { getUser } from './repo.js';
import { cookieMaxAge, decodeSession, encodeSession, REFRESH_MS, SESSION_COOKIE, type SessionData } from './session.js';
import { decodeGate, encodeGate, GATE_COOKIE, GATE_MAX_MS, gateUser, getGate } from './screen.js';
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

      // ----- a staff screen? -----
      const deskHdr = header(req, DESK_HEADER);
      const deskScreen = isDeskScreen(deskHdr) ? deskHdr : null;
      if (deskHdr && (!deskScreen || !DESK_ACTIONS.has(action))) throw new AppError(403, 'error.forbidden');
      let desk: DeskSession | null = null, deskPerson: StaffUser | null = null;
      const rawDesk = deskScreen && deps.configured ? readCookie(req, deskCookie(deskScreen)) : '';
      if (deskScreen && rawDesk) {
        desk = decodeDesk(deps.sessionSecret, rawDesk, now);
        deskPerson = desk ? await deskUser(deps.store, desk, deskScreen) : null;
        if (!deskPerson) { desk = null; cookies.push(cookie(deskCookie(deskScreen), '', 0)); }
      }

      // ----- who is calling -----
      let session: SessionData | null = null, user: StaffUser | null = null;
      const raw = deskScreen ? '' : readCookie(req, SESSION_COOKIE);
      if (raw && deps.configured) {
        session = decodeSession(deps.sessionSecret, raw, now);
        user = session ? await getUser(deps.store, session.uid) : null;
        if (!user || !session || !user.active || user.sv !== session.sv) { user = null; session = null; cookies.push(cookie(SESSION_COOKIE, '', 0)); }
      }

      // ----- the check-in screen (only for its own actions; a staff cookie never mixes in) -----
      let gateDevice = false;
      const rawGate = !deskScreen && (def.gate || action.startsWith('gate.')) && deps.configured ? readCookie(req, GATE_COOKIE) : '';
      if (rawGate) {
        const v = decodeGate(deps.sessionSecret, rawGate, now), g = v === null ? null : await getGate(deps.store);
        if (g?.pin && g.v === v) gateDevice = true; else cookies.push(cookie(GATE_COOKIE, '', 0));
      }

      let signedIn: StaffUser | null | undefined, gateV: number | null | undefined;
      let deskIn: Parameters<Ctx['deskSignIn']>[0] | undefined;
      const ctx: Ctx = {
        deps, ip: clientIp(req), now, user, gateDevice, deskUser: deskPerson,
        signIn: u => { signedIn = u; }, gateSignIn: v => { gateV = v; }, deskSignIn: s => { deskIn = s; }
      };

      if (deskScreen) user = deskPerson; // on a screen, the screen's person is the caller
      let caller = user;
      if (!def.public) {
        if (def.gate && gateDevice) caller = await gateUser(deps.store);
        else {
          if (!user) throw new AppError(401, deskScreen ? 'desk.signedOut' : raw ? 'auth.expired' : rawGate ? 'gate.signedOut' : 'error.forbidden');
          if (!allowed(def, user)) throw new AppError(403, 'error.forbidden');
        }
      }
      // ----- Growza HQ package and pause -----
      const licence = deps.configured ? await getLicence(deps) : null;
      await checkLicence(licence, deps.store, action, body, !!deskScreen);
      const out = await def.run(ctx, stripAction(body), caller as StaffUser);
      // every answer that carries a session also tells the admin what the package allows
      if (out && typeof out === 'object' && 'session' in out && out.session && typeof out.session === 'object') (out.session as { licence?: unknown }).licence = licence;
      if (gateV === null) cookies.push(cookie(GATE_COOKIE, '', 0));
      else if (typeof gateV === 'number') cookies.push(cookie(GATE_COOKIE, encodeGate(deps.sessionSecret, { v: gateV, start: now }), GATE_MAX_MS / 1000));

      // ----- staff screen cookie -----
      if (deskIn) {
        const d: DeskSession = { uid: deskIn.user.uid, sv: deskIn.user.sv, pv: deskIn.pv, screen: deskIn.screen, start: now, iat: now };
        cookies.push(cookie(deskCookie(deskIn.screen), encodeDesk(deps.sessionSecret, d), deskMaxAge(d, now)));
      } else if (deskIn === null && deskScreen) cookies.push(cookie(deskCookie(deskScreen), '', 0));
      else if (desk && deskScreen && now - desk.iat > REFRESH_MS) {
        const d: DeskSession = { ...desk, iat: now }; // sliding idle timeout
        cookies.push(cookie(deskCookie(deskScreen), encodeDesk(deps.sessionSecret, d), deskMaxAge(d, now)));
      }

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
