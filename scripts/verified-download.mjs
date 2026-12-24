// Downloads a build input and accepts it only with the expected SHA-256. A file
// already on disk is checked too. Returns true when a new file was downloaded.
import fs from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function verifiedDownload(url, file, sha256) {
  const saved = await digest(file).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (saved === sha256) return false;
  const name = path.basename(file), staged = `${file}.download`;
  console.log(saved ? `The saved ${name} is not the expected file. Downloading it again…` : `Downloading ${name}…`);
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(600000) });
    if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}): ${url}`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(staged));
    const received = await digest(staged);
    if (received !== sha256) throw new Error(`${name} was not used: it is not the file Lumen was tested with.\nExpected SHA-256 ${sha256}\nReceived SHA-256 ${received}\nTry again later. If it keeps happening, the publisher may have repackaged the file: check the release at ${url} before changing the expected value.`);
    await fs.rename(staged, file);
    return true;
  } finally { await fs.rm(staged, { force: true }); }
}
