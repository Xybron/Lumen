import { FOLLOW_PROGRAM } from '../../../shared/timers.js';
import type { TimerChange } from '../../../shared/timers';

type Named = { id: string; name: string };
/** What a timer can switch, and to what. The workflows are missing while they load, and for people who don't work with them. */
export interface TimerNames { scenes: Named[]; channels: Named[]; outputs: Named[]; workflows?: Named[] }
/** A change in words: `where` switches `to`, or, as briefly as it goes, `where` → `what`. When one of them was deleted,
 * it is empty and `missing` says so. A workflow switches nothing itself: it starts, and `where` is its name. */
export interface ChangeWords { where: string; to: string; what: string; missing: string; workflow?: true }

/** A new station has a screen that is itself called Program. */
const likeProgram = (name: string) => name.trim().toLowerCase() === 'program';
const screenName = (name: string) => likeProgram(name) ? `the “${name.trim()}” screen` : name;
export const screenLabel = (name: string) => likeProgram(name) ? `${name.trim()} (screen)` : name;

export function changeWords(change: TimerChange, { scenes, channels, outputs, workflows }: TimerNames): ChangeWords {
  if (change.type === 'workflow') {
    const where = workflows ? workflows.find(workflow => workflow.id === change.workflowId)?.name ?? '' : 'its workflow';
    return { where, to: '', what: '', missing: where ? '' : 'The workflow chosen for it was deleted', workflow: true };
  }
  const output = outputs.find(item => item.id === change.outputId), where = !change.outputId ? 'Program' : output ? screenName(output.name) : '';
  if (where && change.outputId && change.type === 'scene' && change.sceneId === FOLLOW_PROGRAM) return { where, to: 'back to Program', what: 'Back to Program', missing: '' };
  const shown = change.type === 'scene' ? scenes.find(scene => scene.id === change.sceneId) : channels.find(channel => channel.id === change.channelId);
  return { where, to: shown ? `to ${shown.name}` : '', what: shown?.name ?? '',
    missing: !where ? `The screen chosen for ${shown?.name ?? 'an action'} was removed` : shown ? '' : `The ${change.type} chosen for ${where} was deleted` };
}

export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export function list(parts: string[]) { return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`; }
export const changeLine = ({ where, to, missing, workflow }: ChangeWords) => missing || (workflow ? `${where} starts` : `${where} switches ${to}`);
export function noChange(changes: ChangeWords[]) {
  const [{ where, to, workflow }] = changes as [ChangeWords];
  return changes.length > 1 ? `nothing will ${changes.some(change => change.workflow) ? 'happen' : 'switch'}` : workflow ? `${where} won’t start` : `${where} won’t switch ${to}`;
}
/** Why one of them will not work, when what it needs is gone. */
export const missingLine = ({ missing, workflow }: ChangeWords) => `${missing}, so it won’t ${workflow ? 'start' : 'switch'}.`;
