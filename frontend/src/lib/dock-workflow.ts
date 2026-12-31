import type { WorkflowRun } from '../../../shared/workflows';
import { runWords, type ScreenName } from './workflow-words';

/** What the dock says of a running workflow: when the next change comes, or that it waits for someone. `title` is the rest. */
export interface DockRun { sign: 'dot' | 'hand' | 'pause'; text: string; warning: boolean; title: string }

/** One that has ended is nobody's business any more, so its tab is only a tab again. */
export function dockRun(run: WorkflowRun | null, now: number, screen: ScreenName): DockRun | null {
  if (!run || run.state === 'done') return null;
  const words = runWords(run, now, screen), said = `${words.title}. ${words.text}`, title = said.includes(run.name) ? said : `${run.name}: ${said}`;
  if (run.state === 'paused' || words.sign === 'paused') return { sign: 'pause', text: 'Paused', warning: true, title };
  if (words.sign === 'next') return { sign: 'hand', text: 'Your turn', warning: true, title };
  // A video that is only beginning is no news. An engine that nobody has started is.
  const off = !words.time && Object.values(run.still).includes('engine');
  return { sign: 'dot', text: off ? 'Engine off' : words.time || '…', warning: off || words.warning, title };
}
