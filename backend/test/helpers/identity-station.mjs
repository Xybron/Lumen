// One installed Lumen as its own program, with a pretend cloud and an internet that can be pulled out.
// Only for tests: it needs a disposable folder, and a parent that listens.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

if (!process.send || !path.basename(process.env.LUMEN_DATA_DIR ?? '').startsWith('lumen-identity-')) throw new Error('A disposable data folder and a parent process are required.');
const server = path.resolve(process.env.LUMEN_TEST_SERVER ?? path.join(import.meta.dirname, '../../src/server.ts'));
const { distribution } = await import(pathToFileURL(path.resolve(path.dirname(server), '../../shared/distribution.js')).href);
Object.assign(distribution, { url: process.env.LUMEN_TEST_CLOUD, publicKey: process.env.LUMEN_TEST_KEY });

let online = process.env.LUMEN_TEST_ONLINE !== '0';
const native = globalThis.fetch, down = () => Promise.reject(new TypeError('fetch failed'));
globalThis.fetch = (input, init) => online || !String(input instanceof Request ? input.url : input).startsWith(distribution.url) ? native(input, init) : down();
process.on('message', message => { if (typeof message.online === 'boolean') online = message.online; process.send({ done: message.id }); });
const { startLumenServer } = await import(pathToFileURL(server).href);
const station = await startLumenServer({ connectivity: { fetch: () => online ? Promise.resolve(new Response(null, { status: 204 })) : down() } });
process.on('SIGTERM', () => { void station.close().then(() => process.exit(0)); });
process.send({ ready: true });
