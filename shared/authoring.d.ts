export type CleanupAction = 'clean' | 'points' | 'concise';
/** `removed` counts repeated lines. Lyrics also say how many ad-libs went and how many words have their ɔ or ɛ now. */
export interface CleanupResult { text: string; removed: number; adLibs?: number; words?: number }
export interface OnlineSong { id: number | string; title: string; artist: string; album: string; source: string; provider?: 'lrclib' | 'web'; sourceName?: string }
export interface OnlineSongPreview extends OnlineSong {
  original: string; cleaned: string; removed: number; adLibs?: number; words?: number;
}
