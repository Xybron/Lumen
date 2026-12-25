// The built station as a church's computer runs it, with a relay on this computer. remote-links-browser.mjs starts it
// as a process of its own and answers for Lumen's cloud. The relay's address is an option of the constructor and no
// setting, so nothing outside a test can point a real station at another relay.
//   node backend/test/fixtures/remote-station.mjs <folder with backend/dist> <address of the relay>
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [root, origin] = process.argv.slice(2);
if (!process.send || !path.basename(process.env.LUMEN_DATA_DIR ?? '').startsWith('lumen-remote-links-browser-')) throw new Error('Only remote-links-browser.mjs starts this, with a folder of its own.');
const { startLumenServer } = await import(pathToFileURL(path.join(root, 'backend/dist/server.js')).href);
const waiting = new Map(); let last = 0, internet = true;
process.on('message', message => {
  if ('internet' in message) { internet = message.internet; return; }
  waiting.get(message.id)?.(message); waiting.delete(message.id);
});
const offline = () => Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
/** Like DistributionAccess.remoteRequest: the answer, or an error with the cloud's own status and words. */
const request = async (action, body) => {
  if (!internet) throw offline();
  const { answer, status, message } = await new Promise(done => { waiting.set(++last, done); process.send({ id: last, action, body }); });
  if (status) throw Object.assign(new Error(message), { status });
  return answer;
};
const station = await startLumenServer({
  remote: { origin, request },
  connectivity: { fetch: async () => { if (!internet) throw offline(); return new Response(null, { status: 204 }); } },
});
process.on('SIGTERM', () => { void station.close().catch(error => console.error(error)).finally(() => process.exit(0)); });
process.on('disconnect', () => process.exit(0));
process.send({ ready: true });
