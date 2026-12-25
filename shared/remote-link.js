// Remote links: the address a phone opens, and the private connection behind it.
// One module for the station (Node), the phone page (browser) and the relay (Worker).
//
// A link holds two 16-byte values after the #, which browsers never send to a server:
// a fingerprint of the station's public key, and a secret only this link has. The relay
// sees the fingerprint, because it routes by it, and never the secret.
//
// Every connection starts with one round trip. Both sides send a fresh P-256 key, and the
// station signs the exchange with its long-term key. The phone checks that key against the
// link's fingerprint, so neither the relay nor another holder of the link can pose as the
// station. Everything after that is AES-256-GCM with a separate key and counter for each
// direction. A repeated, missing or altered message ends the connection.

/** How the connection is made. A page can speak several; see `version` in connectAsPhone(). */
export const REMOTE_PROTOCOL = 1;
/** How a link is written. Separate, so a new connection version never breaks links people already have. */
const LINK_VERSION = 1;
const ID_BYTES = 16, KEY_BYTES = 65, NONCE_BYTES = 16, SIGNATURE_BYTES = 64;
/** Fits the 64 KB message every browser accepts on a direct connection. */
const FRAGMENT_BYTES = 48 * 1024;
const PHONE_HELLO = 1, STATION_HELLO = 2, RECORD = 3;
const CAN_INFLATE = 1;
const DEFLATED = 1, MORE = 2;
const EC = { name: 'ECDH', namedCurve: 'P-256' }, SIGNING = { name: 'ECDSA', namedCurve: 'P-256' }, SIGNATURE = { name: 'ECDSA', hash: 'SHA-256' };
const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
const subtle = globalThis.crypto?.subtle;
const random = length => globalThis.crypto.getRandomValues(new Uint8Array(length));
const sha256 = async bytes => new Uint8Array(await subtle.digest('SHA-256', bytes));

function concat(...parts) {
  const all = parts.map(part => typeof part === 'string' ? encoder.encode(part) : part instanceof Uint8Array ? part : Uint8Array.from(part));
  const out = new Uint8Array(all.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of all) { out.set(part, at); at += part.length; }
  return out;
}
/** Takes the same time whether or not the values match. */
export function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
  return difference === 0;
}
export function toBase64Url(bytes) {
  let text = '';
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromBase64Url(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) throw new RemoteLinkError('invalid', 'Not base64url.');
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

export class RemoteLinkError extends Error {
  /** code: invalid, timeout, closed, station-mismatch or version (with the version the other side speaks). */
  constructor(code, message, version) { super(message); this.name = 'RemoteLinkError'; this.code = code; if (version !== undefined) this.version = version; }
}

// ── The link ────────────────────────────────────────────────────────────────
/** Drawn again until the link ends in a letter or digit: phones leave a hyphen at the end of an
 * address out of the link when more text follows it, and that link would never open. */
export function createLinkSecret() {
  let secret;
  do secret = random(ID_BYTES); while ((secret[ID_BYTES - 1] & 63) > 61);
  return secret;
}
/** What goes after the # in a link: 44 characters. */
export function encodeRemoteLink({ station, secret }) {
  if (station.length !== ID_BYTES || secret.length !== ID_BYTES) throw new RemoteLinkError('invalid', 'A link needs a station and a secret.');
  return toBase64Url(concat([LINK_VERSION], station, secret));
}
/** Null when the link is incomplete, altered or not a Lumen link. Punctuation that a message
 * put behind it doesn't matter. */
export function decodeRemoteLink(fragment) {
  const text = String(fragment ?? '').match(/^#?\s*([A-Za-z0-9_-]{44})(?![A-Za-z0-9_-])/)?.[1];
  if (!text) return null;
  let bytes;
  try { bytes = fromBase64Url(text); } catch { return null; }
  if (bytes.length !== 1 + 2 * ID_BYTES || bytes[0] !== LINK_VERSION || toBase64Url(bytes) !== text) return null;
  const station = bytes.slice(1, 1 + ID_BYTES);
  return { station, secret: bytes.slice(1 + ID_BYTES), route: toBase64Url(station) };
}
/** A station's address on the relay: its fingerprint as 22 characters. */
export const isRemoteRoute = value => typeof value === 'string' && /^[A-Za-z0-9_-]{21}[AQgw]$/.test(value);

// ── What a phone keeps between Sundays ──────────────────────────────────────
// Phones forget what a page stored, and a Home Screen icon starts with only a copy of the cookies.
// So the page also keeps its own token in a cookie, sealed with the link's secret. The relay carries
// that cookie and can't read it. A ticket is as secret as its link, and no more.
const TICKET = 'lumen-remote/1 ticket', TICKET_NAME = 'lumen-remote/1 ticket name\n';
/** The name this phone keeps one link's things under. It says nothing about the link. */
export async function ticketNameOf({ station, secret }) { return toBase64Url((await sha256(concat(TICKET_NAME, station, secret))).slice(0, 9)); }
async function ticketKey({ station, secret }) {
  const source = await subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: station, info: encoder.encode(TICKET) }, source, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function sealTicket(link, value) {
  const iv = random(12);
  return toBase64Url(concat(iv, new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, await ticketKey(link), encoder.encode(JSON.stringify(value))))));
}
/** Null for a ticket of another link, or one that was changed. */
export async function openTicket(link, text) {
  try {
    const bytes = fromBase64Url(text);
    return JSON.parse(decoder.decode(await subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await ticketKey(link), bytes.slice(12))));
  } catch { return null; }
}

// ── The station's long-term key ─────────────────────────────────────────────
export async function stationIdOf(publicKey) { return (await sha256(publicKey)).slice(0, ID_BYTES); }
export async function createStationKey() {
  const pair = await subtle.generateKey(SIGNING, true, ['sign', 'verify']);
  return {
    privateKey: toBase64Url(new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey))),
    publicKey: toBase64Url(new Uint8Array(await subtle.exportKey('raw', pair.publicKey))),
  };
}
/** Opens a saved key, and checks that its two halves belong together. */
export async function openStationKey(saved) {
  const publicKey = fromBase64Url(saved.publicKey);
  const key = await subtle.importKey('pkcs8', fromBase64Url(saved.privateKey), SIGNING, false, ['sign']);
  const sign = async bytes => new Uint8Array(await subtle.sign(SIGNATURE, key, bytes));
  const probe = random(32);
  if (!await verify(publicKey, probe, await sign(probe))) throw new RemoteLinkError('invalid', 'The station key is damaged.');
  const id = await stationIdOf(publicKey);
  return { publicKey, id, route: toBase64Url(id), sign };
}
async function verify(publicKey, bytes, signature) {
  try { return await subtle.verify(SIGNATURE, await subtle.importKey('raw', publicKey, SIGNING, false, ['verify']), signature, bytes); }
  catch { return false; }
}

// ── The station proving itself to the relay ─────────────────────────────────
// The host is part of what is signed, so a challenge from one relay is useless on another.
const relayStatement = (host, route, nonce) => encoder.encode(`lumen-remote/1 relay\n${host}\n${route}\n${nonce}`);
export async function signRelayChallenge(key, host, nonce) { return toBase64Url(await key.sign(relayStatement(host, key.route, nonce))); }
/** True only for the holder of the key this route is the fingerprint of. */
export async function checkRelayChallenge({ host, route, nonce, publicKey, signature }) {
  try {
    const key = fromBase64Url(publicKey), signed = fromBase64Url(signature);
    return key.length === KEY_BYTES && signed.length === SIGNATURE_BYTES
      && toBase64Url(await stationIdOf(key)) === route
      && await verify(key, relayStatement(host, route, nonce), signed);
  } catch { return false; }
}

// ── Pipes ───────────────────────────────────────────────────────────────────
const WAITING_MESSAGES = 64, WAITING_BYTES = 512 * 1024;
/** An ordered, reliable byte channel: a relay socket or a direct data channel. What arrives
 * waits for a reader, so nothing is lost between the handshake and the first message. Anyone can
 * open one, so not much may wait. */
export class RemotePipe {
  #reader = null; #closer = null; #waiting = []; #waitingBytes = 0; #ended = null; #send; #close;
  constructor({ send, close }) { this.#send = send; this.#close = close; }
  get closed() { return this.#ended !== null; }
  send(bytes) { if (this.#ended === null) this.#send(bytes); }
  close(reason = 'closed') { if (this.#ended !== null) return; try { this.ended(reason); } finally { this.#close(reason); } }
  /** The transport calls received() and ended(). */
  received(bytes) {
    if (this.#ended !== null) return;
    if (this.#reader) return this.#reader(bytes);
    this.#waitingBytes += bytes.length;
    if (this.#waiting.length < WAITING_MESSAGES && this.#waitingBytes <= WAITING_BYTES) this.#waiting.push(bytes);
    else this.close('overflow');
  }
  ended(reason = 'closed') {
    if (this.#ended !== null) return;
    this.#ended = reason; this.#waiting = []; this.#closer?.(reason);
  }
  /** One reader at a time. A reader that steps aside leaves the rest for the next one. */
  read(reader, closer) {
    this.#reader = reader; this.#closer = closer;
    while (reader && this.#reader === reader && this.#waiting.length) { const next = this.#waiting.shift(); this.#waitingBytes -= next.length; reader(next); }
    if (this.#ended !== null && this.#closer === closer) closer?.(this.#ended);
  }
}
/** Takes one message and leaves the rest. */
function nextMessage(pipe, timeoutMs) {
  return new Promise((resolve, reject) => {
    const done = (settle, value) => { clearTimeout(timer); pipe.read(null, null); settle(value); };
    const timer = setTimeout(() => done(reject, new RemoteLinkError('timeout', 'The other side did not answer.')), timeoutMs);
    pipe.read(bytes => done(resolve, bytes), reason => done(reject, new RemoteLinkError('closed', reason)));
  });
}

// ── The handshake ───────────────────────────────────────────────────────────
const TO_STATION = 'lumen-remote/1 phone to station', TO_PHONE = 'lumen-remote/1 station to phone';
const transcriptOf = (hello, open) => sha256(concat('lumen-remote/1 handshake\n', hello, open));
const signedStatement = transcript => concat('lumen-remote/1 station\n', transcript);
// The answer to a page that speaks another version. Every later version must keep giving exactly this
// answer: older pages read it. It is signed, so the relay can't talk a page into an older version.
const versionStatement = async (version, hello) => concat('lumen-remote/1 version\n', [version], await sha256(hello));
async function versionAnswer(key, hello) {
  return concat([STATION_HELLO, REMOTE_PROTOCOL], key.publicKey, await key.sign(await versionStatement(REMOTE_PROTOCOL, hello)));
}
async function checkVersionAnswer(answer, hello, station) {
  const key = answer.slice(2, 2 + KEY_BYTES), signature = answer.slice(2 + KEY_BYTES);
  return answer.length === 2 + KEY_BYTES + SIGNATURE_BYTES && sameBytes(await stationIdOf(key), station)
    && await verify(key, await versionStatement(answer[1], hello), signature);
}
async function freshKey() {
  const pair = await subtle.generateKey(EC, false, ['deriveBits']);
  return { privateKey: pair.privateKey, publicKey: new Uint8Array(await subtle.exportKey('raw', pair.publicKey)) };
}
async function directionKeys(privateKey, theirs, transcript) {
  const peer = await subtle.importKey('raw', theirs, EC, false, []);
  const shared = await subtle.importKey('raw', await subtle.deriveBits({ name: 'ECDH', public: peer }, privateKey, 256), 'HKDF', false, ['deriveKey']);
  return (direction, use) => subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: transcript, info: encoder.encode(direction) }, shared, { name: 'AES-GCM', length: 256 }, false, [use]);
}

/** The phone's side. `station` is the fingerprint from the link. */
export async function connectAsPhone(pipe, { station, timeoutMs = 10_000 }) {
  try {
    const own = await freshKey();
    const hello = concat([PHONE_HELLO, REMOTE_PROTOCOL, typeof DecompressionStream === 'function' ? CAN_INFLATE : 0], own.publicKey, random(NONCE_BYTES));
    const reply = nextMessage(pipe, timeoutMs);
    pipe.send(hello);
    const answer = await reply, signedLength = 2 + KEY_BYTES + NONCE_BYTES + KEY_BYTES;
    if (answer[0] !== STATION_HELLO) throw new RemoteLinkError('invalid', 'Unexpected answer.');
    if (answer[1] !== REMOTE_PROTOCOL) {
      if (!await checkVersionAnswer(answer, hello, station)) throw new RemoteLinkError('station-mismatch', 'The station could not prove itself.');
      throw new RemoteLinkError('version', 'The station speaks another version.', answer[1]);
    }
    if (answer.length !== signedLength + SIGNATURE_BYTES) throw new RemoteLinkError('invalid', 'Unexpected answer.');
    const open = answer.slice(0, signedLength), theirs = answer.slice(2, 2 + KEY_BYTES), stationKey = answer.slice(signedLength - KEY_BYTES, signedLength);
    if (!sameBytes(await stationIdOf(stationKey), station)) throw new RemoteLinkError('station-mismatch', 'This is not the station the link was made on.');
    const transcript = await transcriptOf(hello, open);
    if (!await verify(stationKey, signedStatement(transcript), answer.slice(signedLength))) throw new RemoteLinkError('station-mismatch', 'The station could not prove itself.');
    const derive = await directionKeys(own.privateKey, theirs, transcript);
    return new SecureChannel(pipe, await derive(TO_STATION, 'encrypt'), await derive(TO_PHONE, 'decrypt'), { inflate: true, maxMessage: 8 * 1024 * 1024, maxQueue: 1024 });
  } catch (error) { pipe.close('handshake'); throw error; }
}
/** The station's side. `key` comes from openStationKey(). */
export async function acceptAsStation(pipe, { key, timeoutMs = 10_000 }) {
  try {
    const hello = await nextMessage(pipe, timeoutMs);
    if (hello[0] !== PHONE_HELLO) throw new RemoteLinkError('invalid', 'Unexpected greeting.');
    // A page that speaks another version learns this station's, and nothing else.
    if (hello[1] !== REMOTE_PROTOCOL) { pipe.send(await versionAnswer(key, hello)); throw new RemoteLinkError('version', 'The phone speaks another version.', hello[1]); }
    if (hello.length !== 3 + KEY_BYTES + NONCE_BYTES) throw new RemoteLinkError('invalid', 'Unexpected greeting.');
    const own = await freshKey(), open = concat([STATION_HELLO, REMOTE_PROTOCOL], own.publicKey, random(NONCE_BYTES), key.publicKey);
    const transcript = await transcriptOf(hello, open);
    const derive = await directionKeys(own.privateKey, hello.slice(3, 3 + KEY_BYTES), transcript);
    // Phones are strangers until they join, so what they send stays small and is never inflated.
    const channel = new SecureChannel(pipe, await derive(TO_PHONE, 'encrypt'), await derive(TO_STATION, 'decrypt'), { deflate: (hello[2] & CAN_INFLATE) !== 0 && typeof CompressionStream === 'function', maxMessage: 64 * 1024 });
    pipe.send(concat(open, await key.sign(signedStatement(transcript))));
    return channel;
  } catch (error) { pipe.close('handshake'); throw error; }
}

// ── The private channel ─────────────────────────────────────────────────────
async function through(stream, bytes) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
function counterBytes(count) { const iv = new Uint8Array(12); new DataView(iv.buffer).setBigUint64(4, BigInt(count)); return iv; }

/** JSON objects, encrypted and in order. Long ones travel in pieces. */
export class SecureChannel {
  #pipe; #sendKey; #receiveKey; #sent = 0; #received = 0; #deflate; #inflate; #max; #maxQueue; #queue = 0;
  #parts = []; #partBytes = 0; #early = []; #onmessage = null; #onclose = null; #ended = null;
  #sending = Promise.resolve(); #receiving = Promise.resolve();
  constructor(pipe, sendKey, receiveKey, { deflate = false, inflate = false, maxMessage = 64 * 1024, maxQueue = 64 } = {}) {
    this.#pipe = pipe; this.#sendKey = sendKey; this.#receiveKey = receiveKey; this.#deflate = deflate; this.#inflate = inflate; this.#max = maxMessage; this.#maxQueue = maxQueue;
    pipe.read(bytes => {
      // Far more than a phone sends in one go after a break.
      if (++this.#queue > this.#maxQueue) return this.close('overflow');
      this.#receiving = this.#receiving.then(() => this.#open(bytes)).then(() => { this.#queue--; }, () => this.close('damaged'));
      // Read first what arrived before the end: a phone says that it leaves, and closes.
    }, reason => { void this.#receiving.then(() => this.#end(reason)); });
  }
  get closed() { return this.#ended !== null; }
  /** Start reading. Messages that arrived first are delivered now, in order. */
  listen(onmessage, onclose = null) {
    const over = this.#ended;
    this.#onmessage = onmessage; this.#onclose = onclose;
    for (const value of this.#early.splice(0)) if (this.#ended === null) this.#tell(onmessage, value);
    if (over !== null) this.#tell(onclose, over);
  }
  // A reader that fails ends this one connection. On the station the same process runs the service.
  #tell(reader, value) {
    const failed = error => { console.error('[remote] A connection was closed after an error:', error); this.close('error'); };
    try { Promise.resolve(reader?.(value)).catch(failed); } catch (error) { failed(error); }
  }
  /** True once the message is with the connection, false if the connection has ended. */
  send(value) {
    const task = this.#sending.then(() => this.#seal(value));
    this.#sending = task.catch(() => { this.close('damaged'); return false; });
    return this.#sending;
  }
  close(reason = 'closed') { if (this.#ended !== null) return; this.#end(reason); this.#pipe.close(reason); }

  async #seal(value) {
    if (this.#ended !== null) return false;
    let bytes = encoder.encode(JSON.stringify(value)), flags = 0;
    if (this.#deflate && bytes.length > 1024) {
      const smaller = await through(new CompressionStream('deflate'), bytes);
      if (smaller.length < bytes.length) { bytes = smaller; flags = DEFLATED; }
    }
    let at = 0;
    do {
      const piece = bytes.subarray(at, at + FRAGMENT_BYTES); at += FRAGMENT_BYTES;
      const plain = concat([flags | (at < bytes.length ? MORE : 0)], piece);
      const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: counterBytes(this.#sent++) }, this.#sendKey, plain));
      if (this.#ended !== null) return false;
      this.#pipe.send(concat([RECORD], sealed));
    } while (at < bytes.length);
    return true;
  }
  async #open(frame) {
    if (this.#ended !== null) return;
    if (frame[0] !== RECORD || frame.length > FRAGMENT_BYTES + 64) throw new RemoteLinkError('invalid', 'Unexpected message.');
    const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: counterBytes(this.#received++) }, this.#receiveKey, frame.subarray(1)));
    if (this.#ended !== null) return;
    this.#parts.push(plain.subarray(1)); this.#partBytes += plain.length - 1;
    // Only the last piece may be short, so the limit on the message also limits its pieces.
    if (this.#partBytes > this.#max || plain[0] & MORE && plain.length !== FRAGMENT_BYTES + 1) throw new RemoteLinkError('invalid', 'The message is too long.');
    if (plain[0] & MORE) return;
    let bytes = concat(...this.#parts); this.#parts = []; this.#partBytes = 0;
    if (plain[0] & DEFLATED) {
      if (!this.#inflate) throw new RemoteLinkError('invalid', 'Unexpected message.');
      bytes = await through(new DecompressionStream('deflate'), bytes);
    }
    const value = JSON.parse(decoder.decode(bytes));
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new RemoteLinkError('invalid', 'Not a message.');
    if (this.#ended !== null) return;
    if (this.#onmessage) this.#tell(this.#onmessage, value);
    else if (this.#early.length < 32) this.#early.push(value);
    else throw new RemoteLinkError('invalid', 'Nobody is listening.');
  }
  #end(reason) { if (this.#ended !== null) return; this.#ended = reason; this.#parts = []; this.#early = []; this.#tell(this.#onclose, reason); }
}

// ── Frames between the station and the relay ────────────────────────────────
/** One socket carries every phone: a kind, the phone's number, then what was sent. */
export const RelayFrame = Object.freeze({ OPEN: 1, DATA: 2, CLOSE: 3 });
export function encodeRelayFrame(kind, phone, payload = new Uint8Array(0)) {
  const out = new Uint8Array(5 + payload.length);
  out[0] = kind; new DataView(out.buffer).setUint32(1, phone); out.set(payload, 5);
  return out;
}
export function decodeRelayFrame(frame) {
  const bytes = frame instanceof Uint8Array ? frame : new Uint8Array(frame);
  if (bytes.length < 5 || bytes[0] < RelayFrame.OPEN || bytes[0] > RelayFrame.CLOSE) return null;
  return { kind: bytes[0], phone: new DataView(bytes.buffer, bytes.byteOffset).getUint32(1), payload: bytes.subarray(5) };
}
