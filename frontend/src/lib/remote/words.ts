import type { RemoteArea, RemoteAreas, RemoteIssue, RemoteLink, RemotePhone, RemoteRequest } from '../../../../shared/remote-control';
import { REMOTE_AREA_NAMES, describeRemoteAreas, remoteAreasOf } from '../../../../shared/remote-control.js';
import { ago, shortEnd } from './dates';

const DAY = 86_400_000;
export const phoneCount = (count: number) => `${count} phone${count === 1 ? '' : 's'}`;
/** How many are in. One that uses two links is still one. */
export const phonesIn = (links: RemoteLink[]) => new Set(links.flatMap(link => link.phones.filter(phone => phone.connected).map(phone => phone.id))).size;
/** "Grace’s iPhone". */
export const phoneName = (phone: Pick<RemotePhone, 'name' | 'device'>) => `${phone.name}’s ${phone.device}`;
export const areaNames = (areas: RemoteArea[]) => areas.map(area => REMOTE_AREA_NAMES[area]).join(', ');

/** Short, because most links have all areas except Main audio. `here` are the areas this station has. */
export function describeAreas(areas: RemoteAreas, here: RemoteArea[]): string {
  const missing = here.filter(area => !remoteAreasOf(areas).includes(area));
  return areas !== 'all' && here.length > 3 && missing.length === 1 ? `Everything except ${REMOTE_AREA_NAMES[missing[0]]}` : describeRemoteAreas(areas);
}
/** "Everything · no end date", under the link and in the list. */
export function linkSummary(link: RemoteLink, here: RemoteArea[], now = Date.now()): string {
  const end = link.state === 'off' ? 'off' : link.state === 'expired' ? 'time is up' : link.endsAt === null ? 'no end date' : shortEnd(link.endsAt, now);
  return `${describeAreas(link.areas, here)} · ${end}`;
}
/** Links without an end are easily forgotten. */
export function lastUsed(link: RemoteLink, now = Date.now()): string {
  if (link.phones.some(phone => phone.connected)) return '';
  if (link.usedAt === null) return now - link.createdAt >= DAY ? 'Not used yet' : '';
  return `Last used ${ago(link.usedAt, now)}`;
}
export function phoneDetail(phone: RemotePhone, now = Date.now()): string {
  return [phone.device, ...phone.connected ? [areaNames(phone.areas), phone.network === 'same' ? 'same network' : phone.network ? 'over the internet' : ''] : [`last here ${ago(phone.seenAt, now)}`]].filter(Boolean).join(' · ');
}
/** What to know before letting someone in, apart from the name and number. */
export function requestNotes(request: RemoteRequest): string[] {
  return [
    ...request.email ? [`${request.email} ${request.listed ? 'is on your list.' : 'isn’t on your list.'}`] : [],
    ...request.twin ? [`Another phone uses the name ${request.name}. Check that this one shows ${request.number}.`] : [],
  ];
}

export type IssueAction = 'local' | 'plan' | 'activation' | 'start-again';
/** `code` goes on after the title, beside the code that leads nowhere until then. */
export interface IssueWords { title: string; message: string; code: string; action?: { id: IssueAction; label: string } }
export const issueWords: Record<RemoteIssue, IssueWords> = {
  internet: { title: 'This computer has no internet', message: 'Phones that are in and on the same network keep working. Everyone else can join when it’s back.', code: 'The code works when it’s back.', action: { id: 'local', label: 'Connect without internet' } },
  service: { title: 'Lumen can’t reach its remote service', message: 'Phones that are in and on the same network keep working. Lumen keeps trying for the others. If this stays, the network here may be blocking remote.lumenlive.app.', code: 'It keeps trying, and the code works as soon as it’s connected.', action: { id: 'local', label: 'Connect without internet' } },
  plan: { title: 'Remote links are paused', message: 'Phones can’t control Lumen on your current plan. Your links are kept, and you can still turn them off.', code: 'The code works again with Lumen Pro.', action: { id: 'plan', label: 'See Lumen Pro' } },
  activation: { title: 'Lumen couldn’t confirm this computer', message: 'Phones can’t connect until this computer’s activation is confirmed.', code: 'The code works once that’s done.', action: { id: 'activation', label: 'Open Account & billing' } },
  storage: { title: 'Lumen can’t save your remote links', message: 'Make sure this computer has free space. If that doesn’t help, start again with new links.', code: 'Phones can’t join until it can.', action: { id: 'start-again', label: 'Start again' } },
  update: { title: 'Update Lumen first', message: 'Phones can control Lumen again once the required update at the top of this window is installed.', code: 'Then the code works.' },
  'other-computer': { title: 'Another computer uses this one’s links', message: 'Lumen’s data was probably copied from one to the other, and a link can only open one of them. Start again to make new links here.', code: 'The code opens the other one.', action: { id: 'start-again', label: 'Start again' } },
};
