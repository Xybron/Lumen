import { ref } from 'vue';

/** A place to drop one file on. Moving over the things inside it doesn't count as leaving. */
export function useFileDrop(take: (file: File) => void, enabled: () => boolean) {
  const dragging = ref(false);
  const carriesFiles = (event: DragEvent) => enabled() && !!event.dataTransfer?.types.includes('Files');
  /** Bind these to the element with `v-bind`. */
  const target = {
    onDragover(event: DragEvent) {
      if (!carriesFiles(event)) return;
      event.preventDefault(); event.dataTransfer!.dropEffect = 'copy'; dragging.value = true;
    },
    onDragleave(event: DragEvent) {
      if (!(event.currentTarget as Element).contains(event.relatedTarget as Node | null)) dragging.value = false;
    },
    onDrop(event: DragEvent) {
      dragging.value = false;
      if (!carriesFiles(event)) return;
      event.preventDefault();
      const file = event.dataTransfer!.files[0];
      if (file) take(file);
    },
  };
  return { dragging, target };
}
