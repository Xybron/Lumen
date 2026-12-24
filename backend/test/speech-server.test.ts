import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { testTempDir } from '../../scripts/test-temp.mjs';

// paths.ts reads the station folder when it is first imported.
process.env.LUMEN_DATA_DIR = await testTempDir('lumen-speech-server-station-');
const { LocalListener } = await import('../src/local-listener.js');
const { speechServerPath } = await import('../src/speech-server.js');

const worker = fileURLToPath(new URL('./fixtures/local-listener-worker.mjs', import.meta.url));
async function station(executable: string) {
  const dir = await testTempDir('lumen-speech-server-'), models = path.join(dir, 'ai/models');
  await fs.mkdir(models, { recursive: true });
  await fs.writeFile(path.join(models, 'ggml-base.en.bin'), 'protocol fixture, not model weights');
  await fs.chmod(executable, 0o755);
  return { listener: new LocalListener({ dataDir: dir, executable }),
    args: async () => JSON.parse(await fs.readFile(path.join(models, 'worker-args.json'), 'utf8')) as string[] };
}
const value = (args: string[], name: string) => args[args.indexOf(name) + 1]!;
/** Speech, as a listening window sends it. */
function wav() {
  const out = Buffer.alloc(32044); out.write('RIFF'); out.writeUInt32LE(out.length - 8, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(16000, 24); out.writeUInt32LE(32000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(out.length - 44, 40);
  for (let i = 44; i < out.length; i += 2) out.writeInt16LE(Math.round(3000 * Math.sin(i / 10)), i);
  return out;
}

test('each speech engine launch hides behind a new secret path', async () => {
  const seen = new Set<string>();
  for (let launch = 0; launch < 2; launch++) {
    const { listener, args } = await station(worker);
    try {
      assert.match((await listener.transcribe(wav(), 'en')).text, /John chapter three/);
      const used = await args(), prefix = value(used, '--request-path'), base = `http://127.0.0.1:${value(used, '--port')}`;
      assert.match(prefix, /^\/[a-f0-9]{48}$/);
      seen.add(prefix);
      // What a web page probing local ports can ask for without the path.
      for (const request of ['/health', '/inference', '/load']) assert.equal((await fetch(base + request)).status, 404, request);
      assert.equal((await fetch(`${base}${prefix}/health`)).status, 200);
    } finally { listener.close(); }
  }
  assert.equal(seen.size, 2);
});

test('an engine without the option still listens, and the log says so once', async t => {
  const dir = await testTempDir('lumen-old-speech-engine-'), old = path.join(dir, 'old-engine.mjs');
  await fs.writeFile(old, `#!/usr/bin/env node
if (process.argv.includes('--help')) { console.error('  --host HOST\\n  --port PORT'); process.exit(0); }
if (process.argv.includes('--request-path')) { console.error('error: unknown argument'); process.exit(1); }
await import(${JSON.stringify(pathToFileURL(worker).href)});
`);
  const warnings: string[] = [];
  t.mock.method(console, 'warn', (...message: unknown[]) => { warnings.push(message.join(' ')); });
  for (let launch = 0; launch < 2; launch++) {
    const { listener } = await station(old);
    try { assert.match((await listener.transcribe(wav(), 'en')).text, /John chapter three/); } finally { listener.close(); }
  }
  assert.equal(warnings.filter(message => /--request-path/.test(message)).length, 1);
});

test('a speech engine that could not be asked is asked again at the next launch', async t => {
  t.mock.method(console, 'warn', () => {});
  const dir = await testTempDir('lumen-late-speech-engine-'), late = path.join(dir, 'late-engine.mjs');
  assert.deepEqual(await speechServerPath(late), { prefix: '', args: [] });
  await fs.writeFile(late, `#!/usr/bin/env node\nconsole.error('--port PORT --request-path PATH');\n`); await fs.chmod(late, 0o755);
  assert.match((await speechServerPath(late)).prefix, /^\/[a-f0-9]{48}$/);
});
