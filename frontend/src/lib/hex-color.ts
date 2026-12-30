/** Any colour Lumen saves, as the #rrggbb a colour field shows. */
export function hexColor(color: string): string {
  const short = color.match(/^#([\da-f])([\da-f])([\da-f])$/i), rgb = color.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
  if (short) return '#' + short.slice(1).map(digit => digit + digit).join('').toLowerCase();
  if (rgb) return '#' + rgb.slice(1, 4).map(value => Math.min(255, Number(value)).toString(16).padStart(2, '0')).join('');
  return /^#[\da-f]{6}/i.test(color) ? color.slice(0, 7).toLowerCase() : '#ffffff';
}
/** What someone typed or pasted as a colour code, with or without the #. Null when it is none. */
export function typedColor(text: string): string | null {
  const code = text.trim().replace(/^#/, '');
  return /^(?:[\da-f]{3}|[\da-f]{6})$/i.test(code) ? hexColor('#' + code) : null;
}
