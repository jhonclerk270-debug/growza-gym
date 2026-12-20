/** Calls POST /api/portal (the member app). The member's session is an HttpOnly cookie of its own. */
import { API_HEADER, type ApiErrorBody, PORTAL_PATH, type PortalAction, type PortalMap } from '@gym/shared';
import { ApiError } from '../api';

export const PORTAL_SIGNED_OUT = 'gym:portal-signed-out';

export async function portal<A extends PortalAction>(action: A, input: PortalMap[A][0] = {} as PortalMap[A][0]): Promise<PortalMap[A][1]> {
  let r: Response;
  try {
    r = await fetch(PORTAL_PATH, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', [API_HEADER]: '1' },
      body: JSON.stringify({ ...input, action })
    });
  } catch { throw new ApiError(0, 'common.offline'); }
  const body = (await r.json().catch(() => ({}))) as PortalMap[A][1] & Partial<ApiErrorBody>;
  if (!r.ok) {
    if (r.status === 401 && action !== 'portal.login') window.dispatchEvent(new Event(PORTAL_SIGNED_OUT));
    throw new ApiError(r.status, body.code ?? 'common.error', body.field, body.vars);
  }
  return body;
}
