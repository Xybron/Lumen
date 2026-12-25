import test from 'node:test';
import assert from 'node:assert/strict';
import { WorshipLibrary } from '../src/worship-library.js';
import type { CueSelection } from '../../shared/worship.js';

// What phones do on a Scripture or Lyrics channel while someone works on the same one at the computer.
const verse = (number: number): CueSelection => ({ kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse: number });
function library() {
  const db = new WorshipLibrary(':memory:');
  db.importBible({ version: { id: 'KJV', name: 'King James Version', attribution: 'KJV' }, verses: [16, 17, 18, 19].map(number => ({ book: 43, chapter: 3, verse: number, text: `Verse ${number}` })) });
  return db;
}
const live = (db: WorshipLibrary, channel = 'scripture') => { const selection = db.workspace(channel).live?.selection; return selection?.kind === 'scripture' ? selection.verse : selection?.sectionId; };

test('an operator’s Send live goes through when only phones came first, and a step doesn’t skip', () => {
  const db = library(); try {
    db.command('scripture', 0, { type: 'take', selection: verse(16) });
    const seen = db.workspace('scripture').revision;
    db.command('scripture', seen, { type: 'step', direction: 1 }, true); db.command('scripture', seen + 1, { type: 'blank', value: true }, true);
    assert.throws(() => db.command('scripture', seen, { type: 'step', direction: 1 }), { status: 409 }, 'Two people pressed Next at once: one verse, not two.');
    const sent = db.command('scripture', seen, { type: 'take', selection: verse(19) });
    assert.deepEqual([live(db), sent.blanked, sent.revision], [19, false, seen + 3]);
    assert.throws(() => db.command('scripture', seen, { type: 'take', selection: verse(16) }), { status: 409 }, 'After another operator it is refused as before.');
    db.command('scripture', sent.revision, { type: 'take', selection: verse(17) }, true);
    assert.throws(() => db.command('scripture', seen, { type: 'blank', value: true }), { status: 409 }, 'Also with a phone on top.');
    assert.throws(() => db.command('scripture', sent.revision + 9, { type: 'blank', value: true }), { status: 409 });
    assert.throws(() => db.command('scripture', sent.revision, { type: 'take', selection: verse(16) }, true), { status: 409 }, 'A phone always says what it saw.');
    assert.equal(db.command('scripture', sent.revision, { type: 'blank', value: true }).live?.reference, db.cue(verse(17)).reference);
    assert.equal(db.command('lyrics', 0, { type: 'blank', value: true }).revision, 1, 'Channels don’t affect each other.');
  } finally { db.close(); }
});

test('Next from a part that was edited away says so instead of starting the song again', () => {
  const db = library(); try {
    const song = db.saveSong({ title: 'Grace', sections: ['v1', 'v2', 'v3'].map(id => ({ id, label: id, text: `Words of ${id}` })) });
    db.command('lyrics', 0, { type: 'take', selection: { kind: 'lyrics', songId: song.id, sectionId: 'v2' } });
    const before = db.songsStamp();
    db.saveSong({ ...song, sections: [song.sections[0], { ...song.sections[1], id: 'new' }, song.sections[2]] });
    assert.notEqual(db.songsStamp(), before);
    for (const direction of [1, -1] as const) assert.throws(() => db.command('lyrics', 1, { type: 'step', direction }), /was changed/);
    assert.equal(live(db, 'lyrics'), 'v2');
    db.command('lyrics', 1, { type: 'take', selection: { kind: 'lyrics', songId: song.id, sectionId: 'new' } });
    db.command('lyrics', 2, { type: 'step', direction: 1 }); assert.equal(live(db, 'lyrics'), 'v3');
    const stamp = db.songsStamp(); assert.equal(db.songsStamp(), stamp); db.saveSong({ title: 'Another', sections: [{ id: 'a', label: 'a', text: 'a' }] }); assert.notEqual(db.songsStamp(), stamp);
  } finally { db.close(); }
});
