import test, { after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { testTempDir } from '../../scripts/test-temp.mjs';
import { identityCloud } from './helpers/identity-cloud.mjs';

const directory = await testTempDir('lumen-identity-sync-');
process.env.LUMEN_DATA_DIR = directory;
const { initDb, getDb } = await import('../src/db.js');
const { insertUser } = await import('../src/auth.js');
const { hashPasswordAsync } = await import('../src/pw.js');
const { WorkspaceSettingsStore } = await import('../src/workspace-settings.js');
const { normalizePhoto, photoOf, setPhoto } = await import('../src/people.js');
const { IdentitySync } = await import('../src/identity-sync.js');
initDb();
after(async () => { getDb().close(); await fs.rm(directory, { recursive: true, force: true }); });

const record = await hashPasswordAsync('not-used');
const solid = (background: string, size = 320, height = size) => sharp({ create: { width: size, height, channels: 3, background } });
const logo = async (color: string) => `data:image/png;base64,${(await solid(color, 60, 30).png().toBuffer()).toString('base64')}`;
const until = async (done: () => unknown, what: string) => { for (let i = 0; i < 300; i++) { if (await done()) return; await new Promise(next => setTimeout(next, 10)); } assert.fail(what); };

/** A computer of someone's, with its own folder and its own user. Restarting it keeps both. */
async function computer(t: TestContext, cloud: ReturnType<typeof identityCloud>, options: { owner: string; username?: string; name?: string; folder?: string; userId?: string; managed?: boolean }) {
  const folder = options.folder ?? await fs.mkdtemp(path.join(directory, 'computer-')), username = options.username ?? `ama.${randomUUID().slice(0, 8)}@example.test`;
  const userId = options.userId ?? insertUser(username, options.name ?? username.split('@')[0], record, true)!.id;
  const settings = new WorkspaceSettingsStore(folder, { schemaVersion: 1, id: '11111111-1111-4111-8111-111111111111', createdAt: '2026-01-01T00:00:00.000Z', mode: 'local' } as never);
  const here = { owner: options.owner, online: true, signedIn: true, activated: true, announced: { people: 0, status: 0 }, way: undefined as Promise<void> | undefined, gate: undefined as Promise<void> | undefined, lost: false, answer: undefined as unknown, asked: 0 };
  const sync = new IdentitySync({ directory: folder, settings, online: () => here.online,
    peopleChanged: () => { here.announced.people++; }, statusChanged: () => { here.announced.status++; },
    account: { managed: options.managed ?? true, identityOwner: () => here.signedIn ? { userId, accountId: here.owner, activated: here.activated } : null,
      async identityRequest(body) {
        here.asked++;
        if (!here.online) throw new TypeError('fetch failed');
        await here.way;
        const response = await cloud.handler(new Request('https://service.example/functions/v1/lumen-identity/sync', { method: 'POST', headers: { Authorization: `Bearer account:${here.owner}` }, body: JSON.stringify(body) }));
        await here.gate;
        if (here.lost) throw new TypeError('terminated');
        if (here.answer) return here.answer;
        const answer = await response.json();
        if (!response.ok) throw new Error(answer.error);
        return answer;
      } } });
  await sync.load(); t.after(() => sync.close());
  return { folder, userId, username, settings, sync, here,
    church: async () => (await settings.read()).workspace,
    async edit(change: Partial<{ name: string; location: string; logo: string }>) { const { workspace } = await settings.read(); return settings.update({ revision: workspace.revision, name: workspace.name, location: workspace.location, ...change }); },
    person: () => ({ ...getDb().prepare('SELECT display_name AS name FROM users WHERE id = ?').get(userId) as { name: string }, photo: photoOf(userId)?.image ?? null }),
    async rename(name: string) { getDb().prepare('UPDATE users SET display_name = ? WHERE id = ?').run(name, userId); await sync.edited('displayName'); },
    async photograph(color: string | null) { setPhoto(userId, color && await normalizePhoto(await solid(color, 500).jpeg().toBuffer())); await sync.edited('photo'); },
    saved: async () => JSON.parse(await fs.readFile(path.join(folder, 'identity-sync.json'), 'utf8')) };
}
const owned = () => { const owner = randomUUID(); return { owner, cloud: identityCloud({ owner, workspace: { id: randomUUID(), name: 'Grace Chapel', location: 'Accra' } }) }; };

test('a church and a person that are set up on one computer are complete on the next one', async t => {
  const { owner, cloud } = owned(), first = await computer(t, cloud, { owner, name: 'Ama Mensah' }), photo = await normalizePhoto(await solid('#884422', 500).jpeg().toBuffer());
  // From before Lumen kept anything online: nobody noted when these were chosen.
  setPhoto(first.userId, photo);
  const chosen = await logo('#224488'); await first.settings.adopt(() => ({ name: 'Grace Chapel East Legon', location: 'Accra', logo: chosen }));
  assert.equal(first.sync.status(), 'waiting');
  await first.sync.sync();
  assert.equal(first.sync.status(), 'account'); assert.equal(cloud.workspace.name, 'Grace Chapel East Legon'); assert.equal(cloud.person.name, 'Ama Mensah'); assert.deepEqual(cloud.person.photo, photo);
  assert.equal((await first.church()).revision, 1, 'nothing here was written again');

  const second = await computer(t, cloud, { owner });
  await second.sync.sync();
  const church = await second.church(), person = second.person();
  assert.deepEqual([church.name, church.location, church.logo], ['Grace Chapel East Legon', 'Accra', (await first.church()).logo]);
  assert.deepEqual([person.name, person.photo], ['Ama Mensah', photo]); assert.equal(second.here.announced.people, 1);
  const { sent } = cloud.requests.at(-1)!;
  assert.deepEqual([sent.church, sent.person], [{}, {}], 'a new computer offers nothing: not its placeholder, nor the name it made up from an email');

  await second.sync.sync();
  assert.deepEqual(Object.keys(cloud.requests.at(-1)!.sent.have).sort(), ['logo', 'photo'], 'pictures it has are not sent to it again');
  assert.equal((await second.church()).revision, 1); assert.equal(second.here.announced.people, 1);
});

test('a computer from before counts only once the church uses it again', async t => {
  const { owner, cloud } = owned(), old = await computer(t, cloud, { owner, name: 'Ama' }), current = await computer(t, cloud, { owner, name: 'Ama Mensah' });
  const only = await logo('#666666'); await old.settings.adopt(() => ({ name: 'Our old name', location: 'Our old place', logo: only }));
  await current.settings.adopt(() => ({ name: 'Our name today', location: 'Accra' }));
  // Someone signs in on the old one first, while the church still uses the other one.
  old.here.activated = false; await old.sync.sync();
  assert.deepEqual([cloud.workspace.name, cloud.workspace.location, cloud.church.logo, cloud.person.name], ['Grace Chapel', 'Accra', null, null], 'it only asks');
  assert.equal((await old.church()).name, 'Grace Chapel');
  await current.sync.sync(); await old.sync.sync();
  assert.deepEqual([cloud.workspace.name, (await old.church()).name, old.person().name], ['Our name today', 'Our name today', 'Ama Mensah']);
  // Now the church moves there, while an answer is still on its way. Its logo is the only one there is.
  let open!: () => void; old.here.gate = new Promise(done => { open = done; });
  const asking = old.sync.sync(); old.here.activated = true; assert.notEqual(old.sync.status(), 'account', 'its own details are not in the account yet');
  old.here.gate = undefined; open(); await asking; await current.sync.sync();
  assert.equal(old.sync.status(), 'account'); assert.ok(cloud.church.logo); assert.equal((await current.church()).logo, (await old.church()).logo);
  assert.deepEqual([(await old.church()).name, (await old.church()).location, old.person().name], ['Our name today', 'Accra', 'Ama Mensah']);
});

test('a change made without internet works at once, survives a restart and is sent when the internet is back', async t => {
  const { owner, cloud } = owned(), first = await computer(t, cloud, { owner }), second = await computer(t, cloud, { owner });
  await first.sync.sync(); await second.sync.sync();
  first.here.online = false;
  await first.edit({ name: 'Grace Chapel Tema', logo: await logo('#117733') }); await first.photograph('#aa3355');
  assert.deepEqual(Object.keys((await first.saved()).changed).sort(), ['logo', 'name', 'photo'], 'noted on disk before the change is confirmed');
  const asked = first.here.asked;
  await until(() => first.sync.status() === 'waiting', 'it waits');
  assert.equal(first.here.asked, asked, 'nothing is tried without internet'); assert.equal((await first.church()).name, 'Grace Chapel Tema');
  await first.sync.close();

  const restarted = await computer(t, cloud, { owner, ...first });
  assert.deepEqual([...restarted.sync.unsent()].sort(), ['logo', 'name', 'photo']);
  restarted.sync.wake(); assert.equal(restarted.sync.status(), 'saving');
  await until(() => restarted.sync.status() === 'account', 'it is sent'); assert.equal(cloud.workspace.name, 'Grace Chapel Tema');
  await until(async () => !Object.keys((await restarted.saved()).changed).length, 'and no longer noted as unsent');
  await second.sync.sync();
  assert.equal((await second.church()).name, 'Grace Chapel Tema'); assert.equal((await second.church()).logo, (await restarted.church()).logo); assert.deepEqual(second.person().photo, restarted.person().photo);
});

test('a change is noted even when another program holds the file for a moment', async t => {
  const { owner, cloud } = owned(), first = await computer(t, cloud, { owner });
  await first.edit({ name: 'Before' }); await first.sync.sync(); first.here.online = false;
  // Nothing can be put in the place of a folder that isn't empty.
  const note = path.join(first.folder, 'identity-sync.json'), kept = await fs.readFile(note);
  await fs.rm(note); await fs.mkdir(path.join(note, 'held'), { recursive: true });
  setTimeout(() => { void fs.rm(note, { recursive: true }).then(() => fs.writeFile(note, kept, { flag: 'wx' })).catch(() => {}); }, 60);
  await first.edit({ name: 'After' }); await first.sync.close();
  const restarted = await computer(t, cloud, { owner, ...first });
  assert.deepEqual([...restarted.sync.unsent()], ['name']); await restarted.sync.sync();
  assert.deepEqual([(await restarted.church()).name, cloud.workspace.name], ['After', 'After']);
});

test('of two changes the newest wins, also when the older one arrives last', async t => {
  const { owner, cloud } = owned(), first = await computer(t, cloud, { owner }), second = await computer(t, cloud, { owner });
  await first.sync.sync(); await second.sync.sync();
  first.here.online = false; await first.edit({ name: 'Older', location: 'Kumasi' });
  await new Promise(next => setTimeout(next, 15));
  await second.edit({ name: 'Newer' }); await second.sync.sync();
  first.here.online = true; await first.sync.sync();
  assert.deepEqual([(await first.church()).name, (await first.church()).location], ['Newer', 'Kumasi'], 'each detail for itself');
  await second.sync.sync(); assert.equal((await second.church()).location, 'Kumasi'); assert.equal(first.sync.unsent().size, 0);
});

test('a change made while the account answers is kept, and sent right after', async t => {
  const { owner, cloud } = owned(), first = await computer(t, cloud, { owner });
  await first.sync.sync();
  let open!: () => void; first.here.gate = new Promise(done => { open = done; });
  await first.edit({ name: 'One' }); const sending = first.sync.sync();
  await until(() => cloud.workspace.name === 'One', 'the first is on its way');
  await first.edit({ name: 'Two' }); await first.rename('Kofi'); first.here.gate = undefined; open(); await sending;
  assert.equal((await first.church()).name, 'Two'); assert.equal(first.person().name, 'Kofi');
  assert.equal(cloud.workspace.name, 'Two'); assert.equal(cloud.person.name, 'Kofi'); assert.equal(first.sync.status(), 'account');
});

test('a correction wins over what it corrects, however long that one was on its way', async t => {
  t.mock.method(console, 'warn', () => {});
  const { owner, cloud } = owned(), pause = (ms: number) => new Promise(next => setTimeout(next, ms));
  for (const lost of [false, true]) {
    const first = await computer(t, cloud, { owner }); await first.sync.sync();
    let arrive!: () => void; first.here.way = new Promise(done => { arrive = done; }); first.here.lost = lost;
    await first.edit({ name: 'Grace Chapl', logo: await logo('#cc2233') }); const sending = first.sync.sync();
    await pause(20); await first.edit({ name: 'Grace Chapel', logo: '' });
    // The account dates a change by when it arrives, and a big picture takes its time.
    await pause(80); first.here.way = undefined; arrive(); await sending;
    assert.equal(first.sync.status(), lost ? 'waiting' : 'account');
    // Lumen may be closed before the answer is there.
    await first.sync.close(); const again = await computer(t, cloud, { owner, ...first }); await again.sync.sync();
    assert.deepEqual([(await again.church()).name, (await again.church()).logo], ['Grace Chapel', ''], lost ? 'the first answer was lost' : 'the first was answered');
    assert.deepEqual([cloud.workspace.name, cloud.church.logo, again.sync.status()], ['Grace Chapel', null, 'account']);
  }
});

test('what is saved here is sent by itself, and a removed picture is gone everywhere', async t => {
  const { owner, cloud } = owned(), first = await computer(t, cloud, { owner }), second = await computer(t, cloud, { owner });
  await first.sync.sync(); await first.edit({ logo: await logo('#334455') }); await first.photograph('#abcdef');
  assert.equal(first.sync.status(), 'saving');
  await until(() => cloud.church.logo && cloud.person.photo && first.sync.status() === 'account', 'both are sent');
  await second.sync.sync(); assert.ok((await second.church()).logo); assert.ok(second.person().photo);
  await second.edit({ logo: '' }); await second.photograph(null); await second.sync.sync(); await first.sync.sync();
  assert.equal((await first.church()).logo, ''); assert.equal(first.person().photo, null);
});

test('without the service, or with an answer that makes no sense, this computer simply goes on', async t => {
  t.mock.method(console, 'warn', () => {});
  const { owner, cloud } = owned(), first = await computer(t, cloud, { owner });
  await first.edit({ name: 'Grace', logo: await logo('#223344') });
  const before = await first.church();
  for (const answer of [{ ok: true }, { workspaceId: 'x', church: null, person: {} }, { workspaceId: cloud.workspace.id, church: { name: '', location: '' }, person: {} }, '<html>']) {
    first.here.answer = answer; await first.sync.sync();
    assert.equal(first.sync.status(), 'waiting'); assert.deepEqual(await first.church(), before); assert.deepEqual([...first.sync.unsent()].sort(), ['logo', 'name']);
  }
  first.here.answer = undefined; first.here.signedIn = false; const asked = first.here.asked;
  await first.sync.sync(); assert.equal(first.here.asked, asked, 'nobody is asked without a proof');
  first.here.signedIn = true; await first.sync.sync(); assert.equal(cloud.workspace.name, 'Grace');
  // A photo that Lumen didn't make is made into one.
  cloud.person.photo = await solid('#123456', 640, 480).webp().toBuffer(); cloud.at['person.photo'] = Date.now();
  await first.sync.sync(); assert.deepEqual((({ format, width, height }) => ({ format, width, height }))(await sharp(first.person().photo!).metadata()), { format: 'webp', width: 320, height: 320 });
  await fs.writeFile(path.join(first.folder, 'identity-sync.json'), '{'); const again = await computer(t, cloud, { owner, ...first });
  await again.sync.sync(); assert.equal(again.sync.status(), 'account', 'a damaged note is made anew'); assert.equal((await again.church()).name, 'Grace');
});

test('another account gets nothing of the one before, and a station without an account keeps to itself', async t => {
  const { owner, cloud } = owned(), first = await computer(t, cloud, { owner });
  await first.edit({ name: 'Grace', logo: await logo('#998877') }); await first.photograph('#654321'); await first.sync.sync();
  first.here.online = false; await first.edit({ location: 'Unsent' }); await first.photograph('#111111'); first.here.online = true;
  const next = owned(); const moved = await computer(t, next.cloud, { owner: next.owner, folder: first.folder });
  await moved.sync.sync(); const { sent } = next.cloud.requests[0];
  assert.deepEqual([sent.church, sent.person, sent.workspaceId], [{}, {}, undefined]);

  const alone = await computer(t, cloud, { owner, managed: false }); await alone.edit({ name: 'Local' }); await alone.photograph('#222222'); alone.sync.wake(); await alone.sync.sync();
  assert.equal(alone.sync.status(), 'computer'); assert.equal(alone.here.asked, 0); await assert.rejects(alone.saved(), { code: 'ENOENT' });
});
