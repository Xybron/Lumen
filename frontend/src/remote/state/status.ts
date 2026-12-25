import { computed, ref, watchSyncEffect } from 'vue';
import type { RemoteClient } from '../types';
import { words } from '../words';

/** The connection in words. Quiet checks and the first moments of a break say nothing. */
export function createStatus(client: RemoteClient) {
  const out = ref(false), lost = computed(() => client.connection === 'lost'), away = computed(() => lost.value || client.connection === 'reconnecting');
  // The internet was gone while this phone still worked. That explains it when the rest goes too.
  watchSyncEffect(() => { if (!away.value) out.value = !client.internet && client.path === 'direct'; });
  return {
    away,
    line: computed(() => lost.value ? words.lost : away.value ? words.comeBack : out.value ? words.outage : ''),
    cutOff: computed(() => lost.value && out.value),
  };
}
