/* Growza HQ licence for this gym (same model as the café and restaurant apps).
 *
 * GROWZA_LICENCE_ID (Vercel setting) = the gym's licence ID in Growza HQ.
 * HQ rules let anyone GET one licence by its exact ID (no listing); only the Growza owner can change it.
 *
 * fetchLicence() → null (no GROWZA_LICENCE_ID: no check at all)
 *                | { hold: '' | 'paused' | 'missing', plan, grid }   grid = raw REST fields of /config/packages-gym or null
 *  - HQ unreachable → the last known answer; with none known yet the gym keeps running
 *    (a gym must never stop because of a network problem on Growza's side).
 */
const HQ_API_KEY = 'AIzaSyAKW-jffBIWdwuMenaLEwAHDf4BrRqr2KM'; // public web key of the Growza HQ project
const HQ_DOCS = 'https://firestore.googleapis.com/v1/projects/growza-hq/databases/(default)/documents';
const CACHE_MS = 60_000;
const TIMEOUT_MS = 4_000;
const PLANS = ['starter', 'professional', 'premium'];
const RUNNING = { hold: '', plan: 'premium', grid: null };

let cached = null; // { at, hold, plan, grid }
let gridCache = null; // { at, fields }

export const licenceId = () => String(process.env.GROWZA_LICENCE_ID || '').trim();

const str = (f, k) => (f && f[k] && f[k].stringValue) || '';

/** REST fields of /licences/{id} → { hold, plan } */
export function readLicence(fields) {
  if (!fields || str(fields, 'product') !== 'gym') return { hold: 'missing', plan: 'starter' };
  const plan = str(fields, 'plan');
  return { hold: str(fields, 'status') === 'active' ? '' : 'paused', plan: PLANS.includes(plan) ? plan : 'starter' };
}

async function gridFields(signal) {
  if (gridCache && Date.now() - gridCache.at < CACHE_MS) return gridCache.fields;
  try {
    const res = await fetch(`${HQ_DOCS}/config/packages-gym?key=${HQ_API_KEY}`, { signal });
    if (res.status === 404) gridCache = { at: Date.now(), fields: null };
    else if (res.ok) gridCache = { at: Date.now(), fields: (await res.json()).fields || null };
  } catch { /* keep the last known grid */ }
  return gridCache ? gridCache.fields : null;
}

export async function fetchLicence() {
  const id = licenceId();
  if (!id) return null;
  if (!/^[a-z0-9-]{3,60}$/.test(id)) return { hold: 'missing', plan: 'starter', grid: null };
  if (cached && Date.now() - cached.at < CACHE_MS) return cached;
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${HQ_DOCS}/licences/${id}?key=${HQ_API_KEY}`, { signal: ctrl.signal });
    let l;
    if (res.status === 404) l = readLicence(null);
    else if (res.ok) l = readLicence((await res.json()).fields);
    else return cached || RUNNING; // HQ error: keep the last known answer
    cached = { at: Date.now(), ...l, grid: await gridFields(ctrl.signal) };
    return cached;
  } catch {
    return cached || RUNNING; // timeout / network problem
  } finally {
    clearTimeout(timer);
  }
}

/** For the classic screens (/admin, /gate, member card): only "is the service on hold?" */
export async function licenceHold() {
  const l = await fetchLicence();
  return l ? l.hold : '';
}

/** Tests only. */
export function resetLicenceCache() { cached = null; gridCache = null; }
