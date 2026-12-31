export interface BibleVersion {
  id: string; name: string; language: string; attribution: string; verseCount: number; installed: boolean;
}
export interface Verse { versionId: string; book: number; bookName: string; chapter: number; verse: number; endVerse?: number; text: string }
export interface ScriptureSearchReference { book: number; chapter?: number; verse?: number; endVerse?: number; complete: boolean }
export interface ScriptureSearchChoice { reference: ScriptureSearchReference; label: string; match: 'exact' | 'prefix' | 'corrected' }
export interface ScriptureSearchResult {
  verses: Verse[];
  reference: ScriptureSearchReference | null;
  resolution: {
    kind: 'reference' | 'ambiguous' | 'text' | 'invalid';
    label: string | null;
    match: 'exact' | 'prefix' | 'corrected' | 'ambiguous' | null;
    suggestions: ScriptureSearchChoice[];
  };
  keywordMode: 'keywords' | 'relaxed' | null;
  ignoredWords: string[];
}
export interface ScriptureSelection { kind: 'scripture'; versionId: string; book: number; chapter: number; verse: number; endVerse?: number }
export interface LyricSelection { kind: 'lyrics'; songId: string; sectionId: string }
export type CueSelection = ScriptureSelection | LyricSelection;
export interface SongSection { id: string; label: string; text: string }
export interface Song { id: string; revision: number; title: string; author: string; copyright: string; sections: SongSection[];
  /** For Lumen up to 1.1.36, which asks each song. Now a scene's Lyrics design decides whether names are on screen. */
  showSectionLabels?: boolean; updatedAt: string }
export interface LyricsSearchHit {
  song: Song;
  /** highlights are [start, end) offsets of matched words within excerpt.
   * partial marks a close match where a typed word was not found. */
  match: { kind: 'title' | 'lyrics'; sectionId: string | null; excerpt: string; corrected: boolean; partial?: boolean; highlights?: [number, number][] };
}
export interface LiveCue { selection: CueSelection; title: string; text: string; reference: string; attribution: string; takenAt: string }
export interface WorshipTheme { background: string; color: string; size: 'sm' | 'md' | 'lg' | 'xl' | '2xl'; align: 'left' | 'center' | 'right' }
export interface WorshipWorkspace {
  channelId: string; revision: number; versionId: string; setlist: string[]; recent: CueSelection[];
  live: LiveCue | null; blanked: boolean; theme: WorshipTheme;
}
export type WorshipCommand =
  | { type: 'take'; selection: CueSelection }
  | { type: 'step'; direction: 1 | -1 }
  | { type: 'blank'; value: boolean }
  | { type: 'version'; versionId: string }
  | { type: 'setlist'; songIds: string[] }
  | { type: 'theme'; theme: WorshipTheme };
export interface ListeningModelProfile {
  id: string; label: string; description: string; installed: boolean; downloadMiB: number; multilingual: boolean;
}
export interface ListeningStatus {
  assemblyai?: {available:boolean;model:string;reason?:string};
  state: 'unavailable' | 'stopped' | 'starting' | 'ready' | 'error'; model: string; error?: string; local: true;
  modelId: string; profiles: ListeningModelProfile[]; decoding: 'beam-search';
  speechDetection?: 'neural' | 'energy';
}
export interface ListeningSession {
  provider?: 'local' | 'assemblyai';
  followReading?: boolean;
  id: string; channelId: string; mode: 'assisted' | 'automatic'; language: string; commands: boolean; expiresAt: number;
}
export type ListeningDecision = 'listening' | 'prepared' | 'sent-live' | 'already-live' | 'partial' | 'review' | 'conflict' | 'unavailable' | 'cooldown' | 'stale';
/** Decoder diagnostics, not a calibrated probability that the words are correct. */
export interface ListeningRecognition {
  status: 'clear' | 'uncertain' | 'no-speech' | 'unavailable'; reason: string;
  avgLogprob: number | null; noSpeechProbability: number | null;
  rejectedSegments: number; totalSegments: number;
}
export type ListeningSuggestionKind = 'reference' | 'quote' | 'cross-version' | 'paraphrase' | 'context';
export interface ListeningSuggestion {
  cue: LiveCue;
  kind: ListeningSuggestionKind;
  label: string;
  score: number;
  matchedSnippet?: string;
}
export interface ListeningResult {
  transcript: string; elapsedMs: number; candidate: LiveCue | null; match: 'reference' | 'phrase' | 'lyrics' | 'command' | 'none';
  score: number; switched: boolean; reason: string; workspace: WorshipWorkspace;
  decision: ListeningDecision;
  followAction?: 'reading' | 'command';
  quoteAmbiguous?: boolean;
  suggestedQuery?: string;
  suggestions?: ListeningSuggestion[];
  recognition?: ListeningRecognition;
}

export interface ScripturePin { id: string; selection: ScriptureSelection; reference: string; text: string }
