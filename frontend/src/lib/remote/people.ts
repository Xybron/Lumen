// The station's rule (remoteAddress in backend/src/remote/codes.ts), or it would refuse a whole list for one address that
// looked right here.
const ADDRESS = /^(?=.{1,64}@)(?=.{1,254}$)[a-z0-9_'+-]+(?:\.[a-z0-9_'+-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

/**
 * Reads what someone typed or pasted from a message, a contact card or a spreadsheet: commas, semicolons, spaces
 * and new lines, with or without names. `rest` is what looks like a mistake, so they can correct it.
 */
export function readAddresses(text: string): { people: string[]; rest: string } {
  const people = new Set<string>(), rest: string[] = [];
  for (const line of text.normalize('NFKC').split(/[,;\n\r\t]+/)) {
    const words = line.trim().split(/\s+/).filter(Boolean);
    const read = words.map(word => ({ word, address: word.toLowerCase().replace(/^[<("'[]*(?:mailto:)?/, '').replace(/[>)"'\].]*$/, '') }));
    const found = read.filter(item => ADDRESS.test(item.address));
    for (const item of found) people.add(item.address);
    // "Ruth Smith <ruth@example.com>": the name is fine to skip. Without an address on the line, nothing is.
    const wrong = found.length ? read.filter(item => item.word.includes('@') && !found.includes(item)) : read;
    if (wrong.length) rest.push(wrong.map(item => item.word).join(' '));
  }
  return { people: [...people], rest: rest.join(', ') };
}
