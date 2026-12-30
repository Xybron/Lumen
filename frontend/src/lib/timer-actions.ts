import { FOLLOW_PROGRAM } from '../../../shared/timers.js';
import type { TimerChange } from '../../../shared/timers';

type Named = { id: string; name: string };
/** What a timer can switch, and to what. */
export interface TimerNames { scenes: Named[]; channels: Named[]; outputs: Named[] }
/** A change in words: `where` switches `to`, or, as briefly as it goes, `where` → `what`. When one of them was deleted,
 * it is empty and `missing` says so. */
export interface ChangeWords { where: string; to: string; what: string; missing: string }

/** A new station has a screen that is itself called Program. */
const likeProgram = (name: string) => name.trim().toLowerCase() === 'program';
const screenName = (name: string) => likeProgram(name) ? `the “${name.trim()}” screen` : name;
export const screenLabel = (name: string) => likeProgram(name) ? `${name.trim()} (screen)` : name;

export function changeWords(change: TimerChange, { scenes, channels, outputs }: TimerNames): ChangeWords {
  const output = outputs.find(item => item.id === change.outputId), where = !change.outputId ? 'Program' : output ? screenName(output.name) : '';
  if (where && change.outputId && change.type === 'scene' && change.sceneId === FOLLOW_PROGRAM) return { where, to: 'back to Program', what: 'Back to Program', missing: '' };
  const shown = change.type === 'scene' ? scenes.find(scene => scene.id === change.sceneId) : channels.find(channel => channel.id === change.channelId);
  return { where, to: shown ? `to ${shown.name}` : '', what: shown?.name ?? '',
    missing: !where ? `The screen chosen for ${shown?.name ?? 'an action'} was removed` : shown ? '' : `The ${change.type} chosen for ${where} was deleted` };
}

export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export function list(parts: string[]) { return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`; }
export const changeLine = ({ where, to, missing }: ChangeWords) => missing || `${where} switches ${to}`;
export const noChange = (changes: ChangeWords[]) => changes.length === 1 ? `${changes[0]!.where} won’t switch ${changes[0]!.to}` : 'nothing will switch';
