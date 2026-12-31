import { REMOTE_LIMITS } from '../../../shared/remote-control.js';
import type { RemoteAnswers, RemoteArea, RemoteCue, RemoteQuestion } from '../../../shared/remote-control.js';
import { partName } from '../../../shared/song-parts.js';
import type { CueSelection, Verse } from '../../../shared/worship.js';
import { ProductionError } from '../production-store.js';
import { BOOK_NAMES } from '../scripture-reference.js';
import type { WorshipLibrary } from '../worship-library.js';
import type { Deck } from './decks.js';
import type { RemoteVisitor } from './types.js';

type Answer = RemoteAnswers[RemoteQuestion['ask']];
type Search = RemoteAnswers['search'];
/** A search that waits for its turn. */
interface Waiting { asks: string; found: Promise<Search> }

/** Where each question makes sense. */
const AREAS: Record<Exclude<RemoteQuestion['ask'], 'versions'>, readonly RemoteArea[]> = {
  search: ['scripture', 'lyrics', 'notes', 'slides'], chapter: ['scripture'], recent: ['scripture', 'lyrics'], pinned: ['scripture'],
  song: ['lyrics'], groups: ['notes', 'slides'], slides: ['notes', 'slides'],
};
/** What one answer holds at most. A phone says when there is more, and a search finds the rest. The library
 * itself stops at 200 verses for a reference and 80 for words. */
const MOST = { choices: 8, songs: 30, found: 50, slides: 500, recent: 8, verses: 200, matches: 80 };

const gone = () => new ProductionError(404, 'That isn’t there any more. Choose another.');
const nothing = (): Search => ({ cues: [], choices: [], songs: [], slides: [], more: false });

/** What one search may cost a computer that is running a service. The rest of a long text is left out. */
function searchText(text: string) {
  const short = text.slice(0, REMOTE_LIMITS.search), next = [...short.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)][REMOTE_LIMITS.searchWords];
  return (next ? short.slice(0, next.index) : short).trim();
}

export function createAnswers(library: WorshipLibrary, deck: (channel: string) => Promise<Deck | undefined>) {
  const { db } = library;
  const installed = db.prepare('SELECT 1 FROM bible_versions WHERE id=?'), versions = db.prepare('SELECT id,name FROM bible_versions ORDER BY id');
  const chapterVerses = db.prepare('SELECT versionId,book,chapter,verse,endVerse,text FROM verses WHERE versionId=? AND book=? AND chapter=? ORDER BY verse');
  const beside = (way: '<' | '>', order: 'DESC' | 'ASC') => db.prepare(`SELECT book,chapter FROM verses WHERE versionId=? AND (book,chapter)${way}(?,?) ORDER BY book ${order},chapter ${order} LIMIT 1`);
  const earlier = beside('<', 'DESC'), later = beside('>', 'ASC');

  const verseCue = ({ versionId, book, chapter, verse, endVerse, text }: Omit<Verse, 'bookName' | 'endVerse'> & { endVerse?: number | null }): RemoteCue => ({
    title: `${BOOK_NAMES[book - 1]} ${chapter}:${verse}${endVerse ? `–${endVerse}` : ''}`, text,
    selection: { kind: 'scripture', versionId, book, chapter, verse, ...(endVerse && { endVerse }) } });
  /** Null when the passage, song or part is gone. */
  const cue = (selection: CueSelection): RemoteCue | null => { try { const { title, text, selection: actual } = library.cue(selection); return { title, text, selection: actual }; } catch { return null; } };

  function searchScripture(versionId: string, text: string): Search {
    const { verses, reference, resolution: { suggestions } } = library.searchScripture(versionId, text), cues = verses.map(verseCue);
    // A range someone typed is one passage. Its verses follow, for those who want only some of them.
    const range = reference?.chapter && reference.verse && reference.endVerse && reference.endVerse > reference.verse
      && cue({ kind: 'scripture', versionId, book: reference.book, chapter: reference.chapter, verse: reference.verse, endVerse: reference.endVerse });
    return { ...nothing(), cues: range && cues.length > 1 ? [range, ...cues] : cues, choices: suggestions.slice(0, MOST.choices).map(({ label }) => ({ label, text: label })),
      more: verses.length >= (reference ? MOST.verses : MOST.matches) || suggestions.length > MOST.choices };
  }
  function searchLyrics(text: string): Search {
    const hits = library.searchSongs(text);
    return { ...nothing(), more: hits.length > MOST.songs, songs: hits.slice(0, MOST.songs).map(({ song, match }) =>
      ({ id: song.id, title: song.title, line: match.kind === 'lyrics' ? match.excerpt : song.sections[0].text.split('\n')[0] })) };
  }
  function searchSlides({ groups }: Deck, text: string): Search {
    const words = text.toLocaleLowerCase().split(/\s+/);
    // The name of a note finds its slides too.
    const slides = groups.flatMap(group => group.rows.filter(row => {
      const all = `${group.title}\n${row.title}\n${row.text}`.toLocaleLowerCase();
      return !row.heading && words.every(word => all.includes(word));
    }).map(row => ({ ...row, group: group.id })));
    return { ...nothing(), slides: slides.slice(0, MOST.found), more: slides.length > MOST.found };
  }

  // One search at a time, for all phones together. Lumen does nothing else while one runs, so after it everything else
  // has as long: what someone does at the computer never waits for one search after another.
  const newest = new Map<string, Waiting>(); let turn: Promise<void> = Promise.resolve(), free = 0;
  function search(phone: string, asks: string, run: () => Search): Promise<Search> {
    const before = newest.get(phone);
    // The same once more, because the phone's connection moved. It believes the first answer that comes.
    if (before?.asks === asks) return before.found;
    turn = turn.then(() => new Promise(next => setTimeout(next, Math.max(0, free - performance.now()))));
    const mine: Waiting = { asks, found: turn.then(() => {
      // The same person typed on. Their older search has an answer nobody waits for.
      if (newest.get(phone) !== mine) return nothing();
      newest.delete(phone); const from = performance.now();
      try { return run(); } finally { const now = performance.now(); free = now + now - from; }
    }) };
    newest.set(phone, mine); return mine.found;
  }

  async function answer(visitor: RemoteVisitor, question: RemoteQuestion): Promise<Answer> {
    visitor.check();
    const allowed = (area: RemoteArea) => { if (!visitor.areas().has(area)) throw new ProductionError(403, 'This link doesn’t include this.'); };
    if (question.ask === 'versions') { allowed('scripture'); return versions.all() as RemoteAnswers['versions']; }
    const found = await deck(question.channel);
    if (!found) throw gone();
    allowed(found.area);
    if (!AREAS[question.ask].includes(found.area)) throw gone();
    const inVersion = (versionId: string) => { if (!installed.get(versionId)) throw new ProductionError(409, 'This Bible version isn’t on the computer. Choose another.'); return versionId; };
    switch (question.ask) {
      case 'search': {
        const text = searchText(question.text);
        return search(visitor.phone, JSON.stringify(question), () => !text ? nothing() : found.area === 'scripture' ? searchScripture(inVersion(question.versionId ?? library.workspace(found.id).versionId), text)
          : found.area === 'lyrics' ? searchLyrics(text) : searchSlides(found, text));
      }
      case 'chapter': {
        const versionId = inVersion(question.versionId), { book, chapter } = question, cues = (chapterVerses.all(versionId, book, chapter) as Verse[]).map(verseCue);
        if (!cues.length) throw new ProductionError(404, 'That chapter isn’t in this Bible version.');
        const next = (way: typeof earlier) => way.get(versionId, book, chapter) as { book: number; chapter: number } | undefined ?? null;
        return { title: `${BOOK_NAMES[book - 1]} ${chapter}`, cues, before: next(earlier), after: next(later) };
      }
      case 'recent': return library.workspace(found.id).recent.slice(0, MOST.recent).flatMap(selection => cue(selection) ?? []);
      case 'pinned': return library.scripturePins().map(({ reference, text, selection }) => ({ title: reference, text, selection }));
      case 'song': {
        const { id, title, sections } = library.song(question.song);
        return { id, title, sections: sections.map(({ id, label, text }, at) => ({ id, label: partName(label) || `Section ${at + 1}`, text })) };
      }
      case 'groups': return found.groups.map(({ id, title, count }) => ({ id, title, count }));
      case 'slides': {
        const group = found.groups.find(({ id }) => id === question.group);
        if (!group) throw gone();
        const { id, title, count, rows } = group;
        return { group: { id, title, count }, slides: rows.slice(0, MOST.slides), more: rows.length > MOST.slides };
      }
    }
  }
  /** Says why in words for the person. An error in here is never what they read. */
  return async (visitor: RemoteVisitor, question: RemoteQuestion): Promise<Answer> => {
    try { return await answer(visitor, question); }
    catch (error) {
      if (error instanceof ProductionError) throw error;
      console.error('[remote] a question:', error); throw new ProductionError(500, 'Something went wrong on the computer. Try again.');
    }
  };
}
