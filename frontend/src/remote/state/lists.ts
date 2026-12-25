import { computed, type ComputedRef, type Ref } from 'vue';
import type { RemoteLive } from '../../../../shared/remote-control.js';
import { cueOf, type Cue } from './cues';

export type VerseList = 'chapter' | 'recent' | 'pinned';
export interface Place { book: number; chapter: number }
/** What a phone has open in one channel. It outlives the tab, and a reload. */
export interface ChannelState {
  text: string;
  /** Picked by hand. Without one, the pick is what comes after what is live. */
  hand: Cue | null;
  view: VerseList | null; version: string | null; chapter: Place | null; /** Counts how often a list was opened. */ opened: number;
  song: string | null; group: string | null; finding: boolean;
}
export const freshChannel = (): ChannelState => ({ text: '', hand: null, view: null, version: null, chapter: null, opened: 0, song: null, group: null, finding: false });

export type Row =
  /** Can go on screen. */
  | { kind: 'cue'; key: string; cue: Cue; number?: number; live: boolean; whole?: true; tag?: string }
  /** Opens something and never changes what is live. */
  | { kind: 'open'; key: string; title: string; text?: string; live?: boolean; icon?: 'before' | 'after'; open(): void }
  | { kind: 'words'; key: string; text: string; heading?: true };

/** Marks an answer that will change what is picked: nothing goes live from here until it is there. */
export type Soon = <T>(answer: Promise<T>) => Promise<T>;

/** What Scripture, Lyrics, and Notes and Slides each do in their own way. */
export interface Lists {
  rows: ComputedRef<Row[]>;
  /** What comes after what is live: undefined while that isn't known, null at the end. */
  next: ComputedRef<Cue | null | undefined>;
  /** Nothing comes before what is live, as far as this phone knows. */
  first(): boolean;
  /** What Send live would send. */
  pick: ComputedRef<Cue | null>;
  /** Waiting for a first answer, why there is none, and what an empty list says. */
  busy: ComputedRef<boolean>; problem: ComputedRef<string>; empty: ComputedRef<string>;
  again(): void;
  /** What was typed isn't answered yet. */
  typing: ComputedRef<boolean>;
  /** Names the open list, so it keeps its place while the person looks elsewhere. */
  name: ComputedRef<string>;
  /** Something was picked by hand. */
  chosen?(cue: Cue): void;
  /** What this phone sent is live now: show it in its own list. */
  sent(): void;
  /** What is live is about to change. Whoever is looking at where it was goes along; `seen` still has the old one. */
  follow(): void;
  /** Show what is live. */
  find(): void;
  /** On the button when nothing is picked, and after the last one. */
  choose: string; end: string;
}
/** Until someone picks by hand, the pick is what comes after what is live, or the last one itself. In another
 * song or note it is nothing: there, “Chorus” would mean the wrong one. */
export const pickFrom = (state: { hand: Cue | null }, next: ComputedRef<Cue | null | undefined>, seen: Ref<RemoteLive | null>, elsewhere: () => boolean = () => false) =>
  computed(() => state.hand ?? (elsewhere() ? null : next.value ?? cueOf(seen.value)));
