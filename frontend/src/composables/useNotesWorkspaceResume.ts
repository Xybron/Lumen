import { useWorkspaceDraftCache } from './useWorkspaceDraftCache';

export interface NotesWorkspaceResume {
  itemId: string;
  playlistId: string;
  transcriptVisible: boolean;
  followTranscript: boolean;
  selectedPhraseIds: number[];
  phraseAnchorId: number | null;
  phraseRangeBase: number[] | null;
  transcriptAnchor: { id: number; offset: number } | null;
  mobilePane: 'write' | 'preview' | 'transcript';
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
  return { peek: cache.peek, save: cache.save, clear: cache.clear };
}
