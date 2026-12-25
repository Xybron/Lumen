import type { RemoteLink, RemoteLinkChange, RemoteLinks } from '../../../../shared/remote-control';
import { remoteEndsAt } from '../../../../shared/remote-control.js';
import type { LinksRequest } from './links-api';

/** This choice was built on one that failed, which has been reported already. */
export class DroppedChange extends Error {}
/** What shows before the station has it. Never `on`: nobody may think that a link is off while phones still use it. */
export type LinkChoice = Omit<RemoteLinkChange, 'on'>;
interface Lane { now: LinkChoice; next: LinkChoice; saving: Promise<void> | null; queued: Promise<void> | null }

/**
 * Keeps one window right about the links while answers cross each other and other windows change the same ones.
 * Every answer is the station's whole list, so an older one must never replace a newer one: answers count in the
 * order they were asked for, and when two overlapped the station is asked once more. What a person chooses shows
 * at once, and goes back to what the station says when it isn't accepted.
 */
export function createLinksSync(send: (request: LinksRequest) => Promise<RemoteLinks>, show: (links: RemoteLinks) => void, readFailed: (error: unknown) => void) {
  const lanes = new Map<string, Lane>();
  let asked = 0, shown = 0, acting = 0, wanted = false, closed = false, last: RemoteLinks | null = null;
  let reading: Promise<void> | null = null, controller: AbortController | undefined;

  function paint() {
    if (closed || !last) return;
    show({ ...last, links: last.links.map(link => { const lane = lanes.get(link.id); return lane ? withChange(link, { ...lane.now, ...lane.next }) : link; }) });
  }
  function take(number: number, value: RemoteLinks) {
    if (number < shown) { void refresh(); return; }
    shown = number; last = value; paint();
  }
  async function read() {
    while (wanted && !acting && !closed) {
      wanted = false;
      const mine = controller = new AbortController(), number = ++asked;
      try { take(number, await send({ signal: mine.signal })); }
      catch (error) { if (mine.signal.aborted) wanted = true; else if (!closed) readFailed(error); }
    }
    reading = null;
  }
  /** One read at a time. A change goes first, and the read follows it. */
  function refresh(): Promise<void> {
    wanted = true;
    return acting || closed ? Promise.resolve() : reading ??= read();
  }
  /** `slow` ones, such as making a certificate, don't keep the rest waiting. */
  async function act(request: LinksRequest, slow = false): Promise<RemoteLinks> {
    const number = ++asked;
    if (!slow) { if (acting++) wanted = true; controller?.abort(); }
    try { const value = await send(request); take(number, value); return value; }
    catch (error) { wanted = true; throw error; }
    finally { if (!slow) acting--; if (wanted) void refresh(); }
  }
  /** The list as it is now, also while a change is on its way. Null when it can't be read: the read after it says why. */
  const look = () => act({}, true).catch(() => null);
  async function save(id: string, lane: Lane): Promise<void> {
    const change = lane.now = lane.next, fields = Object.keys(change) as (keyof LinkChoice)[];
    lane.next = {}; lane.queued = null;
    try {
      if (!fields.length) throw new DroppedChange();
      await (lane.saving = act({ path: `/${id}`, method: 'PATCH', body: change }).then(() => {}));
    } catch (error) {
      // The same kind of choice made meanwhile started from this one. Others still go out.
      for (const field of fields) delete lane.next[field];
      throw error;
    } finally {
      lane.now = {}; lane.saving = null;
      if (!lane.queued) lanes.delete(id);
      paint();
    }
  }
  /** One change of a link at a time. What is chosen meanwhile goes out together, so two quick taps never undo each other. */
  function change(id: string, fields: LinkChoice): Promise<void> {
    const lane = lanes.get(id) ?? { now: {}, next: {}, saving: null, queued: null };
    lanes.set(id, lane); Object.assign(lane.next, fields); paint();
    if (!lane.saving) return save(id, lane);
    const next = () => save(id, lane);
    return lane.queued ??= lane.saving.then(next, next);
  }
  return { refresh, look, act, change, close() { closed = true; controller?.abort(); } };
}
export type LinksSync = ReturnType<typeof createLinksSync>;

/** The link as it is once the station has accepted a change. */
export function withChange(link: RemoteLink, { quiet, phones: _keep, ...fields }: LinkChoice, now = Date.now()): RemoteLink {
  const next = { ...link, ...fields };
  if (fields.until) { next.endsAt = remoteEndsAt(fields.until, now); if (link.state === 'expired') next.state = 'on'; }
  if (quiet === false) next.quietUntil = null;
  return next;
}
