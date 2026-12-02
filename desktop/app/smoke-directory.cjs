'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function validateSmokeDirectory(directory, temporaryDirectory = os.tmpdir()) {
  const invalid = () => new Error('Desktop smoke tests require their own lumen-desktop-smoke-* temporary directory.');
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw invalid();
  // The native resolver expands Windows 8.3 aliases (RUNNER~1) as well as
  // symlinks. The JS resolver may preserve that alias for the temp root while
  // promises.realpath returns the long name for its child.
  const canonical = fs.realpathSync.native(directory);
  const temporary = fs.realpathSync.native(temporaryDirectory);
  const relative = path.relative(temporary, canonical);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)
    || !path.basename(canonical).startsWith('lumen-desktop-smoke-') || !fs.statSync(canonical).isDirectory()) throw invalid();
  return canonical;
}

module.exports = { validateSmokeDirectory };
