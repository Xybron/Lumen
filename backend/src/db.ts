import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DATA_DIR } from './paths.js';
import { hashPassword, sessionKey, verifyPassword } from './pw.js';

// SQLite holds IDENTITY + OPS state only (users, sessions, roles, presence
// ownership). The deck content stays in content.json — this DB never touches it.
// It is the LOCAL authority: auth never depends on the VPS, so the station keeps
// working (login, role checks) even when the VPS is unreachable.

let db: Database.Database | null = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id           TEXT PRIMARY KEY,
  username     TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  pw_hash      TEXT NOT NULL,
  pw_salt      TEXT NOT NULL,
  is_admin     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL
);

-- A person's own photo, already cropped and made small. People without one get
-- a picture that is drawn from their username.
CREATE TABLE IF NOT EXISTS user_photos (
  user_id    TEXT PRIMARY KEY,
  image      BLOB NOT NULL,
  version    TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen  TEXT NOT NULL
);

-- Per-channel role grant; channel_id '*' means all channels.
CREATE TABLE IF NOT EXISTS role_grants (
  user_id    TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  role       TEXT NOT NULL,
  PRIMARY KEY (user_id, channel_id)
);

-- Soft-ownership snapshot for presence/takeover crash recovery (Step 6).
CREATE TABLE IF NOT EXISTS channel_ownership (
  channel_id TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  claimed_at TEXT NOT NULL,
  soft       INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS ops_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         TEXT NOT NULL,
  user_id    TEXT,
  channel_id TEXT,
  action     TEXT,
  detail     TEXT
);

-- Capture agents (pro SDI/HDMI/NDI inputs). Operational state, never in
-- content.json (it churns). The token is hashed like a user password.
CREATE TABLE IF NOT EXISTS capture_agents (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  token_salt TEXT NOT NULL,
  platform   TEXT,
  version    TEXT,
  created_at TEXT NOT NULL,
  last_seen  TEXT,
  status     TEXT NOT NULL DEFAULT 'offline'
);

CREATE TABLE IF NOT EXISTS capture_inputs (
  agent_id   TEXT NOT NULL,
  input_id   TEXT NOT NULL,
  label      TEXT,
  signal     TEXT,
  transport  TEXT,
  uri        TEXT,
  state      TEXT NOT NULL DEFAULT 'idle',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (agent_id, input_id)
);

-- RTMP egress targets. The stream_key is a SECRET and lives ONLY here (never in
-- content.json, which has a public GET). Joined to Content.destinations[] by id.
CREATE TABLE IF NOT EXISTS stream_targets (
  destination_id TEXT PRIMARY KEY,
  platform       TEXT NOT NULL,
  rtmp_url       TEXT NOT NULL,
  stream_key     TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

-- Phone/contributor uploads awaiting operator approval. The file sits in
-- media/incoming/ until approved (moved to media/<target_kind>/) or rejected.
CREATE TABLE IF NOT EXISTS media_staging (
  id          TEXT PRIMARY KEY,        -- stg_xxxxxx
  filename    TEXT NOT NULL,           -- on-disk name in media/incoming/
  orig_name   TEXT NOT NULL,
  mime        TEXT,
  size        INTEGER,
  target_kind TEXT NOT NULL,           -- 'backgrounds' | 'music'
  contributor TEXT,                    -- free-text name from the phone form
  thumbnail   TEXT,                    -- rel path if generated
  status      TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
  created_at  TEXT NOT NULL,
  decided_at  TEXT,
  decided_by  TEXT
);
`;

// Only this computer account may read accounts, sessions and stream keys. SQLite
// gives its -wal and -shm files the same permissions as the database itself.
// Best effort: some external drives have no permissions, and Windows uses the
// folder's own access list.
function restrictFile(file: string) {
  if (process.platform === 'win32') return;
  try { fs.closeSync(fs.openSync(file, 'a', 0o600)); } catch { /* Opening the database reports the real problem. */ }
  for (const suffix of ['', '-wal', '-shm']) try { fs.chmodSync(file + suffix, 0o600); } catch { /* Missing or unsupported. */ }
}

/** Sessions were stored as the browser sends them. Keep everyone signed in. */
function hashStoredSessions(instance: Database.Database) {
  const rows = instance.prepare("SELECT id FROM sessions WHERE substr(id, 1, 5) = 'sess_'").all() as Array<{ id: string }>;
  if (!rows.length) return;
  const update = instance.prepare('UPDATE sessions SET id = ? WHERE id = ?');
  instance.transaction(() => { for (const { id } of rows) update.run(sessionKey(id), id); })();
  instance.pragma('wal_checkpoint(TRUNCATE)');
}

const isLoopback = (host: string) => /^(localhost|\[?::1\]?|127(\.\d{1,3}){3})$/i.test(host);

/** `host` is the address the station listens on. */
export function initDb(host = process.env.HOST ?? '127.0.0.1'): Database.Database {
  const file = path.join(DATA_DIR, 'lumen.db');
  restrictFile(file);
  const instance = new Database(file);
  instance.pragma('journal_mode = WAL');
  instance.pragma('secure_delete = ON'); // Removed sessions and keys leave no readable copy.
  instance.exec(SCHEMA);
  if (!instance.prepare('SELECT version FROM schema_version LIMIT 1').get()) {
    instance.prepare('INSERT INTO schema_version (version) VALUES (1)').run();
  }
  hashStoredSessions(instance);
  db = instance;
  if (process.env.LUMEN_DISTRIBUTION !== '1') seedAdmin(isLoopback(host));
  return instance;
}

export function getDb(): Database.Database {
  if (!db) throw new Error('db not initialized — call initDb() first');
  return db;
}

// On a fresh DB, seed a local admin so the operator can log in immediately. A
// station other computers can reach gets a random password instead of a known one.
function seedAdmin(local: boolean) {
  const { c } = getDb().prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
  if (c > 0) {
    const admin = local ? undefined : getDb().prepare("SELECT pw_hash, pw_salt FROM users WHERE username = 'admin'").get() as { pw_hash: string; pw_salt: string } | undefined;
    if (admin && verifyPassword('admin', admin.pw_hash, admin.pw_salt))
      console.warn('\n  Lumen: other computers can reach this station and it still uses admin / admin.\n  Change that password now in Settings.\n');
    return;
  }
  const password = local ? 'admin' : randomBytes(9).toString('base64url');
  const { hash, salt } = hashPassword(password);
  getDb()
    .prepare(
      'INSERT INTO users (id, username, display_name, pw_hash, pw_salt, is_admin, created_at) VALUES (?,?,?,?,?,1,?)',
    )
    .run(`usr_${randomBytes(5).toString('hex')}`, 'admin', 'Administrator', hash, salt, new Date().toISOString());
  console.log('\n  ┌──────────────────────────────────────────────────┐');
  console.log(`  │  ${(local ? 'Lumen: seeded default admin account' : 'Lumen: created the first administrator').padEnd(48)}│`);
  console.log(`  │    ${`username: admin     password: ${password}`.padEnd(46)}│`);
  console.log(`  │  ${(local ? 'Change the password after first login.' : 'This is shown once. Change it after signing in.').padEnd(48)}│`);
  console.log('  └──────────────────────────────────────────────────┘\n');
}
