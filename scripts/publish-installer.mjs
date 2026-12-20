// Upload a Lumen installer to the private lumen-releases R2 bucket, where the
// website's /downloads route serves it. See downloads-site/README.md.
//
//   node scripts/publish-installer.mjs           this computer's installer for desktop/package.json's version
//   node scripts/publish-installer.mjs <file>    a specific installer, such as one from a CI artifact
//   add --check to verify the file and show where it would go, without uploading
//
// The file must match its line in the SHA256SUMS.txt that the packager wrote
// beside it. Keys come from a short-lived R2 API token with Object Read & Write
// on lumen-releases only: they are typed at hidden prompts, kept in memory and
// never printed or saved. A published file is never replaced.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ACCOUNT = 'de0e0617f18ffa2869f600e427269ca7'; // Cloudflare account "Lumen Live"
export const BUCKET = 'lumen-releases';
const R2_ENDPOINT = `https://${ACCOUNT}.r2.cloudflarestorage.com`;
const PART_SIZE = 32 * 1024 * 1024;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The only names downloads-site/functions/downloads/[[path]].js serves.
export const installerName = /^Lumen-(\d+\.\d+\.\d+)-(?:mac-(?:arm64|x64)\.dmg|win-x64-setup\.exe)$/;

export class Stop extends Error {
  constructor(message, code = 1) { super(message); this.code = code; }
}

export function defaultInstaller(platform = process.platform, arch = process.arch) {
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'desktop', 'package.json'), 'utf8'));
  const target = platform === 'win32' ? 'win-x64-setup.exe' : platform === 'darwin' ? `mac-${arch}.dmg` : null;
  if (!target) throw new Stop('This computer does not build Lumen installers. Pass the installer to publish.');
  return path.join(root, 'desktop', 'dist', `Lumen-${version}-${target}`);
}

export function recordedSha256(sums, name) {
  for (const line of sums.split(/\r?\n/)) {
    const match = /^([a-f0-9]{64}) [ *](.+)$/.exec(line.trim());
    if (match?.[2] === name) return match[1];
  }
  return null;
}

function siteUrl() {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'downloads-site', 'content', 'releases.json'), 'utf8')).siteUrl || null; }
  catch { return null; }
}

const amount = bytes => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`;

async function hashFile(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// Shows the question, never what is typed or pasted.
function hidden(question) {
  return new Promise((resolve, reject) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = text => { if (text.includes(question)) rl.output.write(question); };
    rl.on('SIGINT', () => { rl.close(); process.stdout.write('\n'); reject(new Stop('Stopped. Nothing was uploaded.', 130)); });
    rl.question(question, answer => { rl.close(); process.stdout.write('\n'); resolve(answer.trim()); });
  });
}

async function stored(s3, HeadObjectCommand, key) {
  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    return { size: head.ContentLength, sha256: head.Metadata?.sha256 };
  } catch (error) {
    const status = error?.$metadata?.httpStatusCode;
    if (status === 404) return null;
    if (status === 401 || status === 403) throw new Stop(`R2 refused these keys (HTTP ${status}). Use a token with Object Read & Write on ${BUCKET}, and paste both of its keys again.`);
    throw error;
  }
}

export async function publish({ file, check = false, endpoint = R2_ENDPOINT, site = siteUrl(), ask = hidden, log = console.log } = {}) {
  file = path.resolve(file ?? defaultInstaller());
  const name = path.basename(file);
  const version = installerName.exec(name)?.[1];
  if (!version) throw new Stop(`${name} is not a Lumen installer name the website serves (Lumen-x.y.z-mac-arm64.dmg, -mac-x64.dmg or -win-x64-setup.exe).`);
  if (!fs.existsSync(file)) throw new Stop(`${name} is not in ${path.dirname(file)}. Build it first, or pass the installer's path.`);
  const folder = path.dirname(file);
  const sums = path.join(folder, 'SHA256SUMS.txt');
  const recorded = fs.existsSync(sums) ? recordedSha256(fs.readFileSync(sums, 'utf8'), name) : null;
  if (!recorded) throw new Stop(`SHA256SUMS.txt beside ${name} has no line for it. Publish from the folder that the build or CI artifact produced.`);

  const size = fs.statSync(file).size;
  log(`Checking ${name} (${amount(size)}) against SHA256SUMS.txt...`);
  const sha256 = await hashFile(file);
  if (sha256 !== recorded) throw new Stop(`${name} does not match SHA256SUMS.txt: it is damaged or from another build. Nothing was uploaded.`);
  // CI marks private hardware-test installers, which are never published.
  const candidate = path.join(folder, 'windows-candidate.json');
  if (name.endsWith('.exe') && fs.existsSync(candidate)) {
    const policy = JSON.parse(fs.readFileSync(candidate, 'utf8'));
    if (policy.sha256 !== sha256 || policy.publicDistributionAllowed !== true)
      throw new Stop(`windows-candidate.json does not allow this installer to be published (${policy.status ?? 'no status'}). Nothing was uploaded.`);
  }

  const key = `v${version}/${name}`;
  const link = site ? `${site.replace(/\/+$/, '')}/downloads/${key}` : null;
  log(`OK: ${size} bytes, SHA-256 ${sha256}`);
  log(`Destination: ${BUCKET}/${key}`);
  if (check) {
    log('Check only: nothing was uploaded.');
    return { key, size, sha256, link, uploaded: false };
  }

  let sdk;
  try { sdk = { ...await import('@aws-sdk/client-s3'), ...await import('@aws-sdk/lib-storage') }; }
  catch { throw new Stop(`The upload libraries are not installed. Run "${process.platform === 'win32' ? 'npm.cmd' : 'npm'} ci" in the Lumen folder, then run this again.`); }

  log('\nPaste the R2 token\'s two keys. Nothing appears while you paste; press Enter after each.');
  const accessKeyId = await ask('Access Key ID: ');
  const secretAccessKey = await ask('Secret Access Key: ');
  if (!accessKeyId || !secretAccessKey) throw new Stop('Both keys are needed. Nothing was uploaded.');

  const s3 = new sdk.S3Client({
    region: 'auto', endpoint, credentials: { accessKeyId, secretAccessKey }, maxAttempts: 6,
    // The settings that uploaded 1.1.14: R2 needs no extra default checksums.
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
    // A connection that stalls for two minutes fails, and its part is retried.
    requestHandler: { connectionTimeout: 30_000, socketTimeout: 120_000 },
  });
  try {
    const existing = await stored(s3, sdk.HeadObjectCommand, key);
    if (existing?.size === size && existing.sha256 === sha256) {
      log('\nThis installer is already uploaded and verified. Nothing to do.');
    } else if (existing) {
      throw new Stop(`${BUCKET}/${key} already holds a different file (${existing.size} bytes, SHA-256 ${existing.sha256 ?? 'missing'}). Published files are never replaced: build a new version instead.`, 2);
    } else {
      log(`\nUploading ${amount(size)} in ${Math.ceil(size / PART_SIZE)} parts. Keep this window open.`);
      const upload = new sdk.Upload({
        client: s3, queueSize: 3, partSize: PART_SIZE, leavePartsOnError: false,
        params: {
          Bucket: BUCKET, Key: key, Body: fs.createReadStream(file),
          ContentType: name.endsWith('.dmg') ? 'application/x-apple-diskimage' : 'application/octet-stream',
          Metadata: { sha256 },
        },
      });
      const started = Date.now();
      let shown = 0;
      upload.on('httpUploadProgress', ({ loaded = 0 }) => {
        const now = Date.now();
        if (now - shown < 5000 && loaded < size) return;
        shown = now;
        const mbps = loaded * 8 / 1e6 / Math.max(1, (now - started) / 1000);
        const minutes = mbps > 0 ? Math.round((size - loaded) * 8 / 1e6 / mbps / 60) : null;
        const left = loaded >= size ? 'verifying' : minutes === null ? 'starting' : minutes < 1 ? 'under a minute left' : `about ${minutes} min left`;
        log(`  ${amount(loaded)} of ${amount(size)} (${Math.floor(loaded / size * 100)}%), ${mbps.toFixed(1)} Mbit/s, ${left}`);
      });
      await upload.done();
      const after = await stored(s3, sdk.HeadObjectCommand, key);
      if (after?.size !== size || after.sha256 !== sha256)
        throw new Stop(`Uploaded, but the stored copy does not match (${after?.size} bytes, SHA-256 ${after?.sha256}). Do not list it on the website.`);
      log(`\nUploaded and verified: ${BUCKET}/${key}, ${size} bytes, SHA-256 ${sha256}`);
    }
  } finally {
    s3.destroy();
  }

  if (link) {
    try {
      const response = await fetch(link, { method: 'HEAD', signal: AbortSignal.timeout(30_000) });
      const works = response.ok && response.headers.get('x-checksum-sha256') === sha256;
      log(works ? `The download link works: ${link}` : `The download link answered HTTP ${response.status}. Check it before listing the installer: ${link}`);
    } catch {
      log(`Could not reach ${link}. Check it before listing the installer.`);
    }
  }
  log('Next: list it in downloads-site/content/releases.json. Delete the R2 token in Cloudflare if you no longer need it.');
  return { key, size, sha256, link, uploaded: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const files = args.filter(arg => arg !== '--check');
  if (files.length > 1 || files.some(arg => arg.startsWith('-'))) {
    console.error('Usage: node scripts/publish-installer.mjs [installer] [--check]');
    process.exit(1);
  }
  try {
    await publish({ file: files[0], check: args.includes('--check') });
  } catch (error) {
    if (error instanceof Stop) console.error(`\n${error.message}`);
    else console.error(`\nThe upload failed (${error?.name ?? 'Error'}: ${error?.message ?? error}). Nothing is published until a run ends with "Uploaded and verified". Run the same command again to start over.`);
    process.exitCode = error instanceof Stop ? error.code : 1;
  }
}
