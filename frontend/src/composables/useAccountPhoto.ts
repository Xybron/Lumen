import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { api } from '@/lib/api';
import { describeError } from '@/lib/errors';
import type { Crop } from '@/lib/identity/crop';
import { cutPhoto, PictureError, preparePhoto } from '@/lib/identity/pictures';
import { latestToast } from '@/lib/latest-toast';
import { useIdentityStore } from '@/stores/identity';

const toast = latestToast('settings-photo');
const wordsFor = (cause: unknown) => cause instanceof PictureError ? cause.message : (cause as Error).name === 'TimeoutError' ? 'The station did not answer in time. Try again.'
  : describeError(cause, 'Your photo could not be changed. Try again.').message;

/** Your own photo: choosing, cropping, saving and removing it. Every change can be undone. */
export function useAccountPhoto() {
  const identity = useIdentityStore();
  /** The photo that is being cropped. */
  const picture = shallowRef<HTMLCanvasElement | null>(null);
  const busy = ref(false), error = ref('');
  /** The file itself is the problem, so another one would help. */
  const unusable = ref(false);
  const photo = computed(() => identity.me?.avatar?.photo ?? null);
  let turn = 0;

  async function choose(file: File) {
    if (busy.value) return;
    const mine = ++turn;
    busy.value = true; error.value = ''; unusable.value = false;
    try { const opened = await preparePhoto(file); if (mine === turn) picture.value = opened; }
    catch (cause) { if (mine === turn) { unusable.value = true; error.value = cause instanceof PictureError ? cause.message : 'This photo could not be opened. Choose another one.'; } }
    finally { if (mine === turn) busy.value = false; }
  }
  /** The photo as it is now, so that it can be put back. */
  async function keep(): Promise<Blob | null> {
    if (!photo.value) return null;
    const response = await fetch(photo.value, { credentials: 'include', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Your current photo could not be read, so nothing was changed. Try again.');
    return response.blob();
  }
  async function put(next: Blob | null, title: string, undo?: () => void) {
    const userId = identity.me?.id;
    if (!userId) return;
    identity.acceptProfile(await api.setAccountPhoto(next), userId);
    toast.success(title, { duration: undo ? 12000 : 3500, action: undo ? { label: 'Undo', onClick: undo } : undefined });
  }
  /** Puts back what was there. When that fails it can be tried again, so an old photo is never lost to it. */
  function restore(before: Blob | null, userId: string) {
    if (identity.me?.id !== userId) return;
    void put(before, before ? 'Photo restored' : 'Photo removed').catch(cause => toast.error(wordsFor(cause), { duration: 12000, action: { label: 'Try again', onClick: () => restore(before, userId) } }));
  }
  async function change(next: () => Promise<Blob | null>, title: string) {
    const userId = identity.me?.id;
    if (busy.value || !userId) return;
    const mine = ++turn;
    busy.value = true; error.value = ''; unusable.value = false;
    try {
      const before = await keep(), photo = await next();
      await put(photo, title, () => restore(before, userId));
      if (mine === turn) picture.value = null;
    } catch (cause) {
      if (mine === turn) error.value = wordsFor(cause);
      // Someone who has left the page by now still hears of it.
      else if (identity.me?.id === userId) toast.error(wordsFor(cause), { duration: 12000 });
    } finally { if (mine === turn) busy.value = false; }
  }
  const save = (crop: Crop) => change(() => cutPhoto(picture.value!, crop), 'Photo saved');
  const remove = () => change(async () => null, 'Photo removed');
  function cancel() { if (busy.value && picture.value) return; turn++; picture.value = null; error.value = ''; busy.value = false; }

  watch(() => identity.me?.id, () => { turn++; picture.value = null; error.value = ''; busy.value = false; toast.dismiss(); });
  onBeforeUnmount(() => { turn++; });
  return { picture, photo, busy, error, unusable, choose, save, remove, cancel };
}
