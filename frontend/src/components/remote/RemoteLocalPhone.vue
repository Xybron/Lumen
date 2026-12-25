<script setup lang="ts">
import { computed, ref } from 'vue';
import { Download } from 'lucide-vue-next';
import type { RemoteLink, RemoteLocal } from '../../../../shared/remote-control';
import { fingerprintTail } from '@/lib/remote/local-words';
import RemoteChoice from './RemoteChoice.vue';
import RemoteQr from './RemoteQr.vue';

const props = defineProps<{ link: RemoteLink; local: RemoteLocal; firewall: { ask: string; blocked: string } }>();
const picked = ref('');
const address = computed(() => props.local.addresses.find(item => item.origin === picked.value) ?? props.local.addresses[0]);
const options = computed(() => props.local.addresses.map(item => ({ value: item.origin, label: item.hotspot ? `Hotspot · ${item.address}` : item.address })));
/** The same link, opened on this computer instead of through the internet. */
const url = computed(() => `${address.value.origin}/${props.link.url.slice(props.link.url.indexOf('#'))}`);
</script>

<template>
  <ol>
    <!-- An administrator's own address has a certificate that phones trust already. -->
    <li v-if="local.fingerprint"><b>Trust this computer once.</b> <a href="/api/remote-links/local/certificate" download="Lumen phone access.crt"><Download :size="12" aria-hidden="true" />Save the certificate</a>, then send it to the phone, for example by email to yourself.
      <ul>
        <li>iPhone or iPad: open the file. In Settings, tap <b>Profile Downloaded</b>, then <b>Install</b>. Then open <b>General › About › Certificate Trust Settings</b> and turn on <b>Lumen Local Mobile CA</b>.</li>
        <li>Android: open Settings, search for <b>CA certificate</b> and install it.</li>
        <li>To check it’s this computer’s, its SHA-256 fingerprint ends in <code>{{ fingerprintTail(local.fingerprint) }}</code>.</li>
      </ul>
    </li>
    <li><b>Scan this code</b> on a phone that is on the same network{{ address.hotspot ? ', which is this computer’s hotspot' : '' }}. Phones that come in here ask and work like all others.
      <RemoteChoice v-if="options.length > 1" class="share-local-networks" label="Network" :value="address.origin" :options="options" @choose="value => { picked = value; }" />
      <RemoteQr class="share-local-code" :url="url" :label="`QR code for ${link.name} without internet`" :size="168" />
    </li>
  </ol>
  <p>{{ firewall.ask }}</p>
  <p>{{ firewall.blocked }}</p>
  <p v-if="local.fingerprint">Trusted an older computer? First remove the old <b>Lumen Local Mobile CA</b> from the phone. iPhone or iPad: <b>Settings › General › VPN &amp; Device Management</b>. Android: open Settings and search for <b>user certificates</b>.</p>
</template>

<style scoped>
ol { display: grid; gap: 12px; margin: 0; padding-left: 18px; list-style: decimal; }
ul { display: grid; gap: 4px; margin: 6px 0 0; padding-left: 14px; list-style: disc; }
b { color: var(--text-primary); font-weight: 500; }
code { color: var(--text-primary); font-family: ui-monospace, monospace; font-size: 11px; }
a { color: var(--text-primary); text-decoration: underline; text-underline-offset: 2px; white-space: nowrap; }
a svg { display: inline; margin-right: 5px; vertical-align: -1px; }
a:hover { color: var(--accent); }
.share-local-networks { margin-top: 10px; }
.share-local-code { margin-top: 10px; }
</style>
