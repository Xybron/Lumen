import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { LocalListener } from '../src/local-listener.js';
import type { RecapContent } from '../../shared/recap.js';
import { defaultRecapDesign } from '../../shared/recap.js';
import { testTempDir } from '../../scripts/test-temp.mjs';

// Server modules resolve the data folder when they load, so this file imports
// them only after pointing LUMEN_DATA_DIR at a temporary folder, and checks it.

const recap: RecapContent = {
  title: 'Walking in Dominion: Exercising God\'s Authority in Our Lives', preacher: 'Rev. Dr Isaac Quaye', mainScripture: 'Genesis 1:26; Psalm 145', serviceDate: '2026-12-13',
  sections: [
    { kind: 'summary', heading: 'Summary', paragraphs: ['The sermon focused on dominion. Christians have been restored to dominion through Jesus Christ.'], points: [] },
    { kind: 'lesson', heading: 'Lesson 1: Understanding Dominion', paragraphs: ['Dominion was given to man at creation in Genesis 1:26. It is authority over creation.'], points: ['Dominion is supreme authority and control.', 'It comes from God.'] },
    { kind: 'lesson', heading: 'Lesson 2: Restoration Through Christ', paragraphs: ['What was lost in Eden is restored in Christ, as Psalm 145 praises His kingdom.'], points: ['A long first point that runs well past the ten word limit for a key statement on a card.'] },
    { kind: 'references', heading: 'Bible References Mentioned', paragraphs: ['Genesis 1:26 - God gave man dominion.', 'Psalm 145 - His kingdom is everlasting.', 'Numbers 13 - The spies feared giants.'], points: [] },
    { kind: 'application', heading: 'Practical Application', paragraphs: [], points: ['Overcome fear by cultivating courage and faith.', 'Speak God’s word over your life daily.', 'Renew your mind.', 'A fourth action.'] },
    { kind: 'closing', heading: 'Closing Reminder', paragraphs: ['Remember that dominion is a divine authority restored through Christ. Walk in it.'], points: [] },
  ],
  reviewNotes: [],
};

test('the Social route drafts when AI fails, writes with AI when it can, and keeps the set\'s edits', async t => {
  const directory = await testTempDir('lumen-social-route-'); process.env.LUMEN_DATA_DIR = directory;
  const { DATA_DIR, CONTENT_FILE } = await import('../src/paths.js');
  assert.equal(DATA_DIR, path.resolve(directory), 'the test must never write to the real data folder');
  const { initDb } = await import('../src/db.js'), identity = initDb(); const { login } = await import('../src/auth.js');
  const admin = { Cookie: `lumen_session=${login('admin', 'admin')!.sessionId}`, 'content-type': 'application/json' };
  await fs.writeFile(CONTENT_FILE, JSON.stringify({ version: 2, channels: [{ id: 'channel', kind: 'notes', playlistId: 'deck' }], playlists: [{ id: 'deck', items: [{ id: 'note', type: 'notes', title: 'Faith', body: 'Published words', layout: 'statement' }] }] }));
  let socialCalls = 0, socialWorks = false;
  const answer = { title: 'Walk in *dominion*', hook: 'Authority restored.', keys: [{ statement: 'You have *authority*', line: 'God gave it.', refs: ['Romans 8:28'] }, { statement: 'Christ *restored* it', line: 'In Him.', refs: ['Psalm 145'] }], week: { statement: 'Live it *out*', actions: ['Pray daily', 'Speak the word', 'Walk boldly'], refs: ['Genesis 1:26'] }, caption: 'Watch the full message.', hashtags: ['#Dominion'] };
  const { createNotes } = await import('../src/notes.js');
  const notes = createNotes({ listener: {} as LocalListener, otherListeningActive: () => false, recapOptions: { key: async () => 'synthetic', fetch: async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.response_format.json_schema.name === 'sermon_recap') return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(recap) } }] });
    socialCalls++;
    return socialWorks ? Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }] }) : new Response('busy', { status: 429 });
  } } });
  const app = express(); app.use(express.json()); app.use('/api', notes.router); const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); notes.close(); identity.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/notes/channels/channel/items/note`;
  const created = (await (await fetch(`${url}/recap/generate`, { method: 'POST', headers: admin, body: JSON.stringify({ revision: 0, source: 'pasted', text: 'A synthetic sermon transcript about dominion that is long enough to recap.' }) })).json()).recap;
  assert.equal(created.social, undefined);
  const write = (revision: number, mode?: 'ai' | 'draft') => fetch(`${url}/recap/social?set=${created.id}`, { method: 'POST', headers: admin, body: JSON.stringify({ revision, ...(mode ? { mode } : {}) }) });
  assert.equal((await write(created.revision + 5)).status, 409);
  assert.equal((await fetch(`${url}/recap/export`, { method: 'POST', headers: admin, body: JSON.stringify({ revision: created.revision, format: 'social' }) })).status, 409);
  const drafted = await write(created.revision); assert.equal(drafted.status, 200);
  const first = await drafted.json(); assert.equal(socialCalls, 1); assert.match(first.notice, /drafted from your recap/);
  assert.equal(first.recap.social.origin, 'draft'); assert.equal(first.recap.revision, created.revision + 1); assert.deepEqual(first.recap.content, created.content);
  socialWorks = true;
  const written = await (await write(first.recap.revision)).json(); assert.equal(socialCalls, 2); assert.equal(written.notice, undefined);
  assert.equal(written.recap.social.scriptures.refs[0], 'Genesis 1:26 — God gave man dominion');
  assert.equal(written.recap.social.origin, 'ai'); assert.deepEqual(written.recap.social.keys[0].refs, []); assert.deepEqual(written.recap.social.keys[1].refs, ['Psalm 145']);
  // Edits to the cards save with the set, and a new draft keeps the edited call to action.
  const edited = { ...written.recap.social, cta: { title: 'Watch on YouTube', detail: 'Grace Chapel' }, keys: [{ ...written.recap.social.keys[0], statement: 'Edited *point*' }] };
  const saved = await fetch(`${url}/recap?set=${created.id}`, { method: 'PUT', headers: admin, body: JSON.stringify({ revision: written.recap.revision, content: created.content, design: { ...created.design, theme: 'groove', background: 'lagoon', socialShape: 'story' }, social: { ...edited, scriptures: { title: 'Read *these*', refs: ['Psalm 145 — Everlasting'] } } }) });
  assert.equal(saved.status, 200); const savedRecap = (await saved.json()).recap;
  assert.equal(savedRecap.social.keys[0].statement, 'Edited *point*'); assert.equal(savedRecap.design.socialShape, 'story'); assert.equal(savedRecap.design.background, 'lagoon');
  assert.deepEqual(savedRecap.social.scriptures, { title: 'Read *these*', refs: ['Psalm 145 — Everlasting'] });
  for (const change of [{ design: { ...created.design, theme: 'unknown' }, social: edited }, { design: { ...created.design, background: '../secret' }, social: edited }, { design: created.design, social: { ...edited, scriptures: { title: '', refs: Array(25).fill('Psalm 1') } } }, { design: created.design, social: { ...edited, keys: Array(4).fill(edited.keys[0]) } }]) assert.equal((await fetch(`${url}/recap?set=${created.id}`, { method: 'PUT', headers: admin, body: JSON.stringify({ revision: savedRecap.revision, content: created.content, ...change }) })).status, 422);
  const keep = await fetch(`${url}/recap?set=${created.id}`, { method: 'PUT', headers: admin, body: JSON.stringify({ revision: savedRecap.revision, content: { ...created.content, title: 'Retitled' }, design: defaultRecapDesign }) });
  assert.equal((await keep.json()).recap.social.keys[0].statement, 'Edited *point*', 'a save without the Social set keeps it');
  const bad = await fetch(`${url}/recap?set=${created.id}`, { method: 'PUT', headers: admin, body: JSON.stringify({ revision: savedRecap.revision + 1, content: created.content, design: defaultRecapDesign, social: { ...edited, hashtags: ['not a tag'] } }) });
  assert.equal(bad.status, 422);
  const redraft = await (await write(savedRecap.revision + 1, 'draft')).json(); assert.equal(socialCalls, 2);
  assert.equal(redraft.recap.social.origin, 'draft'); assert.deepEqual(redraft.recap.social.cta, { title: 'Watch on YouTube', detail: 'Grace Chapel' });
  assert.equal(redraft.recap.content.title, 'Retitled');
  const rewritten = await (await write(redraft.recap.revision)).json(); assert.equal(socialCalls, 3); assert.equal(rewritten.recap.social.origin, 'ai');
  for (const answer of [redraft, rewritten]) assert.deepEqual(answer.recap.social.scriptures, { title: 'Read *these*', refs: ['Psalm 145 — Everlasting'] }, 'writing the set again keeps an edited Scriptures page');
});
