import type { RemoteLink } from '../../../../shared/remote-control';
import { useConfirmation } from '@/composables/useConfirmation';
import { linkSummary, phoneCount } from '@/lib/remote/words';
import { useRemoteLinksStore } from '@/stores/remote-links';

/** What can't be undone asks first, wherever it is chosen. */
export function useLinkActions() {
  const store = useRemoteLinksStore(), { confirmAction } = useConfirmation();
  async function replace(link: RemoteLink) {
    // Phones nobody was asked about need an answer of their own, which says the same.
    if (!link.phones.some(phone => phone.letIn === 'open') && !await confirmAction({ title: 'Replace link?', description: 'The old link stops working everywhere, also in messages and on posters. Phones you let in stay in.', confirmLabel: 'Replace link' })) return;
    // That answer, and the new link that has to be sent, are in the dialog.
    if (!store.open) store.show(link.id);
    await store.replace(link);
  }
  async function remove(link: RemoteLink) {
    const phones = link.phones.filter(phone => phone.connected).length;
    if (await confirmAction({ title: 'Delete link?', items: [{ name: link.name, description: linkSummary(link, store.data?.areas ?? []) }], tone: 'danger', confirmLabel: 'Delete link',
      description: `${phones ? `${phoneCount(phones)} will lose the remote now. ` : ''}The link and its phones can’t be brought back.` })) await store.remove(link);
  }
  async function startAgain() {
    if (await confirmAction({ title: 'Start again with new links?', tone: 'danger', confirmLabel: 'Start again', description: 'Every link and phone on this computer ends now. You can make new links right after.' })) await store.startAgain();
  }
  return { replace, remove, startAgain };
}
