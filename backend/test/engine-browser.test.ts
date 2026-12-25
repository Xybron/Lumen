import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { ENGINE_CONTEXT, engineArguments, PLAYWRIGHT_DISABLED } from '../src/engine-browser.js';

const features = (platform: NodeJS.Platform) => engineArguments(platform).filter(argument => argument.startsWith('--disable-features=')).map(argument => argument.slice(19).split(','));

test('the engine keeps every feature off that Playwright turns off', async () => {
  const root = path.dirname(createRequire(import.meta.url).resolve('playwright-core/package.json'));
  const bundle = await fs.readFile(path.join(root, 'lib/coreBundle.js'), 'utf8');
  const list = bundle.match(/disabledFeatures = \[([\s\S]*?)\]\.filter\(Boolean\)/)?.[1];
  assert.ok(list, 'Playwright keeps its list somewhere else now: compare engine-browser.ts by hand and update this test');
  assert.deepEqual([...PLAYWRIGHT_DISABLED].sort(), [...list.matchAll(/^\s*"(\w+)"/gm)].map(match => match[1]).sort());
});

test('Chrome only reads one list, so there is exactly one', () => {
  for (const platform of ['darwin', 'win32'] as const) {
    const lists = features(platform);
    assert.equal(lists.length, 1);
    assert.ok(PLAYWRIGHT_DISABLED.every(name => lists[0].includes(name)));
    assert.ok(lists[0].includes('WebRtcHideLocalIpsWithMdns'));
    assert.equal(lists[0].includes('webrtc-hw-encoding'), platform === 'darwin');
  }
});

test('the engine may offer every network this computer is on', () => assert.deepEqual(ENGINE_CONTEXT.permissions, ['microphone']));
