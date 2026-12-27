import { computed, readonly, ref } from 'vue';

/** One account on this computer, with a folder of its own. Email null: nobody signed in there yet. */
export interface AccountSpace { id: string; email: string | null; avatar: string; name: string; lastUsed: number | null }
type Failure = { error?: string };
interface SpacesBridge {
  list(): Promise<{ current: string; entry: 'signin' | 'signup' | null; spaces: AccountSpace[] } & Failure>;
  open(id: string): Promise<{ reopening?: boolean } & Failure>;
  create(mode: 'signin' | 'signup'): Promise<{ reopening?: boolean } & Failure>;
  size(id: string): Promise<{ bytes?: number } & Failure>;
  remove(id: string): Promise<{ removed?: boolean } & Failure>;
}
declare global { interface Window { lumenSpaces?: SpacesBridge } }

const spaces = ref<AccountSpace[]>([]), current = ref(''), entry = ref<'signin' | 'signup' | null>(null);
const loaded = ref(false), reopening = ref(false);
// Set before signing out to switch, so that the next screen starts with the accounts.
const picking = ref(false);
const answer = <T extends Failure>(value: T): T => { if (value.error) throw new Error(value.error); return value; };

/** The accounts on this computer. Only the Lumen app on it knows them: a browser gets none. */
export function useAccountSpaces() {
  const bridge = typeof window === 'undefined' ? undefined : window.lumenSpaces;
  async function load() {
    if (!bridge) return;
    try {
      const value = await bridge.list();
      if (value.error) return; // Lumen looks after a folder chosen from outside: no other accounts.
      spaces.value = value.spaces; current.value = value.current; entry.value = value.entry; loaded.value = true;
    } catch { /* The sign-in form works without the list. */ }
  }
  async function leave(task: () => Promise<{ reopening?: boolean } & Failure>) {
    reopening.value = true;
    try { reopening.value = answer(await task()).reopening === true; }
    catch (error) { reopening.value = false; throw error; }
  }
  return {
    available: computed(() => !!bridge && loaded.value), accounts: computed(() => spaces.value.filter(space => space.email)),
    current: readonly(current), entry: readonly(entry), reopening: readonly(reopening), picking, load,
    open: (id: string) => leave(() => bridge!.open(id)),
    create: (mode: 'signin' | 'signup') => leave(() => bridge!.create(mode)),
    size: async (id: string) => answer(await bridge!.size(id)).bytes ?? 0,
    async remove(id: string) { answer(await bridge!.remove(id)); await load(); },
  };
}
