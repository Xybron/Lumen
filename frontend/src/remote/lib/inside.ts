/** The computer's end of the way a direct connection found. */
export interface End { type: string; address: string }
/** Addresses that only work inside one network. */
const PRIVATE = [/^10\./, /^192\.168\./, /^172\.(?:1[6-9]|2\d|3[01])\./, /^169\.254\./, /^f[cd][\da-f]{2}:/i, /^fe[89ab][\da-f]:/i];
export const isPrivate = (address: string) => PRIVATE.some(range => range.test(address));

/** The network half of an IPv6 address: everyone behind one connection to the internet has the same. */
function network(address: string) {
  const [first, last] = address.toLowerCase().split('::').map(half => half ? half.split(':') : []);
  return [...first, ...last ? [...Array<string>(8 - first.length - last.length).fill('0'), ...last] : []].slice(0, 4).map(part => part.padStart(4, '0')).join(':');
}
/** Whether the connection stays inside the building. `here` is the kind of this phone's end, and `own` are its addresses,
 * as far as the browser tells them. */
export function staysInside(here: string, there: End, own: readonly string[]) {
  if (here === 'relay' || there.type !== 'host') return false;
  if (isPrivate(there.address)) return true;
  return there.address.includes(':') && own.some(address => address.includes(':') && network(address) === network(there.address));
}

/** candidate:<foundation> <component> <protocol> <priority> <address> <port> typ <type> … */
const CANDIDATE = /^candidate:\S+ \d+ (\S+) \d+ (\S+) (\d+) typ (\S+)/i;
export function readCandidate(line: string): (End & { port: number; udp: boolean }) | null {
  const [, protocol, address, port, type] = CANDIDATE.exec(line) ?? [];
  return type ? { type, address, port: Number(port), udp: protocol.toLowerCase() === 'udp' } : null;
}
