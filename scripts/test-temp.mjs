import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Temporary folders for tests and check scripts. Each folder is deleted when
// the process ends, whether the run passed, failed or was interrupted, so test
// runs never fill the station computer's disk. Set LUMEN_KEEP_TEST_DIRS=1 to
// keep them, for example to look at a run's screenshots or station data.
const keep = process.env.LUMEN_KEEP_TEST_DIRS === '1';
const created = new Set();
let installed = false, finished = false;

function report(message) {
  // Synchronous: an asynchronous write can be lost while the process exits.
  try { fs.writeSync(2, `${message}\n`); } catch { /* No usable stderr. */ }
}

function remove(directory) {
  // A test's server may still be shutting down and writing here. Each attempt
  // removes what it can, so keep trying for up to ten seconds while it stops.
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let error;
  for (let attempt = 0; attempt < 50; attempt++) {
    try { fs.rmSync(directory, { recursive: true, force: true }); return null; }
    catch (caught) { error = caught; Atomics.wait(pause, 0, 0, 200); }
  }
  return error;
}

function finish() {
  if (finished || !created.size) return;
  finished = true;
  const folders = [...created].join(', ');
  if (keep) { report(`Kept temporary test folders: ${folders}`); return; }
  const failed = [];
  for (const directory of created) {
    const error = remove(directory);
    if (error) failed.push(`${directory} (${error.code ?? error.message})`);
  }
  if (failed.length) report(`Could not remove temporary test folders: ${failed.join(', ')}`);
  // node:test reports its own results, so only standalone scripts explain the removal.
  else if (!process.env.NODE_TEST_CONTEXT) report(`Removed temporary test folders (set LUMEN_KEEP_TEST_DIRS=1 to keep them): ${folders}`);
}

const handlers = Object.fromEntries(['SIGINT', 'SIGTERM', 'SIGHUP'].map(signal => [signal, () => {
  // Another handler, such as Playwright's, owns this signal. It shuts down and
  // exits, and the exit hook removes the folders then.
  if (process.listenerCount(signal) > 1) return;
  finish();
  process.off(signal, handlers[signal]);
  process.kill(process.pid, signal);
}]));

function track(directory) {
  if (!installed) {
    installed = true;
    process.once('exit', finish);
    for (const [signal, handler] of Object.entries(handlers)) process.on(signal, handler);
  }
  created.add(directory);
  return directory;
}

/** Like fs.mkdtemp in the system temp folder; the folder is deleted when the process ends. */
export async function testTempDir(prefix) {
  return track(await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix)));
}

/** Synchronous testTempDir. */
export function testTempDirSync(prefix) {
  return track(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}
