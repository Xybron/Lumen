import { useWorkspaceDraftCache } from './useWorkspaceDraftCache';

export interface NotesWorkspaceResume {
  itemId: string;
  playlistId: string;
  followTranscript: boolean;
  selectedPhraseIds: number[];
  phraseAnchorId: number | null;
  phraseRangeBase: number[] | null;
  transcriptAnchor: { id: number; offset: number } | null;
  styleOpen: boolean;
  previewIndex: number;
  presentTarget: string;
  bodyCursor: number | null;
  bodySelection: { start: number; end: number; direction: 'forward' | 'backward' | 'none' } | null;
  focus: 'title' | 'body' | 'reference' | number | null;
  scroll: { workspace: number; writing: number; preview: number; transcript: number; body: number; bodyLeft: number };
}

/** Operator-only session state; no transcript text or live-output state. */
export function useNotesWorkspaceResume() {
  const cache = useWorkspaceDraftCache<NotesWorkspaceResume>('notes-workspace');
  return {
    peek(channelId: string, itemId?: string) { return itemId ? cache.peek(JSON.stringify([channelId,itemId])) ?? (cache.peek(channelId)?.itemId === itemId ? cache.peek(channelId) : undefined) : cache.peek(channelId); },
    save(channelId: string, value: NotesWorkspaceResume) { cache.save(JSON.stringify([channelId,value.itemId]),value); cache.save(channelId,value); },
    clear(channelId: string, itemId?: string) { if(itemId)cache.clear(JSON.stringify([channelId,itemId])); if(!itemId||cache.peek(channelId)?.itemId===itemId)cache.clear(channelId); },
  };
}
