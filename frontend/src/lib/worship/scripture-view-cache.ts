import type { ScriptureSearchResult, ScriptureSelection, Verse } from '../../../../shared/worship';

export interface ScriptureViewState {
  versionId: string;
  query: string;
  verses: Verse[];
  searchInfo: ScriptureSearchResult | null;
  completedSearch: string;
  passage: ScriptureSelection | null;
  books: Array<{book:number;name:string;chapters:number}>;
  book: number;
  chapter: number;
  tab: 'search' | 'pinned';
  scroll: { library: number; results: number };
}
// Private navigation state only. Published cues remain in the station store.
export const scriptureViews = new Map<string, ScriptureViewState>();
export let scriptureViewGeneration = 0;
function reset() { scriptureViewGeneration++; scriptureViews.clear(); }
window.addEventListener('lumen:data-cleared', reset);
window.addEventListener('lumen:worship-session-reset', reset);
