import { toast } from 'vue-sonner';

type Options = Omit<NonNullable<Parameters<typeof toast.success>[1]>, 'id'>;

/** Messages about one thing, where a new one takes the place of the last. Each is a toast of its own:
 * one that is only updated keeps the button and the remaining time of the one before, and leaves
 * together with it when that button was clicked. */
export function latestToast(name: string) {
  let count = 0;
  const dismiss = () => { if (count) toast.dismiss(`${name}-${count}`); };
  const show = (kind: 'success' | 'error') => (title: string, options: Options = {}) => { dismiss(); toast[kind](title, { ...options, id: `${name}-${++count}` }); };
  return { success: show('success'), error: show('error'), dismiss };
}
