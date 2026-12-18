import { ref } from 'vue';
import type { ClipDraft } from '../../../shared/clips';
import { captionPreset } from '@/lib/clip-captions';
import { applyShortStyle, DEFAULT_SHORT_STYLE, SHORT_LENGTHS, styleChange, type ShortStyle } from '@/lib/clip-shorts';

const KEY = 'lumen:shorts-style', ID = /^[a-z]+_[\w-]{1,100}$/;

/** The saved look, or the default for anything missing or unreadable. */
export function readShortStyle(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): ShortStyle {
  let value: Partial<ShortStyle> | null = null;
  try { value = JSON.parse(storage?.getItem(KEY) ?? 'null') as Partial<ShortStyle> | null; } catch { /* Unreadable: use the default. */ }
  if (!value || typeof value !== 'object') return { ...DEFAULT_SHORT_STYLE };
  const asset = value.logoAsset, logoAsset = asset && typeof asset.id === 'string' && ID.test(asset.id) && asset.width > 0 && asset.height > 0 ? { id: asset.id, width: asset.width, height: asset.height } : null;
  return {
    template: typeof value.template === 'string' && captionPreset(value.template).id === value.template ? value.template : DEFAULT_SHORT_STYLE.template,
    highlight: typeof value.highlight === 'string' && /^#[0-9a-f]{6}$/i.test(value.highlight) ? value.highlight : null,
    hook: value.hook !== false, logo: value.logo === true && !!logoAsset, logoAsset,
    maxSeconds: SHORT_LENGTHS.find(length => length === value!.maxSeconds) ?? DEFAULT_SHORT_STYLE.maxSeconds,
  };
}

/**
 * The look every short shares, kept on this device. A change reaches the
 * shorts already made: `restyle` receives the change to apply to each.
 */
export function useShortStyle(restyle: (apply: (draft: ClipDraft) => boolean) => void) {
  const style = ref<ShortStyle>(readShortStyle());
  function setStyle(patch: Partial<ShortStyle>) {
    const before = style.value, after = { ...before, ...patch };
    style.value = after;
    try { localStorage.setItem(KEY, JSON.stringify(after)); } catch { /* Kept for this visit only. */ }
    const change = styleChange(before, after);
    if (change) restyle(draft => {
      if (!draft.timeline || !draft.short) return false;
      applyShortStyle(draft.timeline, after, draft.format, draft.short, change);
      return true;
    });
  }
  return { style, setStyle };
}
