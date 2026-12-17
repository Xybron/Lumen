import test from 'node:test';
import assert from 'node:assert/strict';
import { pdfDataFolder } from '../src/document-render-worker.js';

test('pdf.js data folders end in a forward slash on Windows and macOS', () => {
  // The installed Windows app reported: Invalid factory url "...\cmaps\" must include trailing slash.
  assert.equal(pdfDataFolder('C:\\Users\\Operator\\AppData\\Local\\Programs\\Lumen\\resources\\lumen\\backend\\node_modules\\pdfjs-dist\\cmaps'),
    'C:/Users/Operator/AppData/Local/Programs/Lumen/resources/lumen/backend/node_modules/pdfjs-dist/cmaps/');
  assert.equal(pdfDataFolder('C:\\Lumen\\pdfjs-dist\\standard_fonts\\'), 'C:/Lumen/pdfjs-dist/standard_fonts/');
  assert.equal(pdfDataFolder('/Applications/Lumen.app/Contents/Resources/lumen/backend/node_modules/pdfjs-dist/wasm'),
    '/Applications/Lumen.app/Contents/Resources/lumen/backend/node_modules/pdfjs-dist/wasm/');
});
