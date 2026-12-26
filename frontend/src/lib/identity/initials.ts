const SMALL = new Set(['a', 'an', 'and', 'at', 'by', 'de', 'for', 'in', 'of', 'on', 'the', 'to', '&']);

/** Two letters for a name: "Word of Life Christian Centre" becomes WL. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/[\s\-–—]+/).filter(word => /[\p{L}\p{N}]/u.test(word)), telling = words.filter(word => !SMALL.has(word.toLowerCase()));
  return (telling.length ? telling : words).slice(0, 2).map(word => [...word.replace(/^[^\p{L}\p{N}]+/u, '')][0] ?? '').join('').toUpperCase() || '·';
}
