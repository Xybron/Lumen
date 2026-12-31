/** What a part of a song is called, or nothing when its name only counts, like "Section 3" or "Verse 1 (continued 2)".
 * Lists show the number and the words of such a part, and no screen ever says "Section 3". */
export function partName(label) {
  const name = label.trim().replace(/\s*:$/, '');
  return /^(?:section|slide) ?\d*$|\(continued(?: \d+)?\)$/i.test(name) ? '' : name;
}
