import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP, BlockList } from 'node:net';
import { loadBuffer } from 'cheerio';
import { ProductionError } from './production-store.js';

const blocked = new BlockList();
for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) blocked.addSubnet(address, prefix, 'ipv4');
const globalV6 = new BlockList(); globalV6.addSubnet('2000::', 3, 'ipv6');
blocked.addSubnet('2001::', 23, 'ipv6'); blocked.addSubnet('2001:db8::', 32, 'ipv6'); blocked.addSubnet('2002::', 16, 'ipv6'); blocked.addSubnet('3fff::', 20, 'ipv6');
export function publicAddress(address: string): boolean {
  const family = isIP(address);
  return family === 4 ? !blocked.check(address, 'ipv4') : family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}
export function lyricSourceURL(value: string): string | null {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port || isIP(url.hostname.replace(/^\[|\]$/g, '')) || !url.hostname.includes('.') || /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(url.hostname)) return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (/^utm_|^fbclid$/.test(key)) url.searchParams.delete(key);
    return url.href;
  } catch { return null; }
}

export function pastedLyricURL(value: string): string {
  let candidate = value.trim();
  if (!/^[a-z][a-z\d+.-]*:/i.test(candidate)) candidate = `https://${candidate}`;
  // Google sometimes copies a redirect wrapper rather than the page address.
  try {
    const wrapper = new URL(candidate);
    if (/^(?:www\.)?google\.(?:com|com\.gh|co\.uk)$/.test(wrapper.hostname) && wrapper.pathname === '/url') candidate = wrapper.searchParams.get('url') || wrapper.searchParams.get('q') || candidate;
  } catch { /* The common validator below provides the operator-facing error. */ }
  const source = lyricSourceURL(candidate);
  if (!source) throw new ProductionError(422, 'Paste a public lyrics page link starting with https://.');
  if (source.length > 1400) throw new ProductionError(422, 'This link is too long. Copy the page address without extra tracking information.');
  return source;
}

export function lyricPageMetadata(html: Buffer): string[] {
  const $ = loadBuffer(html);
  return [...new Set([
    $('meta[property="og:title"]').attr('content'), $('title').text(), $('h1').first().text(),
    $('meta[name="description"]').attr('content'), $('meta[property="og:description"]').attr('content'),
    $('[itemprop="byArtist"]').first().text(),
  ].map(value => value?.replace(/\s+/g, ' ').trim().slice(0, 1000)).filter((value): value is string => !!value))];
}

/** No browser, credentials or scripts. Validate every redirect and pin DNS to
 * the checked public address so a discovered URL cannot reach station services. */
export async function readLyricPage(source: string, signal?: AbortSignal): Promise<Buffer> {
  const abort = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15000)]);
  let next = source;
  for (let redirects = 0; redirects <= 3; redirects++) {
    abort.throwIfAborted();
    const safe = lyricSourceURL(next);
    if (!safe) throw new ProductionError(422, 'This source cannot be opened automatically.');
    const url = new URL(safe);
    const addresses = await dns.lookup(url.hostname, { all: true, verbatim: true });
    abort.throwIfAborted();
    if (!addresses.length || addresses.some(value => !publicAddress(value.address))) throw new ProductionError(422, 'This source cannot be opened automatically.');
    const pinned = addresses.find(value => value.family === 4) ?? addresses[0];
    const result = await new Promise<{ redirect?: string; body?: Buffer }>((resolve, reject) => {
      const request = (url.protocol === 'https:' ? https : http).get(url, {
        signal: abort, agent: false,
        lookup: (_host, options, callback) => {
          if (options.all) callback(null, [pinned]); else callback(null, pinned.address, pinned.family);
        },
        headers: { 'User-Agent': 'Lumen/1.0 (lyrics preview)', Accept: 'text/html, text/plain;q=0.8', 'Accept-Encoding': 'identity' },
      }, response => {
        if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0) && response.headers.location) {
          response.destroy();
          try { resolve({ redirect: new URL(response.headers.location, url).href }); }
          catch { reject(new ProductionError(422, 'This page returned an invalid link. Try another source.')); }
          return;
        }
        if (response.statusCode !== 200 || !/text\/(?:html|plain)|application\/xhtml\+xml/.test(response.headers['content-type'] ?? '') || (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) {
          response.destroy(); reject(new ProductionError(422, 'Lyrics from this page could not be imported. Open the source or try another result.')); return;
        }
        const chunks: Buffer[] = []; let length = 0;
        response.on('data', (chunk: Buffer) => {
          length += chunk.length;
          if (length > 2_000_000) request.destroy(new Error('Page too large')); else chunks.push(chunk);
        });
        response.on('end', () => resolve({ body: Buffer.concat(chunks) }));
        response.on('error', reject);
      });
      request.on('error', reject);
    });
    if (result.body) return result.body;
    next = result.redirect!;
  }
  throw new ProductionError(422, 'This source redirects too many times. Open the source or choose another result.');
}

/** Keep Unicode and source words intact; AI selects line indexes afterwards. */
export function lyricPageLines(html: Buffer): string[] {
  const $ = loadBuffer(html);
  $('script, style, noscript, nav, footer, header, aside, form, iframe, svg, button, [hidden], [aria-hidden="true"], .comments-area, #comments').remove();
  let root = $('[data-lyrics-container="true"]');
  if (!root.length) root = $('.lyricbox, .lyrics__content, #lyrics, .lyrics-body, .lyrics-text, .lyric-body, [itemprop="lyrics"]').first();
  if (!root.length) root = $('.entry-content, .post-content, article, main').first();
  if (!root.length) root = $('body');
  root.find('br').replaceWith('\n');
  root.find('p, div, li, h1, h2, h3, section, blockquote').append('\n');
  const lines = root.toArray().map(node => $(node).text()).join('\n').split(/\r?\n/).map(line => line.replace(/[\t\u00a0 ]+/g, ' ').trim()).filter(Boolean);
  let length = 0;
  return lines.filter(line => { length += line.length; return line.length <= 1800 && length <= 45000; }).slice(0, 700);
}
