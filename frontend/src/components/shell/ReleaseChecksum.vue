<script setup lang="ts">
import { computed } from 'vue';
import type { Release } from '../../../../shared/distribution.js';
// The SHA-256 comes from Lumen's signed release record, so it still tells the
// truth when the download page or its file has been replaced.
const props = defineProps<{ release: Release }>();
const windows = computed(() => props.release.platform === 'win32');
</script>
<template>
  <div class="release-checksum">
    <strong>Check the installer before opening it</strong>
    <p v-if="windows">Open PowerShell, type <kbd>Get-FileHash</kbd> and a space, drag the installer into the window and press Enter.</p>
    <p v-else>Open Terminal, type <kbd>shasum -a 256</kbd> and a space, drag the installer into the window and press Return.</p>
    <p>The result must match this SHA-256. Capital letters don’t matter. If it differs, delete the file.</p>
    <code aria-label="Installer SHA-256">{{ release.sha256 }}</code>
  </div>
</template>
<style>
.release-checksum{display:grid;gap:7px;min-width:0;margin:14px 0 0;color:var(--text-muted);font-size:12px;line-height:1.6;text-align:left}
.release-checksum strong{color:var(--text-primary);font-weight:500}
div.release-checksum p{margin:0;font-size:inherit;line-height:inherit;color:inherit}
.release-checksum kbd{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11px;color:var(--text-primary);white-space:nowrap}
.release-checksum code{display:block;padding:9px 11px;border:1px solid var(--border-hair);border-radius:8px;color:var(--text-primary);font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11px;line-height:1.6;overflow-wrap:anywhere;user-select:all}
</style>
