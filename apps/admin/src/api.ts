/** Calls POST /api/app. The session lives in an HttpOnly cookie, so nothing secret is kept in the page. */
import { type Action, API_HEADER, type ApiErrorBody, type ApiInput, type ApiOutput, DESK_HEADER, type DeskScreen, type MessageKey } from '@gym/shared';

/** Set once by the counter screen page (/reception): every call then says which screen it comes from. */
let deskScreen: DeskScreen | null = null;
export const setDeskScreen = (s: DeskScreen) => { deskScreen = s; };

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: MessageKey | string, readonly field?: string, readonly vars?: Record<string, string | number>) { super(code); }
}

/** Fired when the server says the session ended, so the app can show the sign-in page. */
export const SIGNED_OUT = 'gym:signed-out';

export async function api<A extends Action>(action: A, input: ApiInput<A> = {} as ApiInput<A>): Promise<ApiOutput<A>> {
  let r: Response;
  try {
    r = await fetch('/api/app', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', [API_HEADER]: '1', ...(deskScreen ? { [DESK_HEADER]: deskScreen } : {}) },
      body: JSON.stringify({ ...input, action })
    });
  } catch {
    throw new ApiError(0, 'common.offline');
  }
  const body = (await r.json().catch(() => ({}))) as ApiOutput<A> & Partial<ApiErrorBody>;
  if (!r.ok) {
    if (r.status === 401 && !action.startsWith('auth.') && action !== 'desk.login') window.dispatchEvent(new Event(SIGNED_OUT));
    throw new ApiError(r.status, body.code ?? 'common.error', body.field, body.vars);
  }
  return body;
}
