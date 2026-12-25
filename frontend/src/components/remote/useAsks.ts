import { computed, type Component, type Ref } from 'vue';
import { BellOff, Clock } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import type { RemoteLink, RemoteRequest } from '../../../../shared/remote-control';
import { clockTime, endText } from '@/lib/remote/dates';
import { phoneCount, phonesIn, requestNotes } from '@/lib/remote/words';
import { useRemoteLinksStore } from '@/stores/remote-links';
import { useLinkActions } from './useLinkActions';

/** A question that comes up by itself. `run` answers with the words for the person when it didn't work. */
export interface Ask {
  key: string; /** The link it is about. */ link: string; title: string; detail: string; notes: string[]; spoken: string;
  number?: number; icon?: Component;
  actions: { label: string; main?: boolean; run: () => Promise<string> }[];
}
const SOON = 10 * 60_000;

export function useAsks(now: Ref<Date>) {
  const store = useRemoteLinksStore(), { replace } = useLinkActions();
  const joining = (request: RemoteRequest): Ask => ({
    key: `join:${request.id}`, link: request.linkId, number: request.number, title: `${request.name} wants to join`, detail: `${request.link} · ${request.device}`, notes: requestNotes(request),
    spoken: `${request.name} wants to join ${request.link}. Number ${request.number}.`,
    actions: [{ label: 'Deny', run: () => store.answer(request, false) }, { label: 'Allow', main: true, run: () => store.answer(request, true) }],
  });
  async function keepOn(link: RemoteLink) {
    const wrong = await store.settle(link, { until: link.until });
    if (wrong !== null) return wrong;
    const end = store.links.find(item => item.id === link.id)?.endsAt;
    toast.success(`${link.name} stays on`, end ? { description: `It works until ${endText(end)}.` } : {});
    return '';
  }
  const ending = (link: RemoteLink, phones: number): Ask => ({
    key: `end:${link.id}:${link.endsAt}`, link: link.id, icon: Clock, title: `${link.name} ends at ${clockTime(link.endsAt!)}`, detail: `${phoneCount(phones)} still ${phones === 1 ? 'uses' : 'use'} it.`, notes: [],
    spoken: `${link.name} ends at ${clockTime(link.endsAt!)}, and ${phoneCount(phones)} still ${phones === 1 ? 'uses' : 'use'} it.`,
    actions: [{ label: 'Keep it on', main: true, run: () => keepOn(link) }],
  });
  const quiet = (link: RemoteLink): Ask => ({
    key: `quiet:${link.id}:${link.quietUntil}`, link: link.id, icon: BellOff, title: `Someone keeps asking to join ${link.name}`, detail: `New phones can’t ask until ${clockTime(link.quietUntil!)}.`, notes: [],
    spoken: `Someone keeps asking to join ${link.name}. New phones can’t ask until ${clockTime(link.quietUntil!)}.`,
    actions: [{ label: 'Keep asking', run: async () => await store.settle(link, { quiet: false }) ?? '' },
      { label: 'Replace link', run: async () => { await replace(link); return ''; } }],
  });
  /** Requests first: someone is standing there with a phone. */
  return computed<Ask[]>(() => {
    const time = now.value.getTime();
    return [...store.requests.map(joining), ...store.links.flatMap(link => {
      const phones = phonesIn([link]), left = link.state === 'on' && link.endsAt !== null ? link.endsAt - time : 0;
      return [...left > 0 && left <= SOON && phones ? [ending(link, phones)] : [], ...link.state === 'on' && link.quietUntil !== null && link.quietUntil > time ? [quiet(link)] : []];
    })];
  });
}
