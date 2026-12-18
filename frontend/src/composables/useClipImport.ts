import { onScopeDispose, ref } from 'vue';
import { toast } from 'vue-sonner';
import type { ClipAsset, ClipWorkspace } from '../../../shared/clips';
import { clipsApi } from '@/lib/clips';
import { MIN_ITEM_MS } from '@/lib/clip-timeline';

interface Context { editable: () => boolean; generation: () => number; workspace: () => ClipWorkspace | null; touched: () => void; imported: (asset: ClipAsset) => void }

function readMetadata(file: File, signal: AbortSignal): Promise<{ durationMs: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), cleanup = () => { URL.revokeObjectURL(url); signal.removeEventListener('abort', abort); };
    const abort = () => { clearTimeout(timeout); cleanup(); reject(new Error('Media import cancelled.')); };
    const timeout = setTimeout(() => { cleanup(); reject(new Error('This media could not be read. Try an MP4, WebM, common image or audio file.')); }, 15000);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) { abort(); return; }
    if (file.type.startsWith('image/')) {
      const image = new window.Image();
      image.onload = () => { clearTimeout(timeout); cleanup(); resolve({ durationMs: 0, width: image.naturalWidth, height: image.naturalHeight }); };
      image.onerror = () => { clearTimeout(timeout); cleanup(); reject(new Error('This image could not be read.')); };
      image.src = url; return;
    }
    const element = document.createElement(file.type.startsWith('audio/') ? 'audio' : 'video'); element.preload = 'metadata';
    element.onloadedmetadata = () => {
      clearTimeout(timeout);
      const width = element instanceof HTMLVideoElement ? element.videoWidth : 0, height = element instanceof HTMLVideoElement ? element.videoHeight : 0, durationMs = Math.round(element.duration * 1000);
      element.removeAttribute('src'); element.load(); cleanup();
      if (!Number.isFinite(durationMs) || durationMs < MIN_ITEM_MS) reject(new Error('This media has no readable duration.')); else resolve({ durationMs, width, height });
    };
    element.onerror = () => { clearTimeout(timeout); cleanup(); reject(new Error('This browser cannot read that file. Try MP4/H.264, WebM or a common audio format.')); };
    element.src = url;
  });
}

/** Imports videos, images and audio into the station's project media. */
export function useClipImport(context: Context) {
  const importing = ref(false), progress = ref(0);
  let controller: AbortController | null = null;
  async function importFiles(files: File[]) {
    if (!context.editable() || importing.value || !files.length) return;
    const run = context.generation(), current = new AbortController(); controller = current; importing.value = true;
    try {
      for (const file of files) {
        if (file.size > 512 * 1024 * 1024) throw new Error('Choose media files smaller than 512 MB.');
        progress.value = 0;
        const metadata = await readMetadata(file, current.signal); if (run !== context.generation()) return;
        const asset = await clipsApi.upload(file, metadata, value => { if (run === context.generation()) progress.value = value; }, current.signal); if (run !== context.generation()) return;
        context.touched();
        const workspace = context.workspace(); if (workspace) workspace.assets = [asset, ...(workspace.assets ?? []).filter(item => item.id !== asset.id)];
        context.imported(asset);
      }
      toast.success('Media imported. Add it to your timeline.');
    } catch (cause) { if (run === context.generation() && !current.signal.aborted) toast.error((cause as Error).message); }
    finally { if (run === context.generation()) importing.value = false; if (controller === current) controller = null; }
  }
  function cancel() { controller?.abort(); importing.value = false; }
  onScopeDispose(cancel);
  return { importing, progress, importFiles, cancel };
}
