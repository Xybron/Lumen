// Portable, offline gradients supported by both CSS previews and the canvas.
const gradient = /^linear-gradient\(\s*-?\d+(?:\.\d+)?deg\s*,\s*#[\da-f]{6}\s+\d+(?:\.\d+)?%(?:\s*,\s*#[\da-f]{6}\s+\d+(?:\.\d+)?%){1,15}\s*\)$/i;
export function isBackgroundGradient(value) {
  return typeof value === 'string' && value.length <= 2000 && gradient.test(value);
}
