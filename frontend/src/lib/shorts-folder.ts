import type { ClipShortInfo } from '../../../shared/clips';
import type { ClipSaveHandle, ClipWritableFile } from './clip-delivery';
import { postText } from './short-edits';

type Permission = { mode: 'readwrite' };
interface FileHandle { getFile(): Promise<File>; createWritable(options?: { keepExistingData?: boolean }): Promise<ClipWritableFile> }
interface DirectoryHandle {
  readonly name: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
  queryPermission?(options: Permission): Promise<PermissionState>;
  requestPermission?(options: Permission): Promise<PermissionState>;
}
type DirectoryPicker = (options: { id?: string; mode?: 'read' | 'readwrite'; startIn?: string }) => Promise<DirectoryHandle>;
const picker = () => typeof window !== 'undefined' && window.isSecureContext ? (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker : undefined;

/** A folder the person chose once, for a batch of shorts. */
export interface ShortsFolder {
  readonly name: string;
  /** A file name not yet used in the folder or in this batch, free also with each companion extension (such as .txt). */
  reserve(filename: string, companions?: readonly string[]): Promise<string>;
  /** Created only when its export is ready to be written. */
  file(filename: string): ClipSaveHandle;
}
export const supportsShortsFolder = () => typeof picker() === 'function';

/** Call straight from a click: the browser needs the person's gesture. Null when cancelled. */
export function chooseShortsFolder(): Promise<ShortsFolder | null> {
  const open = picker();
  if (!open) return Promise.resolve(null);
  let request: Promise<DirectoryHandle>;
  try { request = open({ id: 'lumen-shorts', mode: 'readwrite', startIn: 'videos' }); }
  catch (cause) { return (cause as Error)?.name === 'AbortError' ? Promise.resolve(null) : Promise.reject(new Error('The folder could not be opened. Choose another folder.')); }
  return request.then(shortsFolder, cause => {
    if ((cause as Error)?.name === 'AbortError') return null;
    throw new Error('Lumen could not use that folder. Choose another folder.');
  });
}

export function shortsFolder(directory: DirectoryHandle): ShortsFolder {
  const taken = new Set<string>();
  const permission = (method: 'queryPermission' | 'requestPermission') => (options: Permission) => directory[method]?.(options) ?? Promise.resolve<PermissionState>('granted');
  return {
    name: directory.name,
    async reserve(filename, companions = []) {
      const dot = filename.lastIndexOf('.'), base = dot > 0 ? filename.slice(0, dot) : filename, extension = dot > 0 ? filename.slice(dot) : '';
      const exists = (name: string) => directory.getFileHandle(name).then(() => true, cause => { if ((cause as Error)?.name === 'NotFoundError') return false; throw cause; });
      for (let index = 1; index < 500; index++) {
        const stem = index === 1 ? base : `${base} ${index}`, names = [stem + extension, ...companions.map(companion => stem + companion)];
        if (names.some(name => taken.has(name)) || (await Promise.all(names.map(exists))).some(Boolean)) continue;
        for (const name of names) taken.add(name);
        return names[0]!;
      }
      throw new Error('This folder already has too many files with that name.');
    },
    file(name) {
      let handle: ReturnType<DirectoryHandle['getFileHandle']> | null = null;
      const open = () => handle ??= directory.getFileHandle(name, { create: true });
      return {
        name,
        createWritable: async options => (await open()).createWritable(options),
        getFile: async () => (await open()).getFile(),
        queryPermission: permission('queryPermission'),
        requestPermission: permission('requestPermission'),
      };
    },
  };
}

export const POST_EXTENSION = '.txt';
/**
 * The post text beside its video, under the same name, to open and paste
 * from a phone. The video's name must be reserved with POST_EXTENSION as a
 * companion. Returns the file's name.
 */
export async function saveShortPost(folder: ShortsFolder, video: string, short: Pick<ClipShortInfo, 'title' | 'caption' | 'hashtags'>) {
  const name = `${video.replace(/\.[^.]+$/, '')}${POST_EXTENSION}`, file = await folder.file(name).createWritable();
  try { await file.write(new TextEncoder().encode(`${postText(short, true)}\n`)); await file.close(); }
  catch (cause) { await file.abort?.(cause); throw cause; }
  return name;
}
