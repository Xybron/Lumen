import test from 'node:test';
import assert from 'node:assert/strict';
import { describeError, formatFileSize } from '../../frontend/src/lib/errors.js';

test('operator-facing failures pass through and internal ones get a plain explanation with details', () => {
  const fallback = 'Lumen could not prepare these slides.';
  assert.deepEqual(describeError(new Error('This PDF is password protected. Export an unlocked copy and try again.'), fallback),
    { message: 'This PDF is password protected. Export an unlocked copy and try again.', details: '' });
  const windows = 'Invalid factory url: "C:\\Users\\Operator\\AppData\\Local\\Programs\\Lumen\\resources\\lumen\\backend\\node_modules\\pdfjs-dist\\cmaps\\" must include trailing slash.';
  assert.deepEqual(describeError(windows, fallback), { message: fallback, details: windows });
  assert.equal(describeError(new TypeError("Cannot read properties of undefined (reading 'pages')"), fallback).message, fallback);
  assert.equal(describeError(new Error('ENOENT: no such file or directory, open /tmp/x'), fallback).message, fallback);
  assert.deepEqual(describeError(undefined, fallback), { message: fallback, details: '' });
  assert.deepEqual(describeError('   ', fallback), { message: fallback, details: '' });
});

test('file sizes read naturally', () => {
  assert.equal(formatFileSize(300), '1 KB');
  assert.equal(formatFileSize(512 * 1024), '512 KB');
  assert.equal(formatFileSize(2.5 * 1024 * 1024), '2.5 MB');
  assert.equal(formatFileSize(48 * 1024 * 1024), '48 MB');
  assert.equal(formatFileSize(Number.NaN), '');
});
