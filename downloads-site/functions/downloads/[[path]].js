// Public, read-only delivery. Upload credentials never enter this deployment.
const keyPattern = /^v(\d+\.\d+\.\d+)\/Lumen-\1-(?:mac-(?:arm64|x64)\.dmg|win-x64-setup\.exe)$/;
const noCache = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

function failure(status, message, headers = {}) {
  return new Response(message, { status, headers: { ...noCache, ...headers } });
}

function byteRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value || '');
  // Ignore unsupported units and multipart ranges, as allowed by HTTP.
  if (!match || (!match[1] && !match[2])) return null;
  const first = match[1] ? Number(match[1]) : null;
  const last = match[2] ? Number(match[2]) : null;
  if ((first !== null && !Number.isSafeInteger(first)) ||
      (last !== null && !Number.isSafeInteger(last))) return false;
  if (first === null) {
    if (!last || !size) return false;
    return { offset: Math.max(0, size - last), length: Math.min(last, size) };
  }
  if (first >= size || (last !== null && last < first)) return false;
  return { offset: first, length: Math.min(last ?? size - 1, size - 1) - first + 1 };
}

export async function onRequest({ request, env, params }) {
  if (!['GET', 'HEAD'].includes(request.method))
    return failure(405, 'Method not allowed', { Allow: 'GET, HEAD' });
  const key = Array.isArray(params.path) ? params.path.join('/') : params.path;
  if (typeof key !== 'string' || !keyPattern.test(key)) return failure(404, 'Installer not found');
  if (!env.INSTALLERS) return failure(503, 'Downloads are temporarily unavailable', { 'Retry-After': '60' });

  try {
    const object = await env.INSTALLERS.head(key);
    if (!object) return failure(404, 'Installer not found');
    const sha256 = object.customMetadata?.sha256;
    if (!/^[a-f0-9]{64}$/.test(sha256 || '')) return failure(503, 'Installer verification is pending');
    const etag = `"${sha256}"`;
    const modified = object.uploaded.toUTCString();
    const headers = new Headers({
      'Content-Type': key.endsWith('.dmg') ? 'application/x-apple-diskimage' : 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${key.split('/').pop()}"`,
      'Content-Length': String(object.size),
      'Accept-Ranges': 'bytes',
      'ETag': etag,
      'Last-Modified': modified,
      'X-Checksum-Sha256': sha256,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=3600, no-transform',
    });
    const matches = (value) => value?.split(',').some(part => part.trim().replace(/^W\//, '') === etag || part.trim() === '*');
    if (request.headers.has('If-Match') && !matches(request.headers.get('If-Match')))
      return failure(412, 'Installer changed; restart the download');
    const noneMatch = request.headers.get('If-None-Match');
    if (matches(noneMatch) || (!noneMatch && request.headers.has('If-Modified-Since') &&
        Date.parse(request.headers.get('If-Modified-Since')) >= Date.parse(modified))) {
      headers.delete('Content-Length');
      return new Response(null, { status: 304, headers });
    }
    if (request.method === 'HEAD') return new Response(null, { headers });

    const ifRange = request.headers.get('If-Range');
    const range = !ifRange || ifRange === etag || Date.parse(ifRange) >= Date.parse(modified)
      ? byteRange(request.headers.get('Range'), object.size) : null;
    if (range === false) return failure(416, 'Requested range is unavailable', { 'Content-Range': `bytes */${object.size}` });
    // Pin the body to the object we inspected; do not mix metadata across replacements.
    const result = await env.INSTALLERS.get(key, {
      onlyIf: { etagMatches: object.etag },
      ...(range ? { range } : {}),
    });
    if (!result || !('body' in result)) return failure(503, 'Installer changed; retry the download', { 'Retry-After': '5' });
    if (range) {
      headers.set('Content-Length', String(range.length));
      headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
    }
    // Stream directly from R2. Never buffer an installer in the function's memory.
    return new Response(result.body, { status: range ? 206 : 200, headers });
  } catch {
    return failure(503, 'Downloads are temporarily unavailable', { 'Retry-After': '60' });
  }
}
