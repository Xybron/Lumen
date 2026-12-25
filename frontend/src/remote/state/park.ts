import type { InjectionKey, Ref } from 'vue';

/** Always on the page and never seen: the video with all scenes, and Program while no screen shows it. */
export const PARK: InjectionKey<Ref<HTMLElement | undefined>> = Symbol('park');
