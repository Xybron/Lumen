<script setup lang="ts">
import { LoadingSkeleton, Skeleton, SkeletonIndicator } from '@/components/ui/skeleton';
import { computed, ref, watch } from 'vue';
import { UserPlus, Shield } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { api, type AdminUser } from '@/lib/api';
import { useContentStore } from '@/stores/content';
import type { Role } from '@/types';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'update:open', v: boolean): void }>();

const content = useContentStore();
const users = ref<AdminUser[]>([]);
const loading = ref(false);

// channel options for grants: every channel + the "*" wildcard.
const channelOptions = computed(() => [
  { id: '*', name: 'All channels' },
  ...content.channels.map((c) => ({ id: c.id, name: c.name })),
]);

async function refresh() {
  loading.value = true;
  try {
    users.value = (await api.listUsers()).users;
  } catch (e) {
    toast.error(`Couldn't load users: ${(e as Error).message}`);
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) void refresh();
    else { draft.value = { username: '', displayName: '', password: '', isAdmin: false }; pwDrafts.value = {}; }
  },
);

// ── Create user ──
const draft = ref({ username: '', displayName: '', password: '', isAdmin: false });
const creating = ref(false);
async function createUser() {
  if (!draft.value.username.trim() || draft.value.password.length < 8) {
    toast.error('Username and a password of at least 8 characters are required.');
    return;
  }
  creating.value = true;
  try {
    await api.createUser({
      username: draft.value.username.trim(),
      password: draft.value.password,
      displayName: draft.value.displayName.trim() || undefined,
      isAdmin: draft.value.isAdmin,
    });
    draft.value = { username: '', displayName: '', password: '', isAdmin: false };
    await refresh();
    toast.success('User created');
  } catch (e) {
    toast.error(`Create failed: ${(e as Error).message}`);
  } finally {
    creating.value = false;
  }
}

// ── Grant a role ──
const grantDrafts = ref<Record<string, { channelId: string; role: Role }>>({});
function grantDraftFor(userId: string) {
  if (!grantDrafts.value[userId]) {
    grantDrafts.value[userId] = { channelId: channelOptions.value[0]?.id ?? '*', role: 'author' };
  }
  return grantDrafts.value[userId];
}
async function assignGrant(userId: string) {
  const d = grantDraftFor(userId);
  try {
    await api.setGrant(userId, d.channelId, d.role);
    await refresh();
    toast.success('Role assigned');
  } catch (e) {
    toast.error(`Grant failed: ${(e as Error).message}`);
  }
}

// ── Reset a password (admin) — lets the default admin/admin be changed ──
const pwDrafts = ref<Record<string, string>>({});
async function resetPassword(userId: string) {
  const pw = pwDrafts.value[userId];
  if (!pw || pw.length < 8) return toast.error('Password must be at least 8 characters');
  try {
    await api.setUserPassword(userId, pw);
    pwDrafts.value[userId] = '';
    toast.success('Password reset');
  } catch (e) {
    toast.error(`Reset failed: ${(e as Error).message}`);
  }
}

function channelName(id: string) {
  return id === '*' ? 'All channels' : content.channels.find((c) => c.id === id)?.name ?? id;
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="people-settings-dialog sm:max-w-[720px]">
      <DialogHeader><DialogTitle class="people-title"><Shield :size="18" />People &amp; access</DialogTitle><DialogDescription>Individual accounts on this station. Each person keeps their own channel permissions.</DialogDescription></DialogHeader>
      <div class="people-content">
        <form class="people-section" @submit.prevent="createUser">
          <div class="people-section-heading"><h3>Add an operator</h3><span>Works offline on this station</span></div>
          <div class="people-fields">
            <label>Username<input v-model="draft.username" placeholder="e.g. ama" autocomplete="off" aria-label="New operator username" minlength="2" maxlength="60" required :disabled="creating" /></label>
            <label>Display name<input v-model="draft.displayName" placeholder="e.g. Ama Mensah" aria-label="New operator display name" maxlength="60" :disabled="creating" /></label>
            <label>Initial password<input v-model="draft.password" type="password" autocomplete="new-password" aria-label="New operator password" minlength="8" maxlength="1024" required :disabled="creating" /><small>At least 8 characters. Share it privately.</small></label>
            <div class="people-admin"><label><input v-model="draft.isAdmin" type="checkbox" :disabled="creating" />Administrator</label><p>Administrators manage people, settings and all channels.</p></div>
          </div>
          <div class="people-form-actions"><Button type="submit" variant="accent" size="md" :disabled="creating"><SkeletonIndicator v-if="creating" /><UserPlus v-else :size="14" />{{ creating ? 'Adding…' : 'Add operator' }}</Button></div>
        </form>
        <section class="people-section" aria-labelledby="people-accounts-heading">
          <div class="people-section-heading"><h3 id="people-accounts-heading">Station accounts</h3><span>{{ users.length }} {{ users.length === 1 ? 'person' : 'people' }}</span></div>
          <LoadingSkeleton v-if="loading && !users.length" class="people-loading" label="Loading people"><div v-for="n in 3" :key="n" class="people-loading-row"><Skeleton :width="32" :height="32" radius="50%" /><div><Skeleton width="50%" :height="12" /><Skeleton width="32%" :height="10" /></div></div></LoadingSkeleton>
          <ul v-else class="people-list" :aria-busy="loading">
            <li v-for="u in users" :key="u.id" class="people-person">
              <div class="people-person-heading"><span class="people-avatar">{{ u.displayName.charAt(0) }}</span><div><strong>{{ u.displayName }}</strong><small>@{{ u.username }}</small></div><span class="people-role">{{ u.isAdmin ? 'Administrator' : 'Operator' }}</span></div>
              <p v-if="u.isAdmin" class="people-access-description">Full access to this station and its channels.</p>
              <div v-else class="people-grants"><span v-for="g in u.grants" :key="g.channelId + g.role">{{ channelName(g.channelId) }} <b>{{ g.role === 'owner' ? 'Manage' : g.role === 'author' ? 'Operate' : 'View' }}</b></span><p v-if="!u.grants.length">No channels assigned yet.</p></div>
              <form v-if="!u.isAdmin" class="people-grant-form" @submit.prevent="assignGrant(u.id)">
                <label>Channel<select :value="grantDraftFor(u.id).channelId" :aria-label="'Channel access for '+u.displayName" @change="grantDraftFor(u.id).channelId = ($event.target as HTMLSelectElement).value"><option v-for="c in channelOptions" :key="c.id" :value="c.id">{{ c.name }}</option></select></label>
                <label>Permission<select :value="grantDraftFor(u.id).role" :aria-label="'Permission for '+u.displayName" @change="grantDraftFor(u.id).role = ($event.target as HTMLSelectElement).value as Role"><option value="viewer">View only</option><option value="author">Operate channel</option><option value="owner">Manage channel</option></select></label>
                <Button type="submit" variant="default" size="md">Assign</Button>
              </form>
              <details class="people-password"><summary>Reset password</summary><form class="people-password-form" @submit.prevent="resetPassword(u.id)"><label>New password<input :value="pwDrafts[u.id] ?? ''" type="password" autocomplete="new-password" :aria-label="'Reset password for '+u.displayName" minlength="8" maxlength="1024" required @input="pwDrafts[u.id] = ($event.target as HTMLInputElement).value" /></label><Button type="submit" variant="default" size="md">Reset password</Button></form></details>
            </li>
          </ul>
        </section>
      </div>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
.people-title{display:flex;align-items:center;gap:9px}.people-content{max-height:70vh;overflow-y:auto;display:grid;gap:26px;padding:2px 2px 8px}.people-section{display:grid;gap:18px}.people-section+.people-section{border-top:1px solid var(--border-hair);padding-top:24px}.people-section-heading{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.people-section-heading h3{font-size:13px;font-weight:500;margin:0}.people-section-heading>span,.people-access-description{font-size:12px;color:var(--text-muted)}.people-fields{display:grid;grid-template-columns:1fr 1fr;gap:18px}.people-content label{display:flex;flex-direction:column;gap:8px;min-width:0;font-size:12px;color:var(--text-primary)}.people-content input:not([type="checkbox"]),.people-content select{min-width:0;width:100%;min-height:var(--field-height);padding:var(--field-padding-y) var(--field-padding-x);border:1px solid var(--border-glow);border-radius:var(--field-radius);background-color:var(--surface-2);color:var(--text-primary);font-family:inherit;font-size:var(--field-font-size);line-height:var(--field-line-height);color-scheme:dark}.people-content input:focus-visible,.people-content select:focus-visible{outline:none;border-color:var(--field-focus-border);box-shadow:var(--field-focus-ring)}.people-content option{background:var(--surface-2);color:var(--text-primary)}.people-content small,.people-admin p{font-size:12px;color:var(--text-muted);line-height:1.6;margin:0}.people-content input[type="checkbox"]{accent-color:var(--accent);width:15px;height:15px}.people-admin{display:flex;flex-direction:column;gap:9px;padding-top:25px}.people-admin>label{flex-direction:row;align-items:center;gap:9px}.people-form-actions{display:flex;justify-content:flex-end}.people-content button{min-height:36px}.people-list{list-style:none;padding:0;margin:0;display:grid}.people-person{padding:22px 0;border-top:1px solid var(--border-hair);display:grid;gap:16px}.people-person:first-child{border-top:0;padding-top:0}.people-person-heading{display:flex;align-items:center;gap:11px;min-width:0}.people-person-heading>div{display:grid;gap:4px;min-width:0}.people-person-heading strong{font-size:13px;font-weight:500;overflow-wrap:anywhere}.people-avatar{width:34px;height:34px;flex-shrink:0;display:grid;place-items:center;border-radius:50%;background:var(--surface-3);color:var(--text-primary);text-transform:uppercase;font-size:13px}.people-role{margin-left:auto;font-size:11px;color:var(--text-muted);white-space:nowrap}.people-grants{display:flex;flex-wrap:wrap;gap:7px}.people-grants>span{display:flex;gap:8px;padding:5px 9px;background:var(--surface-2);border-radius:5px;font-size:11px;color:var(--text-muted)}.people-grants b{font-weight:400;color:var(--text-primary)}.people-grants p{color:var(--text-muted);font-size:12px;margin:0}.people-grant-form{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:12px;align-items:end}.people-password{border-top:1px solid var(--border-hair);padding-top:14px}.people-password summary{font-size:12px;color:var(--text-muted);cursor:pointer}.people-password-form{display:flex;align-items:end;gap:12px;padding-top:14px}.people-password-form label{flex:1}.people-loading{display:grid;gap:22px}.people-loading-row{display:flex;gap:12px;align-items:center}.people-loading-row>div{flex:1;display:grid;gap:9px}@media(max-width:560px){.people-fields{grid-template-columns:1fr}.people-admin{padding-top:0}.people-grant-form{grid-template-columns:1fr}.people-grant-form button{justify-self:start}.people-password-form{flex-wrap:wrap}.people-password-form label{flex-basis:100%}.people-role{white-space:normal;text-align:right}}@media(pointer:coarse){.people-content button,.people-content input:not([type="checkbox"]),.people-content select{min-height:44px}.people-content input:not([type="checkbox"]),.people-content select{font-size:16px}}
</style>
