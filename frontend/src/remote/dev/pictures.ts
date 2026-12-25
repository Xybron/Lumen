import { multiviewCanvasSize, MULTIVIEW_COLUMNS, MULTIVIEW_TILE_HEIGHT as H, MULTIVIEW_TILE_WIDTH as W } from '../../../../shared/multiview-layout';

// Moving pictures for the two videos, drawn here instead of filmed.
type Paint = CanvasRenderingContext2D;
export interface Shot { look: string; name: string; words: string }

function wash(c: Paint, from: string, to: string) { const fill = c.createLinearGradient(0, 0, W * .4, H); fill.addColorStop(0, from); fill.addColorStop(1, to); c.fillStyle = fill; c.fillRect(0, 0, W, H); }
function person(c: Paint, x: number, y: number, size: number, color: string) {
  c.fillStyle = color; c.beginPath(); c.arc(x, y, size * .3, 0, 7); c.fill();
  c.beginPath(); c.ellipse(x, y + size * 1.05, size * .62, size * .72, 0, Math.PI, 0); c.lineTo(x + size * .62, H); c.lineTo(x - size * .62, H); c.fill();
}
function beams(c: Paint, t: number, color: string) {
  c.fillStyle = color;
  for (let at = 0; at < 5; at++) { const x = 30 + at * 65, way = Math.sin(t / 1400 + at) * 40; c.beginPath(); c.moveTo(x - 4, 0); c.lineTo(x + 4, 0); c.lineTo(x + way + 34, H); c.lineTo(x + way - 34, H); c.fill(); }
}
function write(c: Paint, text: string, color: string, size: number, y: number, most = 5) {
  c.fillStyle = color; c.font = `600 ${size}px system-ui`; c.textAlign = 'center'; c.textBaseline = 'middle';
  const lines: string[] = [];
  for (const line of text.split('\n')) { let now = ''; for (const word of line.split(' ')) { const next = now ? `${now} ${word}` : word; if (c.measureText(next).width > W - 44) { lines.push(now); now = word; } else now = next; } lines.push(now); }
  lines.slice(0, most).forEach((line, at, all) => c.fillText(line, W / 2, y + (at - (all.length - 1) / 2) * size * 1.35));
}
function draw(c: Paint, { look, name, words }: Shot, t: number) {
  switch (look) {
    case 'stage': wash(c, '#1b1238', '#4a1f48'); beams(c, t, '#ffb7e01f'); c.fillStyle = '#0d0a16'; c.fillRect(0, 150, W, 30); [70, 118, 160, 205, 250].forEach((x, at) => person(c, x, 96 + at % 2 * 6 + Math.sin(t / 300 + at) * 1.5, 24, '#0d0a16')); break;
    case 'band': wash(c, '#3b1420', '#141a3b'); beams(c, t, '#ffd48a22'); person(c, 105 + Math.sin(t / 400) * 3, 78, 44, '#0c0a14'); person(c, 215, 92, 34, '#14101d'); break;
    case 'speaker': wash(c, '#2e3344', '#15171f'); c.fillStyle = '#ffffff10'; c.beginPath(); c.arc(170, 70, 82, 0, 7); c.fill(); person(c, 165 + Math.sin(t / 700) * 4, 66, 62, '#8a6a58'); c.fillStyle = '#20242f'; c.beginPath(); c.ellipse(165 + Math.sin(t / 700) * 4, 176, 48, 62, 0, 0, 7); c.fill(); break;
    case 'white': c.fillStyle = '#fff'; c.fillRect(0, 0, W, H); write(c, words || name, '#1d2430', 24, H / 2, 3); break;
    default: wash(c, look === 'lyrics' ? '#33204a' : look === 'notes' ? '#1d2a26' : '#12263f', look === 'lyrics' ? '#14304a' : '#0d1117'); write(c, words, '#fff', words.length > 120 ? 14 : 18, H / 2);
  }
}

/** `shots` are the scenes in Studio's order, and `now` is the one on Program. */
export function createPictures(program: HTMLVideoElement, tiles: HTMLVideoElement, shots: () => Shot[], now: () => Shot | null) {
  const live = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), all = document.createElement('canvas'), started = performance.now();
  const control = { running: true, order: shots, play() { for (const video of [program, tiles]) void video.play().catch(() => {}); } };
  function frame() {
    if (!control.running) return;
    const t = performance.now() - started, c = live.getContext('2d', { alpha: false })!, on = now();
    c.setTransform(2, 0, 0, 2, 0, 0); if (on) draw(c, on, t); else { c.fillStyle = '#000'; c.fillRect(0, 0, W, H); }
  }
  function frames() {
    if (!control.running) return;
    const list = control.order(), size = multiviewCanvasSize(Math.max(1, list.length)), c = all.getContext('2d', { alpha: false })!, t = performance.now() - started;
    if (all.width !== size.width || all.height !== size.height) Object.assign(all, size);
    c.fillRect(0, 0, size.width, size.height); // Without scenes too: a page isn't loaded before its videos have a frame.
    list.forEach((shot, at) => { c.save(); c.translate(at % MULTIVIEW_COLUMNS * W, Math.floor(at / MULTIVIEW_COLUMNS) * H); c.beginPath(); c.rect(0, 0, W, H); c.clip(); draw(c, shot, t); c.restore(); });
  }
  frame(); frames();
  const timers = [setInterval(frame, 1000 / 15), setInterval(frames, 1000 / 7.5)];
  for (const [video, canvas, fps] of [[program, live, 15], [tiles, all, 7.5]] as const) video.srcObject = canvas.captureStream(fps);
  control.play();
  return { control, stop: () => timers.forEach(clearInterval) };
}
