import type { CueSelection, ListeningSuggestion } from '../../../../shared/worship';

/** The same passage in the same Bible version. */
export function sameScripture(a: CueSelection | null | undefined, b: CueSelection | null | undefined): boolean {
  if (a?.kind !== 'scripture' || b?.kind !== 'scripture') return false;
  return a.versionId === b.versionId
    && a.book === b.book
    && a.chapter === b.chapter
    && a.verse === b.verse
    && (a.endVerse ?? a.verse) === (b.endVerse ?? b.verse);
}

/** What both lists of heard passages know about the channel they belong to. */
export interface HeardMatchContext {
  items: ListeningSuggestion[];
  prepared?: CueSelection | null;
  live?: CueSelection | null;
  liveBlanked?: boolean;
  canOperate: boolean;
  sending: boolean;
  versionId?: string;
}

export const isPreparedMatch = (context: HeardMatchContext, item: ListeningSuggestion) => sameScripture(context.prepared, item.cue.selection);
export const isLiveMatch = (context: HeardMatchContext, item: ListeningSuggestion) => !context.liveBlanked && sameScripture(context.live, item.cue.selection);
export const canSendMatch = (context: HeardMatchContext, item: ListeningSuggestion) => context.canOperate && !context.sending
  && item.cue.selection.kind === 'scripture' && (!context.versionId || item.cue.selection.versionId === context.versionId);

/** The last words heard, cut at a word so the newest speech always shows. */
export function heardTail(transcript: string, limit: number): string {
  const clean = transcript.replace(/\s+/g, ' ').trim();
  if (clean.length <= limit) return clean;
  const tail = clean.slice(-(limit - 4));
  return `…${tail.replace(/^\S*\s+/, '').trimStart() || tail.trimStart()}`;
}
