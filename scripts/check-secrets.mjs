// Fails when a tracked file is, or contains, a private key or live credential.
// Prints file names only, never the match.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const names = /(^|\/)\.env(?!\.example$)(\.[^/]+)?$|\.(pem|key|p8|p12|pfx|cer|certSigningRequest|mobileprovision|provisionprofile)$/i;
const contents = [
  /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----(?:\s|\\[nr])+(?:[A-Za-z0-9+/=\s]|\\[nr]){40}/, // a real key body, not a mention
  /"kty"\s*:\s*"(?:OKP|EC|RSA)"[^{}]*"d"\s*:\s*"[A-Za-z0-9_-]{40,}/, /"d"\s*:\s*"[A-Za-z0-9_-]{40,}"[^{}]*"kty"\s*:/, // private JWK
  /\bsb_secret_[A-Za-z0-9_-]{20,}/, /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/, /\bgh[pousr]_[A-Za-z0-9]{36}/, /\bAKIA[0-9A-Z]{16}\b/,
  /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/, // Telegram bot token
];
export const secretName = name => names.test(name);
const serviceToken = text => [...text.matchAll(/\beyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]{20,}/g)].some(([, claims]) => /"role"\s*:\s*"service_role"/.test(Buffer.from(claims, 'base64url').toString()));
export const secretText = text => contents.some(pattern => pattern.test(text)) || serviceToken(text);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
  const found = files.filter(name => {
    if (secretName(name)) return true;
    const file = path.join(root, name), stat = fs.lstatSync(file, { throwIfNoEntry: false });
    return !!stat?.isFile() && stat.size < 5_000_000 && secretText(fs.readFileSync(file, 'latin1'));
  });
  if (found.length) { console.error(`Remove these from Git and replace the credentials:\n${found.join('\n')}`); process.exit(1); }
  console.log(`No private keys or credentials in ${files.length} tracked files.`);
}
