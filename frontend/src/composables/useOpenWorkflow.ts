import { useRouter } from 'vue-router';
import { navigateWorkspace } from './useWorkspaceDock';

/** Goes to the canvas with this workflow on it, or with the one that was open last. */
export function useOpenWorkflow() {
  const router = useRouter();
  return (id?: string) => navigateWorkspace(() => router.push({ path: '/workflows', ...(id && { query: { open: id } }) }));
}
