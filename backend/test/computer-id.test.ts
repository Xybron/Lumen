import test from 'node:test';
import assert from 'node:assert/strict';
import { avatarSeed } from '../src/people.js';
import { computerId, hashComputer, usableId } from '../src/computer-id.js';

test('a computer is named by a hash of its hardware ID, the same every time', async () => {
  const id = await computerId();
  if (['darwin', 'win32'].includes(process.platform)) assert.match(id!, /^[0-9a-f]{64}$/);
  assert.equal(await computerId(), id);
  assert.equal(usableId(' 9C5B94B1-35AD-49BB-B118-8E8FC24ABF80\r\n'), '9c5b94b1-35ad-49bb-b118-8e8fc24abf80');
  assert.doesNotMatch(hashComputer('9c5b94b1-35ad-49bb-b118-8e8fc24abf80'), /9c5b94b1/);
});
test('the account picker of the desktop app draws the same picture (desktop/test/spaces.test.cjs)', () => {
  assert.equal(avatarSeed('media@church.test'), '108148686a25be9fa04c4c2c');
});
test('placeholder IDs that many boards share are not a computer', () => {
  for (const id of ['', 'To be filled by O.E.M.', '00000000-0000-0000-0000-000000000000', 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF', '03000200-0400-0500-0006-000700080009']) assert.equal(usableId(id), null, id);
});
