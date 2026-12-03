import assert from 'node:assert/strict';
import { test } from 'node:test';
import { removeChannelsFromContent, restoreChannelsToContent } from '../../frontend/src/lib/channel-removal';
import { channelGroup } from '../../frontend/src/lib/channel-groups';
import type { Content } from '../../frontend/src/types';
test('group removal keeps shared playlists; Undo merges without reverting newer content or Program', () => {
  const draft = { channels: [
    { id:'a', kind:'notes', name:'Sermon', playlistId:'shared' },
    { id:'b', kind:'notes', name:'Guest', playlistId:'guest' },
    { id:'c', kind:'presentation', name:'Slides', playlistId:'shared' }],
    playlists:[{id:'shared',items:[{id:'one',body:'Kept'}]},{id:'guest',items:[{id:'two',body:'Guest'}]}],
    sources:[{id:'sa',kind:'channel',ref:'a'},{id:'sb',kind:'channel',ref:'b'},{id:'sc',kind:'channel',ref:'c'}],
    routes:[{id:'ra',sourceId:'sa',destinationId:'screen'},{id:'rb',sourceId:'sb',destinationId:'gone'}],
    destinations:[{id:'screen'},{id:'gone'}],program:{programSourceId:'sa',previewSourceId:'sb'},
  } as unknown as Content;
  const removed = removeChannelsFromContent(draft,['a','b']);
  assert.deepEqual(draft.channels.map(c=>c.id),['c']);
  assert.deepEqual(draft.playlists.map(c=>c.id),['shared']);
  assert.equal(draft.program.programSourceId,null);
  draft.playlists[0].items[0].body='Newer edit';
  draft.program.programSourceId='sc';draft.destinations=draft.destinations.filter(d=>d.id!=='gone');
  restoreChannelsToContent(draft,removed);
  assert.deepEqual(draft.channels.map(c=>c.id),['a','b','c']);
  assert.equal(draft.playlists[0].items[0].body,'Newer edit');
  assert.equal(draft.playlists[1].items[0].body,'Guest');
  assert.equal(draft.program.programSourceId,'sc');
  assert.deepEqual(draft.routes.map(r=>r.id),['ra']);
  assert.throws(()=>restoreChannelsToContent(draft,removed),/already exists/);
});
test('legacy slide channel kinds share the Presentation group',()=>{
  assert.equal(channelGroup('announcement'),'presentation');
  assert.equal(channelGroup('prayer'),'presentation');
  assert.equal(channelGroup('notes'),'notes');
});
test('Undo restores a shared backing playlist if its other channel was later removed',()=>{
  const draft={channels:[{id:'a',playlistId:'shared'},{id:'b',playlistId:'shared'}],playlists:[{id:'shared',items:[{id:'note',body:'Saved words'}]}],sources:[],routes:[],destinations:[],program:{programSourceId:null,previewSourceId:null}} as unknown as Content;
  const removed=removeChannelsFromContent(draft,['a']);
  removeChannelsFromContent(draft,['b']);
  assert.equal(draft.playlists.length,0);
  restoreChannelsToContent(draft,removed);
  assert.equal(draft.channels[0].playlistId,draft.playlists[0].id);
  assert.equal(draft.playlists[0].items[0].body,'Saved words');
});
