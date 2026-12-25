import path from 'node:path';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import vue from '@vitejs/plugin-vue';
import { defineConfig, type Plugin } from 'vite';
import { REMOTE_ORIGIN } from '../shared/remote-control.js';

// The phone page behind shared remote links: phone.html and src/remote, built into dist/phone. The public relay and
// the computer's own address both serve these files at their root. A phone on mobile data loads them in front of a
// church that waits, so the page is one script and one stylesheet, small, and without anything of the desktop's.
//   npx vite build --config vite.phone.config.ts      (after the desktop's build, which empties dist)

const LIMIT = 90 * 1024;
/** Each of these brings half the desktop along. */
const DESKTOP = /node_modules\/(?:\.pnpm\/)?(?:pinia|vue-router|reka-ui|@supabase|@powersync|@tiptap|@livekit)\b|frontend\/src\/(?:stores|views|components|composables|router|App\.vue|main\.ts|lib\/ws)/;
const compressed = (content: string | Uint8Array) => gzipSync(content, { level: 9 }).length;

/** The desktop's own font is ten times the size of this page, so phones use theirs. */
const font: Plugin = {
  name: 'lumen-phone-font', enforce: 'pre',
  transform(code, id) { if (id.endsWith('/src/styles/tokens.css')) return code.replace(/@font-face\s*{[^}]*}/, ''); },
};
/** Chat apps need the picture's whole address, and the file its name at the root of a site. */
const page: Plugin = {
  name: 'lumen-phone-page', enforce: 'post',
  transformIndexHtml: { order: 'post', handler: html => html.replace(/<!-- [\s\S]*?-->\n/, '').replace('content="/preview.png"', `content="${REMOTE_ORIGIN}/preview.png"`) },
  generateBundle(_options, bundle) { bundle['phone.html'].fileName = 'index.html'; },
};
const guard: Plugin = {
  name: 'lumen-phone-guard', enforce: 'post',
  generateBundle(_options, bundle) {
    const files = Object.values(bundle), scripts = files.filter(file => file.type === 'chunk'), styles = files.filter(({ fileName }) => fileName.endsWith('.css'));
    const strange = scripts.flatMap(({ modules }) => Object.keys(modules)).filter(id => DESKTOP.test(id.split(path.sep).join('/')));
    if (strange.length) this.error(`This belongs to the desktop, not to the phone page:\n${strange.join('\n')}`);
    if (scripts.length !== 1 || styles.length > 1) this.error(`The phone page has to be one script and one stylesheet, not ${[...scripts, ...styles].map(({ fileName }) => fileName).join(', ')}.`);
    const sizes = files.map(file => [file.fileName, compressed(file.type === 'chunk' ? file.code : file.source)] as const);
    sizes.push(['check.js', compressed(readFileSync(path.join(__dirname, 'public-phone/check.js')))]);
    const all = sizes.reduce((total, [, size]) => total + size, 0), kb = (size: number) => `${(size / 1024).toFixed(1)} KB`;
    const report = `The phone page is ${kb(all)} compressed, of at most ${kb(LIMIT)}: ${sizes.map(([name, size]) => `${name} ${kb(size)}`).join(', ')}`;
    if (all > LIMIT) this.error(report); else this.info(report);
  },
};

export default defineConfig({
  root: __dirname, publicDir: 'public-phone', cacheDir: 'node_modules/.vite-phone',
  plugins: [font, vue(), page, guard],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  define: { __VUE_OPTIONS_API__: 'false', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' },
  build: {
    outDir: 'dist/phone', target: ['safari15.4', 'chrome93'],
    // The page's policy has no place for files written into other files.
    assetsInlineLimit: 0, cssCodeSplit: false, modulePreload: false, reportCompressedSize: false,
    rollupOptions: { input: 'phone.html', output: { inlineDynamicImports: true } },
  },
});
