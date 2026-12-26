import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import { api, type AuthMe } from '@/lib/api';
import { reconnectWs, subscribeWs } from '@/lib/ws';
import type { Perm } from '@/lib/perm';
import { PERM_MIN, ROLE_RANK } from '@/lib/perm';
import type { RoleGrant, User } from '@/types';

const CACHE_KEY = 'lumen.identity';

function cachedUser(): User | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export const useIdentityStore = defineStore('identity', () => {
  // Seed from cache so the UI doesn't flash logged-out on a slow/offline boot.
  const me = ref<User | null>(cachedUser());
  const grants = ref<RoleGrant[]>([]);
  const ready = ref(false);
  // The station authenticates the live connection when it opens, so a change of
  // account (including signing in from the sign-in screen) needs a fresh socket.
  watch(() => me.value?.id ?? null, (id, previous) => { if (id !== previous) reconnectWs(); });

  // A new photo or name shows in every open window at once.
  subscribeWs(message => { if (message.t === 'people-updated' && me.value) void (pending ?? Promise.resolve()).then(load); });

  function persist(user: User | null) {
    try {
      if (user) localStorage.setItem(CACHE_KEY, JSON.stringify(user));
      else localStorage.removeItem(CACHE_KEY);
    } catch {
      /* private mode / quota — fine to swallow */
    }
  }

  let epoch = 0, checkedAt = 0, pending: Promise<void> | undefined;
  function load(): Promise<void> {
    if (pending) return pending;
    const token = epoch;
    const request = (async () => {
      try {
        const data = await api.me();
        if (token !== epoch) return;
        me.value = data?.user ?? null;
        grants.value = data?.grants ?? [];
        persist(me.value);
        checkedAt = Date.now();
      } catch {
        // A station/network failure is not a sign-out. Server permissions still
        // protect every write; a confirmed 401 above clears the local identity.
      } finally { if (token === epoch) ready.value = true; }
    })().finally(() => { if (pending === request) pending = undefined; });
    pending = request; return request;
  }
  function ensureLoaded(): Promise<void> {
    if (!ready.value) return load();
    if (Date.now() - checkedAt > 30000) void load();
    return Promise.resolve();
  }
  async function login(username: string, password: string) {
    const token = ++epoch; pending = undefined;
    const data = await api.login(username, password);
    if (token !== epoch) return;
    me.value = data.user; grants.value = data.grants; ready.value = true;
    checkedAt = Date.now(); persist(data.user);
  }
  async function logout() {
    const token = ++epoch; pending = undefined;
    try { await api.logout(); }
    finally {
      if (token === epoch) {
        me.value = null; grants.value = []; ready.value = true;
        checkedAt = Date.now(); persist(null);
      }
    }
  }

  function acceptProfile(data: AuthMe, expectedUserId: string) {
    if (me.value?.id !== expectedUserId || data.user.id !== expectedUserId) return;
    // A successful edit must not be overwritten by an older identity read.
    epoch++; pending = undefined;
    me.value = data.user; grants.value = data.grants; ready.value = true;
    checkedAt = Date.now(); persist(data.user);
  }

  const isAuthenticated = computed(() => me.value !== null);

  // Client-side permission check (mirrors backend auth.ts). The server still
  // enforces; this is for disabling/hiding controls the user can't use.
  function can(channelId: string, perm: Perm): boolean {
    if (me.value?.isAdmin) return true;
    let best = -1;
    for (const g of grants.value) {
      if (g.channelId === channelId || g.channelId === '*') best = Math.max(best, ROLE_RANK[g.role] ?? -1);
    }
    return best >= PERM_MIN[perm];
  }

  // The page this person starts on and goes back to: Studio for people who can
  // operate it, the channel page for everyone else.
  const home = computed(() => can('*', 'author') ? '/studio' : '/');

  return { me, grants, ready, isAuthenticated, home, load, ensureLoaded, login, logout, acceptProfile, can };
});
