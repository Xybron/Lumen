import { randomInt } from 'node:crypto';
import dgram from 'node:dgram';
import os from 'node:os';
import { privateNetworks } from '../station-remote.js';
import { guard } from './guard.js';
import type { RemoteReach } from './types.js';

// From macOS 15 on everything Lumen sends to a phone on the same network is dropped until someone allows
// Local Network, and nobody says so. There is no way to ask macOS about it, only to try.

type Interfaces = NodeJS.Dict<os.NetworkInterfaceInfo[]>;
export const REACH_TIMES = {
  /** For one try. */
  answer: 1000,
  /** While it is blocked. The question may be open just now, or someone is in System Settings. */
  again: 3000, tries: 200,
};
export interface RemoteReachOptions {
  // For tests: a real socket makes macOS ask whoever sits at the computer.
  platform?: NodeJS.Platform; networks?(): Interfaces; socket?(): dgram.Socket; times?: typeof REACH_TIMES;
}

const numberOf = (address: string) => address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
const addressOf = (value: number) => [24, 16, 8, 0].map(shift => value >>> shift & 255).join('.');
/** One address on each network a phone can share, and a new one each time: the system remembers for a while who didn't
 * answer. Never this computer, and not where routers usually are, because macOS lets everything through to them. */
function someone(interfaces: Interfaces) {
  const entries = Object.values(interfaces).flatMap(list => list ?? []), own = new Set(entries.map(({ address }) => address));
  return privateNetworks(interfaces).flatMap(({ address }) => {
    const size = 2 ** 32 - numberOf(entries.find(entry => entry.address === address)!.netmask), first = numberOf(address) - numberOf(address) % size + 2, room = size - 4;
    if (room < 1) return [];
    const start = randomInt(room);
    for (let i = 0; i < room && i <= own.size; i++) { const found = addressOf(first + (start + i) % room); if (!own.has(found)) return [found]; }
    return [];
  });
}

export function createRemoteReach({ platform = process.platform, networks = () => os.networkInterfaces(), socket = () => dgram.createSocket('udp4'), times = REACH_TIMES }: RemoteReachOptions = {}): RemoteReach {
  let issue: RemoteReach['issue'] = null, testing: Promise<void> | undefined, again: NodeJS.Timeout | undefined, left = 0;

  /** Connecting raises the question and sends nothing. Only sending shows the answer, and each socket hears it once. */
  async function blocked(address: string) {
    const probe = socket(); let late: NodeJS.Timeout | undefined;
    try {
      return await new Promise<boolean>(resolve => {
        const over = (error?: Error | null) => resolve((error as NodeJS.ErrnoException | null | undefined)?.code === 'EHOSTUNREACH');
        late = setTimeout(over, times.answer);
        probe.on('error', over);
        probe.once('connect', guard('a try to reach the network', () => probe.send(Buffer.alloc(0), over), over));
        probe.connect(9, address);
      });
    } finally { clearTimeout(late); probe.close(); }
  }
  async function test() {
    const answers = await Promise.all(someone(networks()).map(address => blocked(address).catch(() => false)));
    // Any other error, or no network at all, is not macOS saying no.
    const found = answers.length && answers.every(Boolean) ? 'mac-permission' : null;
    if (found && !issue) console.warn('[remote] macOS keeps Lumen from reaching phones on this network.');
    issue = found; clearTimeout(again);
    if (issue && left-- > 0) { again = setTimeout(run, times.again); again.unref(); }
  }
  const run = () => testing ??= test().catch(() => {}).finally(() => { testing = undefined; });
  return {
    get issue() { return issue; },
    async check() { if (platform === 'darwin') { left = times.tries; await run(); } },
  };
}
