import type { WorshipWorkspace } from '../../../../shared/worship';

/** Down goes on from what is live. With nothing on screen it sends what is Prepared
 * instead, unless that is only what was live before it was cleared. */
export function downSendsPrepared(workspace: Pick<WorshipWorkspace, 'live' | 'blanked'> | null | undefined, prepared: WorshipWorkspace['live'] | undefined): boolean {
  if (!workspace || !prepared) return false;
  if (!workspace.live) return true;
  return workspace.blanked && prepared.takenAt > workspace.live.takenAt
    && JSON.stringify(prepared.selection) !== JSON.stringify(workspace.live.selection);
}
