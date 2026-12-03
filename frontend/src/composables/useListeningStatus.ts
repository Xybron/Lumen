import { computed, ref, watch, type Ref } from 'vue';
import { useWorshipStore } from '@/stores/worship';
import { useConnectivityStore } from '@/stores/connectivity';

// Notes, Scripture and Lyrics must agree on the station's listening setup.
// Recheck when opening controls or changing method: credentials can be added
// while the app is open, without restarting a station or its live outputs.
export function useListeningStatus(provider: Ref<'local' | 'assemblyai'>) {
  const store = useWorshipStore(), connectivity = useConnectivityStore();
  const checking = ref(false), error = ref('');
  const status = computed(() => store.aiStatus);
  let pending: Promise<void> | undefined;
  function refresh() {
    if (pending) return pending;
    checking.value = true;
    error.value = '';
    pending = store.refreshAi(true).catch(() => {
      error.value = 'Could not check listening. Check the station connection and try again.';
    }).finally(() => { checking.value = false; pending = undefined; });
    return pending;
  }
  const available = computed(() => !checking.value && !error.value && !!status.value && (
    provider.value === 'assemblyai'
      ? !connectivity.internetUnavailable && !!status.value.assemblyai?.available
      : status.value.state !== 'unavailable'
  ));
  const reason = computed(() => checking.value ? 'Checking listening…' : error.value || (
    !status.value ? 'Check this station’s listening setup.' : provider.value === 'assemblyai'
      ? connectivity.internetUnavailable
        ? 'Cloud listening requires internet. Choose Local to use an installed speech model.'
        : status.value.assemblyai?.reason || 'Cloud listening is not configured on this station. Ask your administrator to enable it, or choose Local.'
      : 'Set up a local speech model before listening.'
  ));
  watch(provider, () => void refresh());
  return { status, checking, available, reason, refresh };
}
