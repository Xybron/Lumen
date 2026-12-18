import type { StudioRecording } from './production';

export type ClipFormat = '16:9' | '9:16' | '1:1';
export interface ClipExportOptions {
  container: 'mp4' | 'webm' | 'mov' | 'mp3' | 'wav';
  resolution: '1080p' | '720p';
}
export interface ClipSourceRef { kind: 'recording' | 'asset'; id: string }
export interface ClipTransition {
  kind: 'dissolve' | 'wipe-left' | 'wipe-right' | 'slide-left' | 'slide-right';
  durationMs: number;
}
export interface ClipTimelineItem {
  id: string;
  name: string;
  kind: 'video' | 'image' | 'audio' | 'text';
  source?: ClipSourceRef;
  startMs: number;
  inMs: number;
  durationMs: number;
  // Fractions of the output frame; tracks are composited bottom to top.
  x: number;
  y: number;
  width: number;
  height: number;
  fit: 'cover' | 'contain';
  positionX: number;
  positionY: number;
  opacity: number;
  volume: number;
  muted: boolean;
  text: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  background: string;
  align: 'left' | 'center' | 'right';
  // Owned by the incoming visual item; its first frames truly overlap its
  // previous neighbour without changing either source trim or duration.
  transitionIn?: ClipTransition;
  audioFadeInMs?: number;
  audioFadeOutMs?: number;
  /** Text items only: animated word-timed captions drawn inside the item box instead of `text`. */
  captions?: ClipCaptions;
  /** Video items only: a virtual camera that keeps the speaker centred inside a cover crop. */
  reframe?: ClipReframe;
}

/**
 * Word-timed captions. Every time is in milliseconds relative to the caption
 * item's own start on the timeline, so moving the item moves its captions.
 * Segments are on-screen phrases: ordered, non-overlapping, within the item.
 */
export interface ClipCaptionWord { text: string; startMs: number; endMs: number }
export interface ClipCaptionSegment { id: string; startMs: number; endMs: number; words: ClipCaptionWord[] }
export type ClipCaptionAnimation = 'none' | 'highlight' | 'pop' | 'box' | 'reveal';
/**
 * Rendering contract shared by the browser preview and the export:
 * - The phrase is centred horizontally and vertically inside the item box,
 *   wrapping at the box width, in Arial at `fontSize` (1080px-high reference,
 *   like text items) and `fontWeight`. `uppercase` upper-cases the words.
 * - A phrase too tall for the box is shrunk in 8% steps, to no less than 60%
 *   of `fontSize`, until its wrapped lines (1.2 line height, plus the
 *   background padding) fit the box height.
 * - `outline` strokes the glyphs (about 8% of the font size) unless its alpha is 00.
 * - `background` fills a padded box behind the phrase unless its alpha is 00.
 * - The active word is the last word whose startMs has passed within the
 *   current segment. `highlight` paints it in the highlight colour; `pop`
 *   paints it in the highlight colour at 115% size; `box` fills a box behind
 *   it in the highlight colour; `reveal` hides words that have not started yet
 *   (keeping their space); `none` draws the phrase without emphasis.
 */
export interface ClipCaptionStyle {
  preset: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  highlight: string;
  outline: string;
  background: string;
  uppercase: boolean;
  animation: ClipCaptionAnimation;
  /** Words per phrase when captions are rebuilt from the transcript. */
  maxWords: number;
}
export interface ClipCaptions { style: ClipCaptionStyle; segments: ClipCaptionSegment[] }

/**
 * Speaker framing path. `atMs` is source time (so trims keep the path) and
 * `x` is the speaker's horizontal centre as a fraction of the source width.
 * Between keyframes the centre is interpolated linearly; outside them it
 * holds the nearest keyframe. The crop centres on that point, clamped so the
 * crop stays inside the source. With no keyframes, positionX is used.
 */
export interface ClipReframeKeyframe { atMs: number; x: number }
export interface ClipReframe { mode: 'speaker'; keyframes: ClipReframeKeyframe[] }
export interface ClipTimelineTrack {
  id: string;
  name: string;
  kind: 'video' | 'audio' | 'text';
  muted: boolean;
  hidden: boolean;
  locked: boolean;
  items: ClipTimelineItem[];
}
export interface ClipTimeline {
  version: 1;
  background: string;
  tracks: ClipTimelineTrack[];
}
export interface ClipAsset {
  id: string;
  name: string;
  kind: 'video' | 'image' | 'audio';
  mime: string;
  bytes: number;
  durationMs: number;
  width: number;
  height: number;
  ownerId: string;
  ownerName: string;
  createdAt: string;
}
export interface ClipSettings {
  inMs: number;
  outMs: number;
  format: ClipFormat;
  fit: 'cover' | 'contain';
  // Normalised position within the available crop; .5 centres the source.
  positionX: number;
  positionY: number;
  // Absent in legacy single-range drafts. Saving a multi-track project keeps
  // its immutable timeline alongside the original trim for compatibility.
  timeline?: ClipTimeline;
}
export interface ClipRecording extends StudioRecording {
  width?: number;
  height?: number;
  posterReady: boolean;
}
export interface ClipDraft extends ClipSettings {
  id: string;
  recordingId: string;
  name: string;
  revision: number;
  ownerId: string;
  ownerName: string;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
}
export type ClipDraftInput = ClipSettings & { name: string };
export interface ClipExport {
  id: string;
  draftId: string;
  draftRevision: number;
  recordingId: string;
  name: string;
  ownerId: string;
  status: 'queued' | 'waiting-live' | 'exporting' | 'complete' | 'cancelled' | 'error' | 'interrupted';
  progress: number;
  createdAt: string;
  completedAt?: string;
  bytes: number;
  error?: string;
  settings: ClipSettings;
  // Absent on legacy exports: MP4 / 1080p. Kept on the immutable job, not the draft.
  options?: ClipExportOptions;
  // Destination-first exports are scratch files, not permanent library copies.
  temporary?: boolean;
  expiresAt?: string;
  deliveredAt?: string;
  expiredAt?: string;
  posterReady?: boolean;
  waitMessage?: string;
  canCancel: boolean;
}
export interface ClipWorkspace {
  recordings: ClipRecording[];
  drafts: ClipDraft[];
  exports: ClipExport[];
  liveProtected: boolean;
  blockReason: string | null;
  assets?: ClipAsset[];
  /** Keyed by recording ID; absent when a recording has never been transcribed. */
  transcripts?: Record<string, ClipTranscriptStatus>;
}

/** Word timings in source milliseconds of the original recording. */
export interface ClipTranscriptWord { text: string; startMs: number; endMs: number }
export interface ClipTranscript {
  recordingId: string;
  language: string;
  model: string;
  /** Transcription settings revision; absent on the first transcripts (1). */
  revision?: number;
  createdAt: string;
  durationMs: number;
  words: ClipTranscriptWord[];
}
export interface ClipTranscriptStatus {
  recordingId: string;
  status: 'queued' | 'waiting-live' | 'transcribing' | 'complete' | 'error';
  progress: number;
  error?: string;
  waitMessage?: string;
  wordCount?: number;
  /** Speech model file of the finished transcript. */
  model?: string;
  /** Transcription settings revision of the finished transcript. */
  revision?: number;
  /** When the finished transcript was made; changes when it is replaced. */
  transcribedAt?: string;
  /** Progress (0–1) while a more accurate model redoes a finished transcript, which stays usable meanwhile. */
  improving?: number;
  /** Started by the station rather than a person; it steps aside for editing work. */
  automatic?: boolean;
  updatedAt: string;
}

/** Source-time ranges of the original recording, in playback order. */
export interface ClipShortRange { startMs: number; endMs: number }
export interface ClipShortCandidate {
  id: string;
  /** moment: one profound passage · summary: several passages that sum up the message · cut: one complete teaching point. */
  kind: 'moment' | 'summary' | 'cut';
  title: string;
  /** On-screen headline for the first seconds. */
  hook: string;
  /** Suggested social post text. */
  caption: string;
  hashtags: string[];
  /** 1–100, higher is stronger. */
  score: number;
  reason: string;
  ranges: ClipShortRange[];
  excerpt: string;
  durationMs: number;
}
export interface ClipShortsAnalysis {
  recordingId: string;
  createdAt: string;
  /** ai: language model · quick: offline scoring when no AI service is available. */
  method: 'ai' | 'quick';
  model?: string;
  notice?: string;
  candidates: ClipShortCandidate[];
}
