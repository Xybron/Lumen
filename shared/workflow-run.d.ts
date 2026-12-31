import type { MusicCard, ShowCard, WorkflowFlow } from './workflows.js';

/** One line that has not been taken yet. */
export interface WorkflowWait {
  card: string; line: string;
  kind: 'after' | 'end' | 'next';
  /** The time it comes, or null while nobody can say: Next, a video that has not begun, or a time that stands still. */
  at: number | null;
  /** All of the time, from the card's beginning. */
  total: number | null;
  /** What was left when it began to stand still. For a video, what is left now. */
  left?: number;
  /** For the end of a video: how much longer it waits after that. It is part of `at`, `total` and `left`. */
  then?: number;
}
export interface WorkflowPath {
  waits: WorkflowWait[];
  /** The card each screen got last, by 'program' and the screens' ids. */
  on: Record<string, string>;
  /** Cards it came to and lines it took. */
  seen: string[]; used: string[];
}
/** Something to carry out. */
export type WorkflowStep = ShowCard | MusicCard;
export function beginPath(flow: WorkflowFlow, card: string, now: number): { path: WorkflowPath; cards: WorkflowStep[] };
export function takeLines(path: WorkflowPath, flow: WorkflowFlow, lines: string[], now: number, byHand?: boolean): WorkflowStep[];
/** `ends`: the card has a video that ends by itself (workflow-videos.js). */
export function timesFromEnd(flow: WorkflowFlow, card: string, ends: boolean): boolean;
export function waitForEnd(path: WorkflowPath, card: string): void;
export function beginTimes(path: WorkflowPath, card: string, now: number): void;
/** The lines to take now, because this card can't be shown. */
export function passOver(path: WorkflowPath, flow: WorkflowFlow, card: string): string[];
export function leadingWait(path: WorkflowPath, flow: WorkflowFlow): WorkflowWait | null;
export function nextLines(path: WorkflowPath, flow: WorkflowFlow): string[];
export function pathNow(path: WorkflowPath, flow: WorkflowFlow): {
  card: string | null; wait: WorkflowWait | null;
  /** The cards that come next, Program's first, and whether they wait for someone to press Next. */
  next: string[]; byHand: boolean;
};
export function cardWords(flow: WorkflowFlow, names: Record<string, string>, id: string, screen: (id: string) => string): string;
export function placesAhead(path: WorkflowPath, flow: WorkflowFlow): Set<string>;
export function holdPath(path: WorkflowPath, now: number): void;
export function releasePath(path: WorkflowPath, now: number): void;
