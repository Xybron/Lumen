export type CleanupAction = 'clean' | 'points' | 'concise';
export interface CleanupResult { text: string; removed: number }
export interface OnlineSong { id: number | string; title: string; artist: string; album: string; source: string; provider?: 'lrclib' | 'web'; sourceName?: string }
export interface OnlineSongPreview extends OnlineSong {
  original: string; cleaned: string; removed: number;
}
