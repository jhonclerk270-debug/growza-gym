/**
 * Staff passwords live in Firebase Authentication (Email/Password), so the gym never stores them.
 * Firebase also sends the "set your password" and "forgot password" emails.
 * The browser never talks to Firebase: the server does it over REST with the project's web API key.
 */

export interface Identity {
  /** uid when the email + password are right, null when wrong. */
  signIn(email: string, password: string): Promise<{ uid: string } | null>;
  /** New login. 'exists' when the email already has one. */
  createUser(email: string, password: string): Promise<{ uid: string } | 'exists'>;
  /** Email a link to set a new password (also the invite). `next` = the page to sign in on, offered as a button once the password is set. */
  sendReset(email: string, next?: '/me' | '/app'): Promise<void>;
}

export class IdentityError extends Error {}

export function firebaseIdentity(apiKey: string, siteHost = ''): Identity {
  const url = (m: string) => `https://identitytoolkit.googleapis.com/v1/accounts:${m}?key=${encodeURIComponent(apiKey)}`;
  async function post(m: string, body: object): Promise<{ ok: boolean; status: number; data: { localId?: string; error?: { message?: string } } }> {
    if (!apiKey) throw new IdentityError('FIREBASE_WEB_API_KEY missing');
    const r = await fetch(url(m), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, data: (await r.json().catch(() => ({}))) as { localId?: string; error?: { message?: string } } };
  }
  const code = (d: { error?: { message?: string } }) => String(d.error?.message ?? '').split(' ')[0] ?? '';
  return {
    async signIn(email, password) {
      const r = await post('signInWithPassword', { email, password, returnSecureToken: false });
      if (r.ok && r.data.localId) return { uid: r.data.localId };
      const c = code(r.data);
      if (['INVALID_LOGIN_CREDENTIALS', 'INVALID_PASSWORD', 'EMAIL_NOT_FOUND', 'USER_DISABLED', 'INVALID_EMAIL', 'MISSING_PASSWORD'].includes(c)) return null;
      throw new IdentityError(`signIn ${r.status} ${c}`);
    },
    async createUser(email, password) {
      const r = await post('signUp', { email, password, returnSecureToken: false });
      if (r.ok && r.data.localId) return { uid: r.data.localId };
      if (code(r.data) === 'EMAIL_EXISTS') return 'exists';
      throw new IdentityError(`signUp ${r.status} ${code(r.data)}`);
    },
    async sendReset(email, next) {
      const body = { requestType: 'PASSWORD_RESET', email };
      const withLink = !!next && !!siteHost;
      let r = await post('sendOobCode', withLink ? { ...body, continueUrl: `https://${siteHost}${next}` } : body);
      // The site is not in Firebase's authorized domains: the email still goes out, only without the button.
      if (!r.ok && withLink && /DOMAIN|CONTINUE_UR/.test(code(r.data))) {
        console.warn('[identity] add', siteHost, 'to Firebase authorized domains');
        r = await post('sendOobCode', body);
      }
      // EMAIL_NOT_FOUND is ignored on purpose: callers never reveal whether an email exists.
      if (!r.ok && code(r.data) !== 'EMAIL_NOT_FOUND') throw new IdentityError(`sendOobCode ${r.status} ${code(r.data)}`);
    }
  };
}
