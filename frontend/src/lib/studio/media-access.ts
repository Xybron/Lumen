// The operating system's camera and microphone privacy switch, as the Lumen
// desktop app reads it. Browsers expose no such reading; they return undefined.
export type MediaAccessState = 'granted' | 'denied' | 'restricted' | 'not-determined' | 'unknown';
type MediaKind = 'microphone' | 'camera';

interface DesktopMediaAccess {
  status(kind: MediaKind): Promise<MediaAccessState>;
  openSettings(kind: MediaKind): Promise<boolean>;
}

function desktopMediaAccess(): DesktopMediaAccess | undefined {
  return typeof window === 'undefined' ? undefined : (window as Window & { lumenMediaAccess?: DesktopMediaAccess }).lumenMediaAccess;
}

export async function microphoneAccess(): Promise<MediaAccessState | undefined> {
  try { return await desktopMediaAccess()?.status('microphone'); } catch { return undefined; }
}

/** Denied by this user's switch, or restricted for the whole computer. */
export function accessBlocked(state: MediaAccessState | undefined) {
  return state === 'denied' || state === 'restricted';
}

export function canOpenPrivacySettings() { return !!desktopMediaAccess(); }

export async function openMicrophoneSettings(): Promise<boolean> {
  try { return await desktopMediaAccess()?.openSettings('microphone') ?? false; } catch { return false; }
}

const isWindows = (platform: string) => /Win/i.test(platform);

/** Where the switch lives, in the operating system's own words. */
export function microphoneSettingsSteps(platform: string) {
  return isWindows(platform)
    ? 'In Windows Settings › Privacy & security › Microphone, turn on Microphone access and Let desktop apps access your microphone'
    : 'In System Settings › Privacy & Security › Microphone, turn on Lumen, then quit and reopen Lumen';
}
export function privacySettingsLabel(platform: string) {
  return isWindows(platform) ? 'Open Windows settings' : 'Open System Settings';
}
