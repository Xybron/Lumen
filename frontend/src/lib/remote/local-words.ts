import type { RemoteLocalIssue } from '../../../../shared/remote-control';

// Lumen's own screen is on the computer that phones connect to, so its platform is that computer's.
const isWindows = (platform: string) => /Win/i.test(platform);
/** Never blames the network unless this computer really has none. */
export function localIssueWords(issue: RemoteLocalIssue, platform: string): { title: string; message: string } {
  switch (issue) {
    case 'not-set-up': return { title: 'Not set up yet', message: 'Set it up once on this computer. Your network settings stay the same.' };
    case 'address-changed': return { title: 'This computer is on another network', message: 'Set it up again for this network.' };
    case 'expired': return { title: 'The certificate has expired', message: 'Set it up again, then trust the new certificate on each phone.' };
    case 'replaced': return { title: 'The certificate needs a security update', message: 'Set it up again. On each phone, remove the old Lumen Local Mobile CA, then trust the new one.' };
    case 'damaged': return { title: 'The certificate is damaged', message: 'Set it up again to repair it.' };
    case 'no-network': return { title: 'No network connected', message: 'Connect this computer to a network or turn on its hotspot.' };
    case 'port-busy': return { title: 'Another app is in the way', message: 'It uses port 4433. Close it, then check again.' };
    // Hyper-V and WSL reserve port ranges on Windows; a restart usually frees them.
    case 'port-reserved': return { title: isWindows(platform) ? 'Windows has reserved port 4433' : 'This computer won’t let Lumen use port 4433', message: 'Restart the computer, then check again.' };
  }
}
/** The computer's own question, in the operating system's words. Lumen's engine is its bundled Node.js, so that is the
 * name the firewall asks about. Windows often treats a hotspot or a new network as Public, hence both boxes. */
export function firewallWords(platform: string): { ask: string; blocked: string } {
  if (isWindows(platform)) return {
    ask: 'If Windows asks about Node.js JavaScript Runtime, that’s Lumen: tick Private and Public networks, then choose Allow access.',
    blocked: 'Phones still can’t connect? In Windows Security › Firewall & network protection › Allow an app through firewall, choose Change settings, then tick Private and Public for Node.js JavaScript Runtime.',
  };
  if (/Mac/i.test(platform)) return {
    ask: 'If your Mac asks whether Lumen or “node” may accept incoming connections, choose Allow.',
    blocked: 'Phones still can’t connect? In System Settings › Network › Firewall › Options, allow incoming connections for Lumen and node.',
  };
  return { ask: 'If this computer’s firewall asks about Lumen or node, allow incoming connections.', blocked: 'Phones still can’t connect? Allow incoming connections on port 4433 in this computer’s firewall.' };
}
/** Enough to compare by eye with what the phone shows about the certificate. */
export const fingerprintTail = (fingerprint: string) => fingerprint.split(':').slice(-4).join(':');
