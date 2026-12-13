export interface MultiviewWindowBox { x: number; y: number; width: number; height: number }
export type MultiviewDockMode = 'float' | 'left' | 'right';

export const MIN_DOCK_VIEWPORT_WIDTH = 1040;
export const DEFAULT_DOCK_WIDTH = 360;
export const MIN_DOCK_WIDTH = 300;
export const MAX_DOCK_WIDTH = 560;

export function readMultiviewDockMode(value: unknown): MultiviewDockMode {
  return value === 'left' || value === 'right' ? value : 'float';
}

export function fitMultiviewDockWidth(saved: unknown, viewportWidth: number): number {
  const maxWidth = Math.max(MIN_DOCK_WIDTH, Math.min(MAX_DOCK_WIDTH, Math.floor(viewportWidth * 0.44)));
  const raw = typeof saved === 'number' && Number.isFinite(saved) ? saved : DEFAULT_DOCK_WIDTH;
  return Math.round(Math.max(MIN_DOCK_WIDTH, Math.min(raw, maxWidth)));
}

export function detectMultiviewDockEdge(pointerX: number, viewportWidth: number, canDock: boolean): 'left' | 'right' | null {
  if (!canDock || viewportWidth < MIN_DOCK_VIEWPORT_WIDTH || !Number.isFinite(pointerX)) return null;
  const edge = Math.max(48, Math.min(72, Math.round(viewportWidth * 0.045)));
  if (pointerX <= edge) return 'left';
  if (pointerX >= viewportWidth - edge) return 'right';
  return null;
}

/** Fit operator-only window preferences to the current screen, never offscreen. */
export function fitMultiviewWindow(saved: Partial<MultiviewWindowBox> | null, viewportWidth: number, viewportHeight: number): MultiviewWindowBox {
  const maxWidth = Math.max(1, Math.min(1120, viewportWidth - 24));
  const maxHeight = Math.max(1, viewportHeight - 24);
  const clamp = (value: unknown, fallback: number, min: number, max: number) =>
    Math.max(min, Math.min(typeof value === 'number' && Number.isFinite(value) ? value : fallback, max));
  const width = clamp(saved?.width, 640, Math.min(360, maxWidth), maxWidth);
  const height = clamp(saved?.height, Math.min(640, viewportHeight - 110), Math.min(300, maxHeight), maxHeight);
  return { width, height,
    x: clamp(saved?.x, viewportWidth - width - 24, 12, Math.max(12, viewportWidth - width - 12)),
    y: clamp(saved?.y, 84, 12, Math.max(12, viewportHeight - height - 12)),
  };
}
