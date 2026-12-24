<script setup lang="ts">
import { computed } from 'vue';
import { Download } from 'lucide-vue-next';
import type { MobileManagement } from '../../../../shared/mobile-controller';
import { fingerprintTail, remoteAccessStatus, remoteHelp } from '@/lib/mobile/remote-access';
const props = defineProps<{ management: MobileManagement | null }>();
// The operator's screen is this station (Studio only listens on 127.0.0.1), so its platform is the station's.
const platform = navigator.platform, help = remoteHelp(platform);
const status = computed(() => remoteAccessStatus(props.management, platform));
const tail = computed(() => fingerprintTail(props.management?.fingerprint));
</script>

<template>
  <section class="remote-connection-help">
    <template v-if="status.ready">
      <h3>First time on a phone or tablet?</h3>
      <p>Trust this computer once, so the phone can open its secure link.</p>
      <p>Trusted an older one? First remove the old <b>Lumen Local Mobile CA</b> from the phone. iPhone or iPad: <b>Settings › General › VPN &amp; Device Management</b>. Android: open Settings and search for <b>user certificates</b>.</p>
      <ol>
        <li><a class="remote-help-download" href="/api/mobile/manage/certificate" download="Lumen phone access.crt"><Download :size="13" aria-hidden="true" />Save the certificate</a>, {{ help.send }}</li>
        <li>iPhone or iPad: open the file. In Settings, tap <b>Profile Downloaded</b>, then <b>Install</b>. Then open <b>General › About › Certificate Trust Settings</b> and turn on <b>Lumen Local Mobile CA</b>.</li>
        <li>Android: open Settings, search for <b>CA certificate</b> and install it.</li>
      </ol>
      <p v-if="tail">To check it’s this computer’s, its SHA-256 fingerprint ends in <code>{{ tail }}</code>.</p>
      <p>{{ help.firewall }} Once connected, add Lumen Remote to the phone’s Home Screen.</p>
      <p>{{ help.blocked }}</p>
    </template>
    <template v-else>
      <h3>Connecting a phone</h3>
      <p v-if="status.canSetUp">Choose <b>Turn on phone access</b>. Lumen makes a private security certificate for this computer, so phones on your LAN, Wi-Fi or this computer’s hotspot can connect. Your network settings stay the same.</p>
      <p v-else>{{ status.detail }}</p>
    </template>
    <p>You can disconnect a paired device here at any time. This doesn’t change your scenes, stream or Main audio.</p>
  </section>
</template>

<style scoped>
.remote-connection-help{flex-shrink:0;padding:18px 23px;border-top:1px solid var(--border-hair);background:var(--bg-base)}
.remote-connection-help h3{margin:0;font-size:12px;font-weight:500}
.remote-connection-help p,.remote-connection-help li{font-size:12px;line-height:1.7;color:var(--text-muted)}
.remote-connection-help p{margin:7px 0 0}
.remote-connection-help ol{display:grid;gap:4px;margin:7px 0 0;padding-left:18px}
.remote-connection-help b{font-weight:500;color:var(--text-primary)}
.remote-connection-help code{font-family:ui-monospace,monospace;font-size:11px;color:var(--text-primary)}
.remote-help-download{display:inline-flex;align-items:center;gap:5px;color:var(--text-primary);text-decoration:underline;text-underline-offset:2px}
.remote-help-download:hover{color:var(--accent)}
@media(max-width:380px){.remote-connection-help{padding-left:18px;padding-right:18px}}
</style>
