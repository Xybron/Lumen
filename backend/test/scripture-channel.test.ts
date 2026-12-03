import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptureChannelChangeError, notesChannelChangeError } from '../src/scripture-channel.js';
import { ensureChannels } from '../src/migrate-content.js';

test('Scripture accepts its first channel and preserves that identity on subsequent edits', () => {
  const scripture = { id: 'existing-scripture', kind: 'scripture' };
  const other = { id: 'notes', kind: 'notes' };
  assert.equal(scriptureChannelChangeError([], [scripture]), null);
  assert.equal(scriptureChannelChangeError([scripture], [other, scripture]), null);
  assert(scriptureChannelChangeError([scripture], [scripture, { ...scripture, id: 'copy' }]));
  assert(scriptureChannelChangeError([], [scripture, { ...scripture, id: 'copy' }]));
  assert(scriptureChannelChangeError([scripture], [other]));
  assert(scriptureChannelChangeError([scripture], [{ ...scripture, id: 'replacement' }]));
});

test('legacy Scripture names normalize without mutating, deleting or rekeying saved work', () => {
  const original = { channels: [
    { id: 'bible', kind: 'scripture', name: 'Untitled Scripture channel', playlistId: 'bible-list', worship: { versionId: 'KJV' } },
    { id: 'legacy', kind: 'scripture', name: 'Legacy Scripture', playlistId: 'legacy-list' },
  ], playlists: [{ id: 'bible-list', name: 'Saved list' }] };
  const snapshot = JSON.stringify(original), normalized = ensureChannels(original);
  assert.equal(JSON.stringify(original), snapshot);
  assert.deepEqual(normalized.channels.map(channel => channel.id), ['bible', 'legacy']);
  assert(normalized.channels.every(channel => channel.name === 'Scripture'));
  assert.deepEqual(normalized.channels[0].worship, { versionId: 'KJV' });
  assert.equal(scriptureChannelChangeError(original.channels, normalized.channels), null);
});

test('Notes accepts its first channel, blocks new instances and preserves all legacy identities',()=>{
  const first={id:'first',kind:'notes'},legacy={id:'legacy',kind:'notes'};
  assert.equal(notesChannelChangeError([],[first]),null);
  assert(notesChannelChangeError([],[first,legacy]));
  assert(notesChannelChangeError([first],[first,legacy]));
  assert.equal(notesChannelChangeError([first,legacy],[legacy,first]),null);
  assert(notesChannelChangeError([first,legacy],[first]));
  assert(notesChannelChangeError([first],[{...first,kind:'presentation'}]));
  assert(notesChannelChangeError([first],[{...first,id:'replacement'}]));
});
