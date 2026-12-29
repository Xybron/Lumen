// Which microphone an input really uses, and which one belongs to a camera.
//
// Browsers name every device but say little about which ones belong together:
// - "default" (and "communications" on Windows) is not a device. It stands for
//   whichever microphone the computer prefers at that moment.
// - A camera's groupId is only the browser's guess, and Chrome gives up when
//   one device offers several sounds, such as a mixer's main mix and its chat.
// So a camera is matched by its USB hardware code and its name as well. No rule
// here knows a brand.
export type InputDevice = Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'groupId' | 'label'>;

/** An entry that follows the computer's sound settings instead of naming a device. */
export const isStandIn = (deviceId?: string) => deviceId === 'default' || deviceId === 'communications';

/** The real microphones and audio interfaces, in the browser's order. */
export function soundInputs<T extends InputDevice>(devices: readonly T[]): T[] {
  return devices.filter(device => device.kind === 'audioinput' && !!device.deviceId && !isStandIn(device.deviceId));
}

// Chrome ends a USB device's name with its hardware code, "(1a2b:0082)", on Mac
// and Windows, and other names with how they connect, such as "(Built-in)".
const USB_CODE = /\s*\(([0-9a-f]{4}):([0-9a-f]{4})\)\s*$/i;
const CONNECTION = /\s*\((Built-in|AutoAggregate|Aggregate|Virtual|PCI|USB|FireWire|Bluetooth LE|Bluetooth|HDMI|DisplayPort|AirPlay|AVB|Thunderbolt)\)\s*$/;

function usbCode(label: string) {
  const match = USB_CODE.exec(label);
  // Built-in cameras use a vendor of 0000, which identifies no hardware.
  return match && match[1] !== '0000' ? `${match[1]}:${match[2]}`.toLowerCase() : '';
}
const connection = (label: string) => CONNECTION.exec(label.replace(USB_CODE, ''))?.[1];

/** A device's own name, without the technical ending the browser adds. */
export function soundName(label: string) {
  return label.replace(USB_CODE, '').replace(CONNECTION, '').trim() || label.trim();
}

/** The microphone an input gets: the chosen one, or the one now behind "Default". */
export function realSound<T extends InputDevice>(devices: readonly T[], deviceId?: string): T | undefined {
  const inputs = soundInputs(devices);
  if (deviceId && !isStandIn(deviceId)) return inputs.find(device => device.deviceId === deviceId);
  const standIn = devices.find(device => device.kind === 'audioinput' && device.deviceId === (deviceId || 'default'));
  if (!standIn) return inputs.length === 1 ? inputs[0] : undefined;
  // The stand-in repeats the device's name after a translated "Default - ".
  const named = inputs.filter(device => !!device.label && standIn.label.endsWith(device.label)).sort((a, b) => b.label.length - a.label.length);
  const grouped = inputs.filter(device => !!device.groupId && device.groupId === standIn.groupId);
  return named.find(device => grouped.includes(device)) ?? named[0] ?? (grouped.length === 1 ? grouped[0] : undefined);
}

// Words that say what a device does or how it connects, not which one it is.
const GENERIC = /^(?:camera|webcam|cam|video|mic|microphone|audio|sound|input|line|stereo|mono|digital|capture|device|interface|usb\d*|hdmi|f?hd|uhd|4k|\d+p|r|tm|built|in|integrated|internal|external|default|virtual)$/;
function distinctiveWords(label: string) {
  return soundName(label).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word && !GENERIC.test(word));
}
/** "Studio Phone Camera" and "Studio Phone Microphone" are one device. */
function sameName(camera: string, sound: string) {
  const [short, long] = [distinctiveWords(camera), distinctiveWords(sound)].sort((a, b) => a.length - b.length);
  if (!short.some(word => /\p{L}/u.test(word)) || !short.every(word => long.includes(word))) return false;
  // A lone shared word can be just a brand, so then the names must agree fully.
  return short.length > 1 || long.length === 1;
}

/** The computer's own microphone, not something plugged into it. */
export function isComputerSound(device: InputDevice) {
  if (usbCode(device.label) || /\b(?:external|headset|headphones?|line[ -]?in|stereo mix)\b/i.test(device.label)) return false;
  return connection(device.label) === 'Built-in'
    || !connection(device.label) && /\b(?:realtek|high definition audio|conexant|synaptics|cirrus|smart sound|microphone array|built-?in|internal microphone)\b/i.test(device.label);
}
const isComputerCamera = (label: string) => connection(label) === 'Built-in' || /\(0000:/.test(label)
  || /\b(?:integrated|internal|built-?in|facetime)\b/i.test(label);

/** Of several sounds from one device, its main mix comes before its chat. */
function mixRank(device: InputDevice) {
  const words = device.label.toLowerCase().split(/[^a-z]+/);
  const count = (pattern: RegExp) => words.filter(word => pattern.test(word)).length;
  return count(/^(?:stereo|main|master|mix|program|stream|broadcast)$/)
    - 2 * count(/^(?:chat|comms?|communications?|talkback|headset|headphones?|monitor|loopback|return|game|system|multitrack|multi|sample|secondary)$/);
}
const byMix = <T extends InputDevice>(devices: T[]) => [...devices].sort((a, b) => mixRank(b) - mixRank(a));

/** The sounds that come from the same physical device as a camera, best first. */
export function cameraSounds<T extends InputDevice>(devices: readonly T[], cameraId: string): T[] {
  const camera = cameraId ? devices.find(device => device.kind === 'videoinput' && device.deviceId === cameraId) : undefined;
  if (!camera) return [];
  const inputs = soundInputs(devices), code = usbCode(camera.label);
  // The group comes first: two identical capture cards share one hardware code.
  const grouped = inputs.filter(input => !!camera.groupId && input.groupId === camera.groupId);
  const same = grouped.length ? grouped : inputs.filter(input => !!code && usbCode(input.label) === code);
  if (same.length) return byMix(same);
  // Two different hardware codes are two different devices, whatever they are called.
  const named = inputs.filter(input => !(code && usbCode(input.label)) && sameName(camera.label, input.label));
  if (named.length) return byMix(named);
  return isComputerCamera(camera.label) ? byMix(inputs.filter(isComputerSound)) : [];
}

export interface SoundChoice { sound: string; automatic: boolean }
/** The microphone a source has now, as a real device. A new choice follows the
 * selected camera until the operator picks one. A saved choice keeps its device,
 * unless it was the sound of the camera (`settledFor`) that was just replaced. */
export function settleSound(devices: readonly InputDevice[], choice: SoundChoice, camera: string, settledFor: string): SoundChoice {
  const { sound } = choice, named = !!sound && !isStandIn(sound), moved = camera !== settledFor;
  const automatic = choice.automatic || (moved && cameraSounds(devices, settledFor).some(device => device.deviceId === sound));
  if (automatic) {
    const own = cameraSounds(devices, camera);
    if (own.length) return { sound: own.some(device => device.deviceId === sound) ? sound : own[0].deviceId, automatic };
    // An unplugged camera is not a camera without sound: wait for it to return.
    const listed = !camera || devices.some(device => device.kind === 'videoinput' && device.deviceId === camera);
    if (moved && listed) return { sound: realSound(devices)?.deviceId ?? sound, automatic };
  }
  return { sound: named ? sound : realSound(devices, sound)?.deviceId ?? sound, automatic };
}

/** Mixers and audio interfaces; a webcam or a headset is not one. */
function isAudioInterface(device: InputDevice) {
  return (!!usbCode(device.label) || /^(?:PCI|FireWire|AVB|Thunderbolt)$/.test(connection(device.label) ?? ''))
    && !/\b(?:webcam|camera|cam|headset|headphones?|earphones?|earbuds?|speakerphone)\b/i.test(device.label);
}

/** What to offer when an input uses the computer's own microphone while its
 * camera has a sound of its own, or an audio interface is connected. */
export function betterSound<T extends InputDevice>(devices: readonly T[], deviceId: string, cameraId = ''): T | undefined {
  const current = realSound(devices, deviceId);
  if (!current || !isComputerSound(current)) return undefined;
  return cameraSounds(devices, cameraId).find(device => !isComputerSound(device)) ?? byMix(soundInputs(devices).filter(isAudioInterface))[0];
}

/** Names for a list. The hardware code, or a number, appears only where two
 * inputs would otherwise look the same. */
export function soundOptions(devices: readonly InputDevice[]) {
  const inputs = soundInputs(devices), short = inputs.map(device => soundName(device.label));
  const repeated = (names: string[], name: string) => names.filter(item => item === name).length > 1;
  const names = inputs.map((device, index) => repeated(short, short[index]) ? device.label.trim() : short[index]);
  return inputs.map((device, index) => ({
    id: device.deviceId, twin: !!names[index] && repeated(names, names[index]),
    name: !names[index] ? `Audio input ${index + 1}`
      : repeated(names, names[index]) ? `${short[index]} ${names.slice(0, index + 1).filter(name => name === names[index]).length}` : names[index],
  }));
}
