import type { MobileAccessIssue, MobileManagement, MobileNetworkLink } from '../../../../shared/mobile-controller';

export interface RemoteAccessStatus { title: string; detail: string; ready: boolean; canSetUp: boolean }

const isWindows = (platform: string) => /Win/i.test(platform);
const isMac = (platform: string) => /Mac/i.test(platform);

// Plain words for why phones can't connect. Never blame the operator's network
// unless the station really has none.
const issues: Record<MobileAccessIssue, { title: string; detail: string }> = {
  'not-set-up': { title: 'Phone access is off', detail: 'Turn it on once for this computer. Your network is fine.' },
  'address-changed': { title: 'Set up for another network', detail: 'Turn phone access on again for this network.' },
  expired: { title: 'Phone access expired', detail: 'Turn it on again, then trust it again on each phone.' },
  replaced: { title: 'Phone access needs a security update', detail: 'Turn it on again. On each phone, remove the old Lumen Local Mobile CA, then trust the new one.' },
  damaged: { title: 'Phone access needs repair', detail: 'Turn it on again to repair it.' },
  'no-network': { title: 'No network connected', detail: 'Connect this computer to a network or turn on its hotspot.' },
  'port-busy': { title: 'Phone access is blocked', detail: 'Another app is using port 4433. Close it, then try again.' },
  'port-reserved': { title: 'Phone access is blocked', detail: 'This computer won’t let Lumen use port 4433. Restart it, then try again.' },
};

export function remoteAccessStatus(management: MobileManagement | null, platform = ''): RemoteAccessStatus {
  if (!management) return { title: 'Connection unavailable', detail: 'Check the connection and try again.', ready: false, canSetUp: false };
  if (management.enabled) return { title: 'Ready on your network', ready: true, canSetUp: false,
    detail: management.networks?.some(network => network.hotspot) ? 'Phones can join your network or this computer’s hotspot.' : 'Keep phones on the same network as this computer.' };
  const copy = !management.issue ? { title: 'This computer only', detail: 'Use the local controller on this computer.' }
    // Hyper-V and WSL reserve port ranges on Windows; a restart usually frees them.
    : management.issue === 'port-reserved' && isWindows(platform) ? { ...issues['port-reserved'], detail: 'Windows has reserved port 4433. Restart the computer, then try again.' }
      : issues[management.issue];
  return { ...copy, ready: false, canSetUp: !!management.canSetUp };
}

export interface RemoteHelp { setup: string; send: string; firewall: string; blocked: string }

/**
 * The phone steps and this computer's firewall prompt, in the operating system's own words.
 * Lumen's engine is its bundled Node.js, so that is the name the firewall asks about.
 * Windows often treats a hotspot or a new network as Public, hence both boxes.
 */
export function remoteHelp(platform: string): RemoteHelp {
  if (isWindows(platform)) return {
    setup: 'One step on this computer. If Windows then asks about Node.js JavaScript Runtime, that’s Lumen: tick Private and Public networks, then choose Allow access.',
    send: 'then send it to the phone, for example by email to yourself.',
    firewall: 'If Windows asks about Node.js JavaScript Runtime, that’s Lumen: tick Private and Public networks, then choose Allow access.',
    blocked: 'Phones still can’t connect? In Windows Security › Firewall & network protection › Allow an app through firewall, choose Change settings, then tick Private and Public for Node.js JavaScript Runtime.',
  };
  if (isMac(platform)) return {
    setup: 'One step on this computer. Your network settings stay the same.',
    send: 'then AirDrop it to the phone.',
    firewall: 'If your Mac asks whether Lumen or “node” may accept incoming connections, choose Allow.',
    blocked: 'Phones still can’t connect? In System Settings › Network › Firewall › Options, allow incoming connections for Lumen and node.',
  };
  return {
    setup: 'One step on this computer. Your network settings stay the same.',
    send: 'then send it to the phone, for example by email to yourself.',
    firewall: 'If this computer’s firewall asks about Lumen or node, allow incoming connections.',
    blocked: 'Phones still can’t connect? Allow incoming connections on port 4433 in this computer’s firewall.',
  };
}

export const networkLabel = (link: MobileNetworkLink) => link.hotspot ? 'Computer hotspot' : 'Network';

/** The last four bytes are enough to compare by eye with the phone's profile details. */
export const fingerprintTail = (fingerprint?: string) => fingerprint?.split(':').slice(-4).join(':') ?? '';
