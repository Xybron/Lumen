import { useRouter } from 'vue-router';
import { useWorkflows } from '@/lib/workflow-client';
import { navigateWorkspace } from './useWorkspaceDock';

/** Goes to the canvas with this workflow on it, or with the one that is running, or was open last. */
export function useOpenWorkflow() {
  const router = useRouter(), { run } = useWorkflows();
  return (id = run.value?.workflowId) => navigateWorkspace(() => router.push({ path: '/workflows', ...(id && { query: { open: id } }) }));
}
