import { REMOTE_ORIGIN } from '../../../shared/remote-control.js';
import type { RemoteIssue, RemoteLink, RemoteLinks, RemotePhone, RemoteReady, RemoteRequest } from '../../../shared/remote-control.js';
import { encodeRemoteLink, fromBase64Url, type StationKey } from '../../../shared/remote-link.js';
import { phoneIdOf, type KnownPhone, type LinkStore, type StoredLink } from './links.js';
import type { Asking, JoinRequests } from './requests.js';
import type { RemoteLocalAccess, RemoteRelay, RemoteStationOptions } from './types.js';
import type { Visits } from './visits.js';

// What the operator sees in Lumen: everything about the links, in one piece.

const WHY: Record<NonNullable<RemoteReady['reason']>, RemoteIssue> = { plan: 'plan', update: 'update', closed: 'activation', release: 'activation' };
export interface ViewOptions extends Pick<RemoteStationOptions, 'desk' | 'reach' | 'ready'> {
  /** Null while this computer has no key to use. */
  way: { key: StationKey; relay: RemoteRelay; local: RemoteLocalAccess | null } | null;
  links: LinkStore; requests: JoinRequests; visits: Visits; email: boolean | null;
}

export async function viewOf({ way, links, requests, visits, desk, reach, ready, email }: ViewOptions): Promise<RemoteLinks> {
  const phone = (link: StoredLink, known: KnownPhone): RemotePhone => {
    const { name, device, email, letIn, joinedAt, seenAt } = known;
    return { id: phoneIdOf(known), name, device, ...(email && { email }), letIn, ...visits.presence(link, known), joinedAt, seenAt };
  };
  // Who is here first, then who was here last.
  const order = (a: RemotePhone, b: RemotePhone) => Number(b.connected) - Number(a.connected) || (a.connected ? a.joinedAt - b.joinedAt : b.seenAt - a.seenAt);
  const one = (link: StoredLink): RemoteLink => {
    const { id, name, areas, who, people, ask, until, endsAt, createdAt, usedAt } = link;
    return {
      id, name, areas, who, people, ask, until, url: way ? `${REMOTE_ORIGIN}/#${encodeRemoteLink({ station: way.key.id, secret: fromBase64Url(link.secret) })}` : '',
      state: links.state(link), endsAt, createdAt, usedAt, quietUntil: requests.quietUntil(id), phones: link.phones.map(known => phone(link, known)).sort(order),
    };
  };
  const [areas, local] = await Promise.all([desk.available(), way?.local?.view() ?? null]);
  // From here on it is all of one moment: a link can go while the others take their time.
  const { waiting } = requests, same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();
  const card = (asking: Asking): RemoteRequest => {
    const { id, link: linkId, name, device, number, askedAt, address } = asking, { name: link, people } = links.get(linkId);
    const twin = visits.hasName(name, phoneIdOf(asking)) || waiting.some(other => other.hash !== asking.hash && same(other.name, name));
    return { id, linkId, link, name, device, number, askedAt, ...(address && { email: address, listed: people.includes(address) }), ...(twin && { twin }) };
  };
  const all = links.links.map(one), { state, issue } = way?.relay.service ?? { state: 'offline' as const, issue: null }, { ok, reason } = ready();
  const why = !way || links.trouble ? 'storage' : !all.some(link => link.state === 'on') ? null : issue === 'other-computer' || ok || !reason ? issue : WHY[reason];
  return { links: all, requests: waiting.map(card), service: { state, issue: why }, areas, email, direct: { issue: reach.issue }, local };
}
