// Renders Lumen's built-in backgrounds from the shaders in scripts/background-art.
// Run on a Mac with Google Chrome after changing or adding an artwork:
//   node scripts/render-backgrounds.mjs [--only halo,silk] [--preview <folder>]
// It writes the full pictures and their thumbnails to frontend/public/backgrounds,
// and prints a matching color and gradient for background-presets.ts. Use those
// for a new artwork only: saved scenes find their picture by its gradient.
// --preview writes PNGs to another folder and leaves the app's pictures alone.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'backend/package.json'));
const { chromium } = require('playwright-core');
const sharp = require('sharp');
const art = path.join(root, 'scripts/background-art');
const option = name => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const chrome = process.env.LUMEN_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const width = 1920, height = 1080;
const only = option('--only')?.split(','), preview = option('--preview');
const names = (await fs.readdir(art)).filter(file => /^[a-z].*\.glsl$/.test(file)).map(file => file.slice(0, -5)).filter(name => !only || only.includes(name)).sort();
const common = await fs.readFile(path.join(art, '_common.glsl'), 'utf8');
/** `// include: glass` adds _glass.glsl, the parts several artworks share. */
const shared = async source => [common, ...await Promise.all([...source.matchAll(/^\/\/ include: (\w+)/gm)].map(([, name]) => fs.readFile(path.join(art, `_${name}.glsl`), 'utf8')))].join('\n');

/** Runs in the page. Supersampled float render, bloom, then grain and dither. */
function renderInPage({ common, source, width, height, ss, bloom, grain }) {
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('This renderer needs WebGL 2 with float targets.');
  gl.getExtension('OES_texture_float_linear');
  const vertex = '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}';
  const program = fragment => {
    const result = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, `#version 300 es\n${fragment}`]]) {
      const shader = gl.createShader(type); gl.shaderSource(shader, text); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(result, shader);
    }
    gl.linkProgram(result); if (!gl.getProgramParameter(result, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(result));
    return result;
  };
  const target = (w, h) => {
    const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
    const buffer = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, buffer, w, h };
  };
  const draw = (prog, out, uniforms, tiles = 1) => {
    gl.useProgram(prog); gl.bindFramebuffer(gl.FRAMEBUFFER, out?.buffer ?? null);
    const w = out?.w ?? width, h = out?.h ?? height; gl.viewport(0, 0, w, h);
    let unit = 0;
    for (const [name, value] of Object.entries(uniforms)) {
      const at = gl.getUniformLocation(prog, name);
      if (value?.texture) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, value.texture); gl.uniform1i(at, unit++); }
      else if (Array.isArray(value)) gl.uniform2f(at, ...value); else gl.uniform1f(at, value);
    }
    // Small tiles keep heavy shaders below the GPU's time limit.
    gl.enable(gl.SCISSOR_TEST);
    for (let y = 0; y < tiles; y++) for (let x = 0; x < tiles; x++) {
      const x0 = Math.floor(w * x / tiles), y0 = Math.floor(h * y / tiles);
      gl.scissor(x0, y0, Math.ceil(w * (x + 1) / tiles) - x0, Math.ceil(h * (y + 1) / tiles) - y0);
      gl.drawArrays(gl.TRIANGLES, 0, 3); if (tiles > 1) gl.finish();
    }
    gl.disable(gl.SCISSOR_TEST);
  };
  const head = 'precision highp float;precision highp int;out vec4 o;';
  const big = target(width * ss, height * ss), image = target(width, height);
  draw(program(`${common}\n${source}`), big, { uRes: [width, height], uSS: ss }, 10);
  draw(program(`${head}uniform sampler2D a;void main(){ivec2 p=ivec2(gl_FragCoord.xy)*${ss};vec3 c=vec3(0);for(int y=0;y<${ss};y++)for(int x=0;x<${ss};x++)c+=texelFetch(a,p+ivec2(x,y),0).rgb;o=vec4(c/float(${ss * ss}),1);}`), image, { a: big });
  // Bloom: progressively wider blurs of the finished picture.
  const blur = program(`${head}uniform sampler2D a;uniform vec2 d;void main(){vec2 s=1./vec2(textureSize(a,0));vec2 uv=gl_FragCoord.xy*s;vec3 c=vec3(0);float w=0.;for(int i=-12;i<=12;i++){float g=exp(-float(i*i)/50.);c+=texture(a,uv+d*s*float(i)).rgb*g;w+=g;}o=vec4(c/w,1);}`);
  const copy = program(`${head}uniform sampler2D a;uniform vec2 r;void main(){o=texture(a,gl_FragCoord.xy/r);}`);
  let previous = image; const levels = [];
  for (const scale of [2, 4, 8, 16]) {
    const w = Math.ceil(width / scale), h = Math.ceil(height / scale), one = target(w, h), two = target(w, h);
    draw(copy, one, { a: previous, r: [w, h] }); draw(blur, two, { a: one, d: [1, 0] }); draw(blur, one, { a: two, d: [0, 1] });
    levels.push(one); previous = one;
  }
  draw(program(`${head}uniform sampler2D a,b0,b1,b2,b3;uniform vec2 r;uniform float bloom,grain;
    uint pcg(uint v){uint s=v*747796405u+2891336453u;uint w=((s>>((s>>28u)+4u))^s)*277803737u;return(w>>22u)^w;}
    float h(ivec2 p,uint k){return float(pcg(uint(p.x+64)+pcg(uint(p.y+64)+pcg(k))))/4294967295.;}
    float n(ivec2 p,uint k){return h(p,k)+h(p,k+1u)+h(p,k+2u)+h(p,k+3u)-2.;}
    void main(){vec2 uv=gl_FragCoord.xy/r;ivec2 p=ivec2(gl_FragCoord.xy);
      vec3 c=texture(a,uv).rgb;c=mix(c,(texture(b0,uv).rgb+texture(b1,uv).rgb+texture(b2,uv).rgb+texture(b3,uv).rgb)*.25,bloom);
      // Leave the picture alone up to a bright value, then roll off softly.
      vec3 k=vec3(.55);c=mix(c,k+(1.-k)*(1.-exp(-(c-k)/(1.-k))),step(k,c));
      c=mix(c*12.92,1.055*pow(max(c,0.),vec3(1./2.4))-.055,step(.0031308,c));
      // Soft film grain, slightly larger than a pixel so a stream keeps it.
      float g=0.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++)g+=n(p+ivec2(x,y),11u)*(x==0&&y==0?1.:x==0||y==0?.5:.25);
      float l=dot(c,vec3(.299,.587,.114));c+=g*.55*grain*mix(.6,1.,smoothstep(0.,.22,l))/255.;
      c+=(vec3(h(p,31u),h(p,37u),h(p,41u))-vec3(h(p,43u),h(p,47u),h(p,53u)))/255.;
      o=vec4(clamp(c,0.,1.),1);}`), null, { a: image, b0: levels[0], b1: levels[1], b2: levels[2], b3: levels[3], r: [width, height], bloom, grain });
  const pixels = new Uint8Array(width * height * 4); gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  let text = ''; for (let i = 0; i < pixels.length; i += 32768) text += String.fromCharCode(...pixels.subarray(i, i + 32768));
  return btoa(text);
}

/** `// bloom: 0.2` and `// grain: 3` lines at the top of a shader tune its finish. */
const setting = (source, name, fallback) => Number(source.match(new RegExp(`^// ${name}: ([\\d.]+)`, 'm'))?.[1] ?? fallback);
const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const finished = [];
try {
  const page = await browser.newPage(); await page.goto('about:blank');
  for (const name of names) {
    const source = await fs.readFile(path.join(art, `${name}.glsl`), 'utf8'), started = Date.now();
    let data;
    try { data = await page.evaluate(renderInPage, { common: await shared(source), source, width, height, ss: setting(source, 'samples', 2), bloom: setting(source, 'bloom', .12), grain: setting(source, 'grain', 2.2) }); }
    catch (error) { console.error(`${name}: ${String(error.message).slice(0, 900)}`); process.exitCode = 1; continue; }
    const image = await sharp(Buffer.from(data, 'base64'), { raw: { width, height, channels: 4 } }).flip().removeAlpha().raw().toBuffer();
    finished.push({ name, image }); console.log(`${name} ${Date.now() - started} ms`);
  }
} finally { await browser.close(); }

const raw = { raw: { width, height, channels: 3 } };
if (preview) {
  await fs.mkdir(preview, { recursive: true });
  await Promise.all(finished.map(({ name, image }) => sharp(image, raw).png({ compressionLevel: 3 }).toFile(path.join(preview, `${name}.png`))));
} else {
  const folder = path.join(root, 'frontend/public/backgrounds'), small = path.join(folder, 'small');
  await fs.mkdir(small, { recursive: true });
  await Promise.all(finished.map(async ({ name, image }) => {
    // JPEG at this quality keeps the grain that hides banding. AVIF and WebP
    // smooth it away in the dark, and the steps come back on a big screen.
    await sharp(image, raw).jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toFile(path.join(folder, `${name}.jpg`));
    await sharp(image, raw).resize(480, 270).jpeg({ quality: 84, chromaSubsampling: '4:4:4' }).toFile(path.join(small, `${name}.jpg`));
  }));
  for (const { name, image } of finished) console.log(name, await match(image));
}

/** The average color and the straight gradient closest to a picture. It shows
 * until the picture has loaded, and wherever there is none. */
async function match(image) {
  const w = 96, h = 54, stops = 5, { data } = await sharp(image, raw).resize(w, h).raw().toBuffer({ resolveWithObject: true });
  const mean = [0, 1, 2].map(c => { let sum = 0; for (let i = c; i < data.length; i += 3) sum += data[i]; return sum / (w * h); });
  const hex = color => `#${color.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
  let best;
  for (let angle = 0; angle < 180; angle += 5) {
    const dx = Math.sin(angle * Math.PI / 180), dy = -Math.cos(angle * Math.PI / 180), length = Math.abs(w * dx) + Math.abs(h * dy);
    // Least squares: every pixel lies between two stops. The small weight on
    // the average keeps a corner stop with few pixels from running away.
    const m = Array.from({ length: stops }, (_, i) => Array.from({ length: stops + 3 }, (_, j) => j < stops ? (i === j ? 6 : 0) : 6 * mean[j - stops]));
    const at = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const t = Math.min(.9999, Math.max(0, ((x + .5 - w / 2) * dx + (y + .5 - h / 2) * dy) / length + .5)) * (stops - 1), i = Math.floor(t), f = t - i, p = (y * w + x) * 3;
      at.push([i, f]); m[i][i] += (1 - f) ** 2; m[i][i + 1] += f * (1 - f); m[i + 1][i] += f * (1 - f); m[i + 1][i + 1] += f * f;
      for (let c = 0; c < 3; c++) { m[i][stops + c] += (1 - f) * data[p + c]; m[i + 1][stops + c] += f * data[p + c]; }
    }
    for (let i = 0; i < stops; i++) for (let j = 0; j < stops; j++) if (j !== i) { const k = m[j][i] / m[i][i]; for (let c = i; c < stops + 3; c++) m[j][c] -= k * m[i][c]; }
    const colors = m.map((row, i) => [0, 1, 2].map(c => Math.min(255, Math.max(0, row[stops + c] / row[i])))); let error = 0;
    at.forEach(([i, f], n) => { for (let c = 0; c < 3; c++) error += (colors[i][c] * (1 - f) + colors[i + 1][c] * f - data[n * 3 + c]) ** 2; });
    if (!best || error < best.error) best = { error, angle, colors };
  }
  return `color: '${hex(mean)}', gradient: 'linear-gradient(${best.angle}deg, ${best.colors.map((color, i) => `${hex(color)} ${100 * i / (stops - 1)}%`).join(', ')})'`;
}
