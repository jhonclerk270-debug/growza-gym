/** Live dependencies from Vercel env. Built once per warm function instance. */
import type { Deps } from './actions.js';
import { firestoreStore } from './firestore.js';
import { firebaseIdentity } from './identity.js';
import { liveLicence } from './licence.js';

const env = (k: string) => String(process.env[k] ?? '').trim();

let cached: Deps | null = null;
export function liveDeps(): Deps {
  if (cached) return cached;
  const projectId = env('FIREBASE_PROJECT_ID'), apiKey = env('FIREBASE_WEB_API_KEY'), email = env('SERVER_EMAIL');
  const password = process.env.SERVER_PASSWORD ?? '', sessionSecret = process.env.SESSION_SECRET ?? '';
  cached = {
    store: firestoreStore({ projectId, apiKey, email, password }),
    // Vercel's own variable, never the request's Host header (a caller can forge that)
    identity: firebaseIdentity(apiKey, env('VERCEL_PROJECT_PRODUCTION_URL')),
    sessionSecret,
    qrSecret: process.env.QR_SECRET ?? '',
    adminPin: env('ADMIN_PIN'),
    serverEmail: email,
    licence: liveLicence,
    configured: !!(projectId && apiKey && email && password && sessionSecret.length >= 32)
  };
  return cached;
}
