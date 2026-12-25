import { reactive, watch } from 'vue';

/** A page that is loaded again after this long belongs to another service. */
export const SERVICE = 4 * 3_600_000;
/** Kept for a reload during a service (`session`) or for this phone's next visit (`local`). A browser that
 * can't store anything still works for this visit. */
export function keep<T extends object>(where: 'session' | 'local', key: string, fresh: T): T {
  const store = () => where === 'session' ? sessionStorage : localStorage;
  let saved: Partial<T> = {};
  try { const { at = 0, ...rest } = JSON.parse(store().getItem(key) ?? '{}'); if (where === 'local' || Date.now() - at < SERVICE) saved = rest as Partial<T>; } catch { /* Start fresh. */ }
  const value = reactive({ ...fresh, ...saved }) as T;
  watch(value, () => { try { store().setItem(key, JSON.stringify({ ...value, at: Date.now() })); } catch { /* Full, or not allowed. */ } });
  return value;
}
