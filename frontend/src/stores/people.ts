import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { PersonAvatar } from '../../../shared/avatar.js';
import { subscribeWs } from '@/lib/ws';

/** The pictures of everyone who signs in on this station, for showing whose work something is. */
export const usePeopleStore = defineStore('people', () => {
  const pictures = ref<Record<string, PersonAvatar>>({});
  let started = false;
  async function load() {
    try {
      const response = await fetch('/api/people', { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (!response.ok) return;
      const { people } = await response.json() as { people: { id: string; avatar: PersonAvatar }[] };
      pictures.value = Object.fromEntries(people.map(person => [person.id, person.avatar]));
    } catch { /* The drawn pictures do until the station answers. */ }
  }
  /** Whoever shows other people's pictures calls this. It asks once, then hears of every change. */
  function start() {
    if (started) return;
    started = true;
    subscribeWs(message => { if (message.t === 'people-updated') void load(); });
    void load();
  }
  /** Someone who isn't on this station, such as the maker of an imported project, gets one drawn from their name. */
  const avatarOf = (id: string, name: string): PersonAvatar => pictures.value[id] ?? { seed: name || id, photo: null };
  return { load, start, avatarOf };
});
