/** The password email: carries the sign-in page, and still goes out when Firebase refuses that link. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { firebaseIdentity } from '../identity.js';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
function firebase(answer: (b: Record<string, string>) => string) {
  const sent: Record<string, string>[] = [];
  vi.stubGlobal('fetch', async (_u: string, init: { body: string }) => {
    const b = JSON.parse(init.body) as Record<string, string>; sent.push(b);
    const err = answer(b);
    return new Response(JSON.stringify(err ? { error: { message: err } } : {}), { status: err ? 400 : 200 });
  });
  return sent;
}

describe('password email', () => {
  it('sends the member on to /me', async () => {
    const sent = firebase(() => '');
    await firebaseIdentity('k', 'gym.example').sendReset('a@b.com', '/me');
    expect(sent).toEqual([{ requestType: 'PASSWORD_RESET', email: 'a@b.com', continueUrl: 'https://gym.example/me' }]);
  });
  it('goes out without the link when the domain is not allowed in Firebase', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const sent = firebase(b => (b.continueUrl ? 'UNAUTHORIZED_DOMAIN : Domain not allowlisted by project' : ''));
    await firebaseIdentity('k', 'gym.example').sendReset('a@b.com', '/me');
    expect(sent).toHaveLength(2);
    expect(sent[1]).not.toHaveProperty('continueUrl');
  });
  it('other failures are still reported, and are not tried twice', async () => {
    const sent = firebase(() => 'TOO_MANY_ATTEMPTS_TRY_LATER');
    await expect(firebaseIdentity('k', 'gym.example').sendReset('a@b.com', '/me')).rejects.toThrow('TOO_MANY');
    expect(sent).toHaveLength(1);
  });
});
