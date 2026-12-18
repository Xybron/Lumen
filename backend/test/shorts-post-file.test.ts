import test from 'node:test';
import assert from 'node:assert/strict';
import { POST_EXTENSION, saveShortPost, shortsFolder } from '../../frontend/src/lib/shorts-folder.js';
import { postText } from '../../frontend/src/lib/short-edits.js';

/** A folder in memory, shaped like the browser's directory handle. */
function directory(existing: string[] = []) {
  const files = new Map<string, string>(existing.map(name => [name, '']));
  const notFound = () => Object.assign(new Error('missing'), { name: 'NotFoundError' });
  return {
    files,
    handle: {
      name: 'Shorts',
      async getFileHandle(name: string, options?: { create?: boolean }) {
        if (!files.has(name) && !options?.create) throw notFound();
        if (!files.has(name)) files.set(name, '');
        return {
          getFile: async () => new File([files.get(name)!], name),
          createWritable: async () => {
            const parts: Uint8Array[] = [];
            return { write: async (data: Uint8Array) => { parts.push(data); }, close: async () => { files.set(name, Buffer.concat(parts).toString('utf8')); } };
          },
        };
      },
    },
  };
}
const short = { title: 'Gratitude opens doors', caption: 'Develop a spirit of gratitude for every blessing.', hashtags: ['faith', 'gratitude'] };

test('the post text pastes as the caption then its hashtags, and the saved file starts with the title', () => {
  assert.equal(postText(short), 'Develop a spirit of gratitude for every blessing.\n\n#faith #gratitude');
  assert.equal(postText(short, true), 'Gratitude opens doors\n\nDevelop a spirit of gratitude for every blessing.\n\n#faith #gratitude');
  assert.equal(postText({ title: 'Title', caption: ' ', hashtags: [] }, true), 'Title');
});

test('each short’s post is saved beside its video under the same name, never over another file', async () => {
  const folder = directory(['Gratitude opens doors.txt', 'Gratitude opens doors 3.mp4']), target = shortsFolder(folder.handle);
  // A post file of the plain name is already there, so the video and its post both take the next name free for both.
  const first = await target.reserve('Gratitude opens doors.mp4', [POST_EXTENSION]);
  assert.equal(first, 'Gratitude opens doors 2.mp4');
  assert.equal(await saveShortPost(target, first, short), 'Gratitude opens doors 2.txt');
  assert.equal(folder.files.get('Gratitude opens doors 2.txt'), `${postText(short, true)}\n`);
  assert.equal(folder.files.get('Gratitude opens doors.txt'), '');
  // A second short of the same title in the batch skips names taken in the folder or in the batch.
  const second = await target.reserve('Gratitude opens doors.mp4', [POST_EXTENSION]);
  assert.equal(second, 'Gratitude opens doors 4.mp4');
  assert.equal(await saveShortPost(target, second, short), 'Gratitude opens doors 4.txt');
  // Without a post, only the video's own name needs to be free.
  assert.equal(await shortsFolder(directory(['Clip.txt']).handle).reserve('Clip.mp4'), 'Clip.mp4');
});
