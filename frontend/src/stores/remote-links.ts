import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import { toast } from 'vue-sonner';
import type { RemoteKeep, RemoteLink, RemoteLinkChange, RemoteLinkInput, RemoteLinks, RemotePhone, RemoteRequest } from '../../../shared/remote-control.js';
import { ApiError } from '@/lib/api';
import { describeError } from '@/lib/errors';
import { fillsScreen } from '@/lib/remote/card-place';
import { requestLinks, type LinksRequest } from '@/lib/remote/links-api';
import { createLinksSync, DroppedChange, type LinkChoice } from '@/lib/remote/links-sync';
import { phoneName, phonesIn } from '@/lib/remote/words';
import { startWs, subscribeWs, useConnection } from '@/lib/ws';
import { useAccessStore } from './access';
import { useIdentityStore } from './identity';

/** A change would put out phones that nobody was asked about, so the person decides. Without `change` it is a new address.
 * `phones` is 0 while they are counted. */
export interface KeepQuestion { id: string; phones: number; change?: LinkChoice }
/** The station said no. Without an answer it may have done it all the same. */
const refused = (error: unknown) => error instanceof ApiError && error.status > 0;

/** The links as the station has them, with what this window just chose. Methods never throw: they say what went wrong in
 * `notice`, or in a toast once the dialog is closed. Such a toast begins with `risk`: what may still be so. */
export const useRemoteLinksStore = defineStore('remote-links', () => {
  const access = useAccessStore(), identity = useIdentityStore();
  const data = ref<RemoteLinks | null>(null), open = ref(false);
  /** A link's id, 'new', or empty for the list. */
  const page = ref('');
  /** The link that was just made, until its code has been shown. */
  const made = ref('');
  const notice = ref<{ tone: 'error' | 'info'; message: string } | null>(null), question = ref<KeepQuestion | null>(null);
  /** Links that are being turned on (true) or off. They look as they are until the station has done it. */
  const turning = ref<Record<string, boolean>>({});
  /** Why this window can't read the links now. */
  const unread = ref('');
  const links = computed(() => data.value?.links ?? []), requests = computed(() => data.value?.requests ?? []);
  const connected = computed(() => phonesIn(links.value));
  let leaving = '', stops: (() => void)[] = [];
  let sync = begin();

  function begin() {
    const send = async (request: LinksRequest) => { const answer = await requestLinks(request); unread.value = ''; return answer; };
    return createLinksSync(send, value => { data.value = value; }, error => { unread.value = explain(error); });
  }
  function start() {
    startWs();
    stops = [subscribeWs(message => { if (message.t === 'remote-links') void sync.refresh(); }),
      watch(useConnection(), state => { if (state === 'online') void sync.refresh(); }),
      watch(() => identity.me?.id, reset)];
    void sync.refresh();
  }
  function stop() { for (const end of stops) end(); stops = []; reset(); }
  function reset() { sync.close(); sync = begin(); data.value = null; unread.value = ''; close(); if (stops.length) void sync.refresh(); }

  /** The words for a failure, or nothing when it is shown elsewhere. The plan has its own dialog, but only for someone who is in
   * this one: a dialog that comes over Multiview ends its fullscreen, and Space would press a button there instead of Cut. */
  function explain(error: unknown): string {
    const status = error instanceof ApiError ? error.status : 0, plan = status === 402 && open.value && !fillsScreen();
    if (status === 401 || status === 403) void identity.load();
    if (status === 402) void access.load();
    if (plan) access.proPrompt = 'remote';
    return error instanceof DroppedChange || status === 401 || plan ? '' : describeError(error, 'Lumen had trouble with that. Please try again.').message;
  }
  function fail(error: unknown, risk: string) {
    const message = explain(error);
    if (message && open.value) notice.value = { tone: 'error', message };
    else if (message) toast.error(risk, { description: message, duration: 20_000 });
    return false;
  }
  async function attempt(work: () => Promise<unknown>, risk: string): Promise<boolean> {
    notice.value = null;
    try { await work(); return true; } catch (error) { return fail(error, risk); }
  }

  function show(id = '') {
    if (data.value && !links.value.length && !access.requirePro('remote')) return;
    turnTo(id); open.value = true;
    void check();
  }
  /** A list of one isn't worth a page, and without any link there is one to make. */
  const home = () => !data.value || links.value.length > 1 ? '' : links.value[0]?.id ?? 'new';
  function turnTo(id = '') { page.value = id || home(); notice.value = null; question.value = null; }
  /** Has the station look again at what stands in the way, and lets the computer ask for its local network. */
  async function check() {
    // It may wait for a person to answer the computer's question. What is wrong, if anything, the read after it says.
    try { await sync.act({ path: '/check', method: 'POST', timeoutMs: 60_000 }, true); } catch { /* As above. */ }
  }
  /** The page stays as it is, because it can be seen while the dialog fades out. */
  function close() { open.value = false; made.value = ''; }
  // What is open stays open: a link made in another window must not turn the page someone is working on.
  watch([open, links], ([isOpen, now], [, before]) => {
    if (!isOpen || !data.value) return;
    const at = page.value;
    if (at && at !== 'new' && !now.some(link => link.id === at)) {
      const was = before.find(link => link.id === at);
      page.value = ''; question.value = null;
      // Ended from here: a word about a lost answer isn't true any more.
      notice.value = was && leaving !== at ? { tone: 'info', message: `“${was.name}” was deleted in another window.` } : null;
    }
    if (!page.value) page.value = home();
  });

  /** Phones nobody was asked about aren't put out without asking. The station may know of one that this window doesn't. */
  async function decide(ask: Omit<KeepQuestion, 'phones'>, keep: RemoteKeep | undefined, work: () => Promise<unknown>, risk: string): Promise<boolean> {
    const asks = () => {
      const phones = keep ? 0 : links.value.find(link => link.id === ask.id)?.phones.filter(phone => phone.letIn === 'open').length ?? 0;
      question.value = phones ? { ...ask, phones } : null;
      return phones > 0;
    };
    notice.value = null;
    if (asks()) return false;
    try { await work(); return true; }
    catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        question.value = { ...ask, phones: 0 };
        await sync.look();
        if (open.value && asks()) return false;
      }
      return fail(error, risk);
    }
  }
  async function create(input: RemoteLinkInput): Promise<boolean> {
    const known = new Set(links.value.map(link => link.id));
    const mine = (value: RemoteLinks | null) => value?.links.filter(link => !known.has(link.id) && link.name === input.name).at(-1)?.id;
    return attempt(async () => {
      let id: string | undefined;
      try { id = mine(await sync.act({ method: 'POST', body: input })); }
      // When only the answer got lost, a second try would make another link that nobody knows of.
      catch (error) { if (refused(error) || !(id = mine(await sync.look()))) throw error; }
      page.value = made.value = id ?? '';
    }, 'The new link may not be there');
  }
  function change(link: RemoteLink, fields: LinkChoice, keep?: RemoteKeep): Promise<boolean> {
    const work = () => sync.change(link.id, keep ? { ...fields, phones: keep } : fields), risk = `The change to ${link.name} may not be saved`;
    return fields.who === 'people' && (keep || link.who === 'link') ? decide({ id: link.id, change: fields }, keep, work, risk) : attempt(work, risk);
  }
  /** By itself and at once, whatever other change is still on its way. */
  const patch = (link: RemoteLink, body: RemoteLinkChange) => sync.act({ path: `/${link.id}`, method: 'PATCH', body });
  async function turn(link: RemoteLink, on: boolean): Promise<void> {
    if (link.id in turning.value) return;
    turning.value[link.id] = on;
    await attempt(() => patch(link, { on }), `${link.name} may still be ${on ? 'off' : 'on'}`);
    delete turning.value[link.id];
  }
  /** For a question that came up by itself: it stays until this is done, and shows what went wrong. Null when nothing did. */
  async function settle(link: RemoteLink, fields: LinkChoice): Promise<string | null> {
    try { await patch(link, fields); return null; } catch (error) { return explain(error); }
  }
  async function replace(link: RemoteLink, keep?: RemoteKeep): Promise<boolean> {
    if (!await decide({ id: link.id }, keep, () => sync.act({ path: `/${link.id}/replace`, method: 'POST', body: keep ? { phones: keep } : {} }), `The old link of ${link.name} may still work`)) return false;
    made.value = link.id;
    toast.success(`${link.name} has a new link`, { description: 'The old one stopped working. Send the new one to your team.' });
    return true;
  }
  /** Whoever ends a link here needs no word that it is gone, also when only the answer got lost. */
  function end(id: string, request: LinksRequest, risk: string, slow = false): Promise<boolean> {
    leaving = id;
    return attempt(() => sync.act(request, slow).catch(error => { if (refused(error)) leaving = ''; throw error; }), risk);
  }
  async function remove(link: RemoteLink): Promise<boolean> {
    if (!await end(link.id, { path: `/${link.id}`, method: 'DELETE' }, `${link.name} may still be there`)) return false;
    toast.success('Link deleted');
    return true;
  }
  async function removePhone(link: RemoteLink, phone: RemotePhone): Promise<boolean> {
    if (!await attempt(() => sync.act({ path: `/${link.id}/phones/${phone.id}`, method: 'DELETE' }), `${phoneName(phone)} may still be in`)) return false;
    const anyone = link.who === 'link' && !link.ask, listed = link.who === 'people' && link.people.length > 0;
    toast.success(`${phoneName(phone)} was removed`, { description: anyone ? 'Anyone with the link can still join as someone new. Replace the link to stop that.'
      : listed ? 'Whoever is on the list can come back with a code. Take the address off to stop that.' : 'It has to be allowed again before it can come back.' });
    return true;
  }
  /** Answers with the words for the person when it didn't work. Someone else may have answered first: then there is nothing to say. */
  async function answer(request: RemoteRequest, allow: boolean): Promise<string> {
    try { await sync.act({ path: `/requests/${request.id}`, method: 'POST', body: { allow } }); }
    catch (error) {
      if (error instanceof ApiError && [404, 409].includes(error.status)) { await sync.look(); if (!requests.value.some(item => item.id === request.id)) return ''; }
      return explain(error);
    }
    if (allow) toast.success(`${request.name} can use the remote`);
    return '';
  }
  async function startAgain(): Promise<boolean> {
    if (!await end(page.value, { path: '/new-key', method: 'POST' }, 'Your old links may still work', true)) return false;
    toast.success('Ready for new links');
    return true;
  }
  const setUpLocal = () => attempt(() => sync.act({ path: '/local', method: 'POST', timeoutMs: 20_000 }, true), 'This computer’s own address may not be ready');

  return { data, links, requests, connected, open, page, made, notice, question, turning, unread, start, stop, refresh: () => sync.refresh(), check, show, turnTo, close, create, change, turn, settle, replace, remove, removePhone, answer, startAgain, setUpLocal };
});
