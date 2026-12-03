<template>
  <span class="early-access-badge">Early access</span>
</template>

<style scoped>
.early-access-badge {
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: 2px 8px;
  border: 1px solid var(--border-glow);
  border-radius: 5px;
  background: var(--surface-3);
  color: color-mix(in srgb, var(--text-primary) 35%, var(--text-muted));
  font-size: 11px;
  font-weight: 500;
  line-height: 1.55;
  letter-spacing: normal;
  white-space: nowrap;
}
</style>
