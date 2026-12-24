// Reads at most `limit` bytes, whatever Content-Length says or omits. Returns
// null when there is more, without keeping it.
export async function boundedText(body: ReadableStream<Uint8Array> | null, limit: number): Promise<string | null> {
  if (!body) return '';
  const reader = body.getReader(), decoder = new TextDecoder();
  let text = '', size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.length;
      if (size > limit) { await reader.cancel(); return null; }
      text += decoder.decode(value, { stream: true });
    }
  } finally { reader.releaseLock(); }
}
// Invisible characters that break a line or reverse text. Copying a name from
// another app can bring them along, so they are dropped rather than refused.
const invisible = /[\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g;
export const clean = (s: unknown, max: number) => {
  if (typeof s !== 'string' || /[\x00-\x1f]/.test(s)) return '';
  const text = s.replace(invisible, '').trim();
  return text.length <= max ? text : '';
};
