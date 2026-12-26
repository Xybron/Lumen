import { logoTile } from '../../../../shared/logo-tile.js';
import type { Crop } from './crop';

/** Why a chosen picture can't be used, in words for the person who chose it. */
export class PictureError extends Error {}

/** HEIC is offered too: a greyed-out file explains nothing, a message does. */
export const PICTURE_ACCEPT = 'image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif';
const MAX_BYTES = 25_000_000, LOGO = { width: 384, height: 192 };

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(bytes < 9_950_000 ? 1 : 0)} MB`;
export const isHeic = (file: Pick<File, 'name' | 'type'>) => /^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
export const isPicture = (file: Pick<File, 'name' | 'type'>) => file.type ? /^image\/(png|jpe?g|webp)$/i.test(file.type) : /\.(png|jpe?g|webp)$/i.test(file.name);

/** What is wrong with a file before it is even opened, or nothing. */
export function pictureProblem(file: Pick<File, 'name' | 'type' | 'size'>): string {
  if (!isPicture(file) && !isHeic(file)) return `“${file.name}” isn’t a picture Lumen can use. Choose a PNG, JPG or WebP file.`;
  if (file.size > MAX_BYTES) return `This picture is ${megabytes(file.size)}. Choose one of up to 25 MB.`;
  return '';
}

/** Opens a chosen picture the right way up. */
export async function openPicture(file: File): Promise<ImageBitmap> {
  const problem = pictureProblem(file);
  if (problem) throw new PictureError(problem);
  try { return await createImageBitmap(file); }
  catch {
    throw new PictureError(isHeic(file) ? 'Lumen can’t open this iPhone photo (HEIC) here. Save it as a JPG first, then choose that file.'
      : 'This picture could not be opened. It may be damaged. Choose another one.');
  }
}

export function surface(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width)); canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new PictureError('This picture could not be prepared. Close other windows and try again.');
  context.imageSmoothingQuality = 'high';
  return { canvas, context };
}

/** The part of a picture that isn't see-through, or null when there is none. */
export function visibleArea(pixels: Uint8ClampedArray, width: number, height: number) {
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 4 + 3] > 12) {
    if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; bottom = y;
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export interface PreparedLogo { data: string; tile: string | null }

/** A logo as Lumen keeps it: small, and without empty space around it, so it is as large as it can be in a small tile. */
export async function prepareLogo(file: File): Promise<PreparedLogo> {
  const bitmap = await openPicture(file);
  try {
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height)), whole = surface(bitmap.width * scale, bitmap.height * scale);
    const { width, height } = whole.canvas;
    whole.context.drawImage(bitmap, 0, 0, width, height);
    const area = visibleArea(whole.context.getImageData(0, 0, width, height).data, width, height);
    if (!area) throw new PictureError('This picture is empty. Choose another logo.');
    const fit = Math.min(1, LOGO.width / area.width, LOGO.height / area.height), logo = surface(area.width * fit, area.height * fit);
    logo.context.drawImage(whole.canvas, area.x, area.y, area.width, area.height, 0, 0, logo.canvas.width, logo.canvas.height);
    const pixels = logo.context.getImageData(0, 0, logo.canvas.width, logo.canvas.height);
    return { data: logo.canvas.toDataURL('image/png'), tile: logoTile(pixels.data, pixels.width, pixels.height) };
  } finally { bitmap.close(); }
}

/** A chosen photo, small enough to be dragged around smoothly. */
export async function preparePhoto(file: File): Promise<HTMLCanvasElement> {
  const bitmap = await openPicture(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height)), photo = surface(bitmap.width * scale, bitmap.height * scale);
    photo.context.drawImage(bitmap, 0, 0, photo.canvas.width, photo.canvas.height);
    return photo.canvas;
  } finally { bitmap.close(); }
}

/** The chosen part of a photo, ready to be sent. */
export async function cutPhoto(photo: HTMLCanvasElement, crop: Crop): Promise<Blob> {
  const { canvas, context } = surface(512, 512);
  // See-through pictures get the colour of the circle they are shown in.
  context.fillStyle = '#24262a'; context.fillRect(0, 0, 512, 512);
  context.drawImage(photo, crop.x - crop.side / 2, crop.y - crop.side / 2, crop.side, crop.side, 0, 0, 512, 512);
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', .92));
  if (!blob) throw new PictureError('This photo could not be prepared. Close other windows and try again.');
  return blob;
}
