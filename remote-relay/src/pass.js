import { fromBase64Url } from '../../shared/remote-link.js';

// A pass is Lumen's cloud saying: this route belongs to an activated computer, for the next hours
// (supabase/functions/lumen-remote). Without it anyone could make a key and use the relay for free.
// Only the public keys are here, so nothing in this package can make a pass.

const PASS = /^([A-Za-z0-9_-]{1,400})\.([A-Za-z0-9_-]{86})$/;
/** A pass lasts six hours. One that claims far more, or comes from the future, is a mistake at the other end. */
const LONGEST = 24 * 3600, EARLY = 300;

/** The keys in PASS_KEYS: raw Ed25519 public keys as base64url, separated by commas. Two while they are being changed.
 * @param {string | undefined} list */
export const passKeys = list => (list ?? '').split(',').map(key => key.trim()).filter(Boolean);

/** When a pass runs out, in ms. 0 when it isn't a good pass for this route. Never throws.
 * @param {unknown} pass @param {string} route @param {string | undefined} keys */
export async function passEnds(pass, route, keys, now = Date.now()) {
  try {
    const [, payload, signature] = PASS.exec(typeof pass === 'string' ? pass : '') ?? [];
    if (!payload) return 0;
    const said = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))), seconds = now / 1000;
    if (said?.v !== 1 || said.route !== route || !Number.isInteger(said.iat) || !Number.isInteger(said.exp)
      || said.iat > seconds + EARLY || said.exp <= seconds || said.exp - said.iat > LONGEST) return 0;
    const signed = new TextEncoder().encode(payload), proof = fromBase64Url(signature);
    for (const key of passKeys(keys)) if (await signedBy(key, proof, signed)) return said.exp * 1000;
  } catch { /* Not a pass. */ }
  return 0;
}
/** One damaged key must not stop the others. @param {string} key @param {Uint8Array} proof @param {Uint8Array} signed */
async function signedBy(key, proof, signed) {
  try {
    const opened = await crypto.subtle.importKey('raw', /** @type {BufferSource} */ (fromBase64Url(key)), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', opened, /** @type {BufferSource} */ (proof), /** @type {BufferSource} */ (signed));
  } catch { return false; }
}
