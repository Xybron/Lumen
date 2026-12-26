import test from 'node:test';
import assert from 'node:assert/strict';
import { createNotesEditorMemory, resolveSuspendedNote } from '../../frontend/src/lib/notes-editor-memory.js';
import type { Channel, Item, Playlist } from '../../frontend/src/types.js';

const note=(id:string,extra:Partial<Item>={}):Item=>({id,type:'notes',title:'Message',body:'',reference:'',durationMs:30000,...extra});
const channels:Channel[]=[
  {id:'notes',name:'Notes',kind:'notes',playlistId:'notes-deck',defaultMode:'manual'} as Channel,
  {id:'guest',name:'Guest notes',kind:'notes',playlistId:'guest-deck',defaultMode:'manual'} as Channel,
];
const playlists:Playlist[]=[
  {id:'notes-deck',name:'Notes',items:[note('sermon'),note('sermon-2',{notesSourceId:'sermon'}),{id:'welcome',type:'text',title:'Welcome',body:'',durationMs:1000} as Item]} as Playlist,
  {id:'guest-deck',name:'Guest notes',items:[note('guest-note')]} as Playlist,
];

test('each channel remembers its own open Notes editor until it is forgotten',()=>{
  const memory=createNotesEditorMemory();
  memory.remember('notes',{channelId:'notes',playlistId:'notes-deck',itemId:'sermon'});
  memory.remember('guest',{channelId:'guest',playlistId:'guest-deck',itemId:'guest-note'});
  assert.deepEqual(memory.peek('notes'),{channelId:'notes',playlistId:'notes-deck',itemId:'sermon'});
  assert.deepEqual(memory.peek('guest'),{channelId:'guest',playlistId:'guest-deck',itemId:'guest-note'});
  assert.equal(memory.peek('presentation'),undefined,'A channel that never had an editor open has nothing to reopen');
  // Peeking does not consume: every return to the channel reopens the editor.
  assert.ok(memory.peek('notes'));
  memory.forget('notes');
  assert.equal(memory.peek('notes'),undefined,'A deliberate close stays closed');
  assert.ok(memory.peek('guest'),'Closing one channel\'s editor leaves the others');
  memory.clear();
  assert.equal(memory.peek('guest'),undefined,'Signing out forgets every editor');
});

test('the latest editor opened from a channel replaces the earlier one',()=>{
  const memory=createNotesEditorMemory();
  memory.remember('notes',{channelId:'notes',playlistId:'notes-deck',itemId:'sermon'});
  memory.remember('notes',{channelId:'guest',playlistId:'guest-deck',itemId:'guest-note'});
  assert.deepEqual(memory.peek('notes'),{channelId:'guest',playlistId:'guest-deck',itemId:'guest-note'},'The library can open a note stored in another Notes channel');
});

test('remembered entries are copies the caller cannot change',()=>{
  const memory=createNotesEditorMemory(),editor={channelId:'notes',playlistId:'notes-deck',itemId:'sermon'};
  memory.remember('notes',editor);editor.itemId='changed';
  const peeked=memory.peek('notes')!;peeked.itemId='also-changed';
  assert.equal(memory.peek('notes')!.itemId,'sermon');
});

test('a remembered note reopens only while it still exists where it was',()=>{
  assert.equal(resolveSuspendedNote({channelId:'notes',playlistId:'notes-deck',itemId:'sermon'},channels,playlists)?.id,'sermon');
  assert.equal(resolveSuspendedNote({channelId:'guest',playlistId:'guest-deck',itemId:'guest-note'},channels,playlists)?.id,'guest-note');
  assert.equal(resolveSuspendedNote({channelId:'notes',playlistId:'notes-deck',itemId:'deleted'},channels,playlists),null,'A note deleted while away is not reopened');
  assert.equal(resolveSuspendedNote({channelId:'notes',playlistId:'notes-deck',itemId:'welcome'},channels,playlists),null,'Only Notes items open the Notes editor');
  assert.equal(resolveSuspendedNote({channelId:'notes',playlistId:'notes-deck',itemId:'sermon-2'},channels,playlists),null,'A generated follow-on slide is not a note of its own');
  assert.equal(resolveSuspendedNote({channelId:'removed',playlistId:'notes-deck',itemId:'sermon'},channels,playlists),null,'A removed channel does not reopen');
  assert.equal(resolveSuspendedNote({channelId:'notes',playlistId:'guest-deck',itemId:'guest-note'},channels,playlists),null,'A channel now pointing at another deck does not reopen');
});
