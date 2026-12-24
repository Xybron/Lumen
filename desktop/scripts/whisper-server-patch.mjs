import fs from 'node:fs/promises';
import path from 'node:path';

const CORS = `    svr->set_default_headers({{"Server", "whisper.cpp"},
                             {"Access-Control-Allow-Origin", "*"},
                             {"Access-Control-Allow-Headers", "content-type, authorization"}});
`;
const SERVER_ONLY = `    svr->set_default_headers({{"Server", "whisper.cpp"}});
`;
const LOAD = '    svr->Post(sparams.request_path + "/load", ', HEALTH = '    svr->Get(sparams.request_path + "/health", ';

/**
 * Remove what Lumen never uses and a website could abuse: the header that lets
 * any page read the speech server's replies, and /load, which opens a file of
 * the caller's choosing and ends the server if it is not a model.
 */
export function hardenWhisperServer(source) {
  if (source.includes(SERVER_ONLY) && !source.includes('Access-Control-Allow-Origin') && !source.includes(LOAD)) return source;
  const load = source.indexOf(LOAD), health = source.indexOf(HEALTH);
  if (source.split(CORS).length !== 2 || load === -1 || health < load || source.indexOf(LOAD, load + 1) !== -1) {
    throw new Error('The pinned whisper.cpp server source changed. Review desktop/scripts/whisper-server-patch.mjs before building.');
  }
  return (source.slice(0, load) + source.slice(health)).replace(CORS, SERVER_ONLY);
}

/** Patches the extracted source once; an unchanged file keeps its date so it is not compiled again. */
export async function patchWhisperServer(sourceDirectory) {
  const file = path.join(sourceDirectory, 'examples/server/server.cpp');
  const source = await fs.readFile(file, 'utf8'), hardened = hardenWhisperServer(source);
  if (hardened !== source) await fs.writeFile(file, hardened);
}
