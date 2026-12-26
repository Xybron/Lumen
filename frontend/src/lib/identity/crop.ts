/** The square of a picture that becomes someone's photo: its middle and its side, in the picture's own pixels. */
export interface Crop { x: number; y: number; side: number }
export interface Size { width: number; height: number }
export interface Point { x: number; y: number }

/** Closer than this a photo turns to mush. */
const SMALLEST_SIDE = 120;
const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));
const shortSide = (size: Size) => Math.min(size.width, size.height);

export const maxZoom = (size: Size) => between(shortSide(size) / SMALLEST_SIDE, 1, 6);
export const zoomOf = (crop: Crop, size: Size) => shortSide(size) / crop.side;

/** The same crop, moved and sized so that it never shows more than there is. */
export function fitCrop(crop: Crop, size: Size): Crop {
  const side = between(crop.side, shortSide(size) / maxZoom(size), shortSide(size));
  return { side, x: between(crop.x, side / 2, size.width - side / 2), y: between(crop.y, side / 2, size.height - side / 2) };
}
/** As much of the picture as fits. In a tall photo a face is usually above the middle. */
export function firstCrop(size: Size): Crop {
  const side = shortSide(size);
  return { side, x: size.width / 2, y: side / 2 + (size.height - side) * .3 };
}
/** Moves the picture under the frame. `by` counts in frames: 1 is as far as the frame is wide. */
export const moveCrop = (crop: Crop, size: Size, by: Point) => fitCrop({ ...crop, x: crop.x - by.x * crop.side, y: crop.y - by.y * crop.side }, size);
/** Zooms. What is at `around`, counted in frames from the middle, stays where it is. */
export function zoomCrop(crop: Crop, size: Size, zoom: number, around: Point = { x: 0, y: 0 }): Crop {
  const side = shortSide(size) / between(zoom, 1, maxZoom(size));
  return fitCrop({ side, x: crop.x + around.x * (crop.side - side), y: crop.y + around.y * (crop.side - side) }, size);
}
