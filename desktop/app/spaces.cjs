'use strict';

// Every account has its own space on this computer: a station folder with its
// notes, scenes, media and settings, and its own browser storage. The first one
// is the station folder Lumen always had. One space is open at a time.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID, randomBytes } = require('node:crypto');

const FIRST = 'main';
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const validId = id => id === FIRST || typeof id === 'string' && idPattern.test(id);

const partitionOf = id => id === FIRST ? 'persist:lumen-desktop' : `persist:lumen-space-${id}`;

// The picture Lumen draws for someone, the same as avatarSeed in backend/src/people.ts.
const avatarSeed = email => createHash('sha256').update(`lumen-avatar\0${email.trim().toLowerCase()}`).digest('hex').slice(0, 24);

async function readJson(file, limit) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > limit) return null;
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch { return null; }
}

function createSpaces(directory, settingsDirectory = directory) {
  const settingsFile = path.join(settingsDirectory, 'desktop.json');
  const others = path.join(directory, 'stations');
  const directoryOf = id => {
    if (!validId(id)) throw new Error('Unknown space.');
    return id === FIRST ? path.join(directory, 'station') : path.join(others, id);
  };
  // The first station may be a link to another drive. The others are Lumen's own.
  const exists = async id => { try { return (await (id === FIRST ? fs.stat : fs.lstat)(directoryOf(id))).isDirectory(); } catch { return false; } };

  async function settings() {
    const saved = await readJson(settingsFile, 64000);
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  }
  let writes = Promise.resolve();
  function saveSettings(change) {
    const next = writes.then(async () => {
      const temporary = `${settingsFile}.${randomBytes(6).toString('hex')}.tmp`;
      try { await fs.writeFile(temporary, JSON.stringify({ ...await settings(), ...change }) + '\n', { mode: 0o600, flag: 'wx' }); await fs.rename(temporary, settingsFile); }
      finally { await fs.rm(temporary, { force: true }); }
    });
    writes = next.catch(() => {});
    return next;
  }

  /** What the picker shows. Nothing secret leaves this function. */
  async function describe(id) {
    const folder = directoryOf(id);
    const activation = await readJson(path.join(folder, 'activation.json'), 32000);
    const details = await readJson(path.join(folder, 'workspace-settings.json'), 4_000_000);
    const church = details?.workspace?.name ?? details?.name;
    return {
      id, email: typeof activation?.email === 'string' ? activation.email : null,
      avatar: avatarSeed(typeof activation?.email === 'string' ? activation.email : ''),
      name: typeof church === 'string' ? church : '',
      lastUsed: Number.isFinite(activation?.lastSeen) && activation.lastSeen > 0 ? activation.lastSeen : null,
    };
  }
  async function list() {
    let names = [];
    try { names = (await fs.readdir(others, { withFileTypes: true })).filter(entry => entry.isDirectory() && idPattern.test(entry.name)).map(entry => entry.name); } catch { /* Only the first space so far. */ }
    const ids = [...await exists(FIRST) ? [FIRST] : [], ...names];
    const spaces = await Promise.all(ids.map(describe));
    return spaces.sort((a, b) => (b.lastUsed ?? 0) - (a.lastUsed ?? 0) || (a.id < b.id ? -1 : 1));
  }

  /** The space to open now. Falls back to one that is there, never to an empty new one. */
  async function current() {
    const saved = await settings();
    if (validId(saved.space) && saved.space !== FIRST && await exists(saved.space)) return saved.space;
    return await exists(FIRST) ? FIRST : (await list())[0]?.id ?? FIRST;
  }
  /** A space nobody has signed in to yet. One that was left unused is taken again. */
  async function fresh() {
    const unused = (await list()).find(space => !space.email);
    if (unused) return unused.id;
    const id = randomUUID();
    await fs.mkdir(directoryOf(id), { recursive: true, mode: 0o700 });
    return id;
  }
  async function size(id) {
    let bytes = 0;
    const walk = async folder => {
      for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
        const file = path.join(folder, entry.name);
        if (entry.isDirectory()) await walk(file);
        else if (entry.isFile()) try { bytes += (await fs.lstat(file)).size; } catch { /* Gone meanwhile. */ }
      }
    };
    await walk(directoryOf(id));
    return bytes;
  }
  return { directoryOf, exists, settings, saveSettings, list, describe, current, fresh, size };
}

/** Frees the account's license, so that it can be used on another computer.
 * Resolves once the service confirmed it or does not know this activation. */
async function releaseActivation(folder, distribution, request = fetch) {
  const activation = await readJson(path.join(folder, 'activation.json'), 32000);
  if (!activation?.deviceId || !activation.secret || !(activation.lease || activation.complete || activation.releasePending)) return;
  let response;
  try {
    response = await request(`${distribution.url}/functions/v1/lumen-distribution/release`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { apikey: distribution.publishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: activation.deviceId, secret: activation.secret }),
    });
  } catch { throw new Error('Connect to the internet first, so this account can be used on another computer afterwards.'); }
  // 403: the service has no such activation, so nothing is left to free.
  if (response.status === 403) return;
  if (!response.ok || (await response.json().catch(() => null))?.released !== true) throw new Error('Lumen could not free this account’s license. Please try again in a moment.');
}

module.exports = { FIRST, createSpaces, partitionOf, releaseActivation, validId };
