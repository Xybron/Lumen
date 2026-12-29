import test from 'node:test';
import assert from 'node:assert/strict';
import { betterSound, cameraSounds, isComputerSound, realSound, settleSound, soundInputs, soundName, soundOptions, type InputDevice } from '../../frontend/src/lib/studio/input-sound.js';

const camera = (deviceId: string, label: string, groupId = `group:${deviceId}`): InputDevice => ({ kind: 'videoinput', deviceId, label, groupId });
const sound = (deviceId: string, label: string, groupId = `group:${deviceId}`): InputDevice => ({ kind: 'audioinput', deviceId, label, groupId });
/** Chrome's first audio entry repeats the preferred device's name and group. */
const standIn = (real: InputDevice, deviceId = 'default', word = 'Default'): InputDevice => ({ ...real, deviceId, label: `${word} - ${real.label}` });
const ids = (devices: InputDevice[]) => devices.map(device => device.deviceId);

const macMic = sound('mac-mic', 'MacBook Pro Microphone (Built-in)');
const macCamera = camera('mac-cam', 'MacBook Pro Camera (0000:0001)');
const mixerCamera = camera('mixer-cam', 'RODECaster Video S (19f7:0082)');
const chat = sound('mixer-chat', 'RODECaster Video S Chat (19f7:0082)'), stereo = sound('mixer-stereo', 'RODECaster Video S Stereo (19f7:0082)');
const mac = [standIn(macMic), sound('phone', 'Studio Phone Microphone'), chat, stereo, macMic, macCamera, mixerCamera];

test('a mixer with several sounds is matched to its own picture even though Chrome puts them in different groups', () => {
  assert.deepEqual(ids(cameraSounds(mac, 'mixer-cam')), ['mixer-stereo', 'mixer-chat'], 'The main mix comes first, the chat feed second');
  assert.equal(cameraSounds(mac, 'mixer-cam').some(device => device.deviceId === 'default'), false);
});

test('any brand is matched, by group, by hardware code or by name', () => {
  const card = [macMic, camera('card', 'USB Video (534d:2109)'), sound('card-sound', 'USB Digital Audio (534d:2109)')];
  assert.deepEqual(ids(cameraSounds(card, 'card')), ['card-sound'], 'A capture card whose picture and sound have different names');
  const grouped = [macMic, camera('cam', 'Conference Bar', 'one'), sound('bar', 'Beamforming Array', 'one')];
  assert.deepEqual(ids(cameraSounds(grouped, 'cam')), ['bar'], 'A group reported by the browser');
  const phone = [macMic, camera('phone-cam', '~X~ Camera'), sound('phone-mic', '~X~ Microphone')];
  assert.deepEqual(ids(cameraSounds(phone, 'phone-cam')), ['phone-mic'], 'A phone used as a camera has no hardware code');
  const windows = [sound('realtek', 'Microphone Array (Realtek(R) Audio)'), camera('brio', 'Logitech BRIO (046d:085e)'),
    sound('brio-mic', 'Microphone (Logitech BRIO) (046d:085e)')];
  assert.deepEqual(ids(cameraSounds(windows, 'brio')), ['brio-mic'], 'Windows wraps the device name in its own words');
});

test('two identical capture cards keep their own sound when the browser can tell them apart', () => {
  const cards = [camera('one', 'USB Video (534d:2109)', 'first'), camera('two', 'USB Video (534d:2109)', 'second'),
    sound('one-sound', 'USB Digital Audio (534d:2109)', 'first'), sound('two-sound', 'USB Digital Audio (534d:2109)', 'second')];
  assert.deepEqual(ids(cameraSounds(cards, 'one')), ['one-sound']);
  assert.deepEqual(ids(cameraSounds(cards, 'two')), ['two-sound']);
  const unknown = cards.map(device => device.kind === 'videoinput' ? { ...device, groupId: device.deviceId } : device);
  assert.deepEqual(ids(cameraSounds(unknown, 'two')), ['one-sound', 'two-sound'], 'Otherwise both are offered');
  assert.deepEqual(soundOptions(unknown).map(option => option.twin), [true, true], 'and setup asks to check the level');
});

test('the computer’s own camera uses the computer’s own microphone', () => {
  assert.deepEqual(ids(cameraSounds(mac, 'mac-cam')), ['mac-mic']);
  const older = [macMic, stereo, camera('facetime', 'FaceTime HD Camera (Built-in) (05ac:8514)')];
  assert.deepEqual(ids(cameraSounds(older, 'facetime')), ['mac-mic']);
  const laptop = [stereo, sound('array', 'Microphone Array (Realtek(R) Audio)'), sound('jack', 'Line In (Realtek(R) Audio)'), camera('webcam', 'Integrated Camera (13d3:56bb)')];
  assert.deepEqual(ids(cameraSounds(laptop, 'webcam')), ['array']);
});

test('a camera without sound is never given another device’s microphone', () => {
  const devices = [...mac, camera('obs', 'OBS Virtual Camera'), camera('hdmi', 'USB3.0 Capture (32ed:3200)'), camera('brand', 'Logitech Webcam C920 (046d:082d)'),
    sound('usb-mic', 'USB Microphone (0d8c:0014)'), sound('headset', 'Logitech USB Headset (046d:0a38)'), sound('zone', 'Logitech Zone (Bluetooth)')];
  for (const id of ['obs', 'hdmi', 'brand', 'unknown', '']) assert.deepEqual(cameraSounds(devices, id), [], id || 'no camera');
});

test('two different hardware codes are two devices, whatever they are called', () => {
  const devices = [camera('a', 'Studio Link (2e1a:4c01)'), sound('b', 'Studio Link (2e1a:9999)')];
  assert.deepEqual(cameraSounds(devices, 'a'), []);
});

test('"Default" is resolved to the device behind it, in any language', () => {
  assert.equal(realSound(mac)?.deviceId, 'mac-mic');
  assert.equal(realSound(mac, 'default')?.deviceId, 'mac-mic');
  assert.equal(realSound([standIn(stereo, 'default', 'Standard'), ...mac.slice(1)], 'default')?.deviceId, 'mixer-stereo');
  assert.equal(realSound([standIn(macMic), standIn(chat, 'communications', 'Communications'), chat, macMic], 'communications')?.deviceId, 'mixer-chat');
  const longer = sound('usb', 'USB Microphone'), shorter = sound('plain', 'Microphone');
  assert.equal(realSound([standIn(longer), shorter, longer])?.deviceId, 'usb', 'A name that ends like another is not confused with it');
  const twins = [sound('first', 'USB Audio (0d8c:0014)', 'one'), sound('second', 'USB Audio (0d8c:0014)', 'two')];
  assert.equal(realSound([standIn(twins[1]), ...twins])?.deviceId, 'second', 'The group separates identical devices');
});

test('a chosen device is exactly that device, and nothing replaces one that is gone', () => {
  assert.equal(realSound(mac, 'mixer-chat')?.deviceId, 'mixer-chat');
  assert.equal(realSound(mac, 'unplugged'), undefined);
  assert.equal(realSound([macMic], 'unplugged'), undefined);
  assert.equal(realSound([macMic])?.deviceId, 'mac-mic', 'A browser without stand-ins and with one microphone');
  assert.equal(realSound([macMic, stereo]), undefined, 'An unknown default is not guessed');
  assert.deepEqual(soundInputs([sound('', ''), standIn(macMic)]), [], 'Hidden entries, before access is allowed');
  assert.equal(realSound([sound('', '')]), undefined);
});

test('the computer’s own microphone is recognised without mistaking what is plugged into it', () => {
  for (const label of ['MacBook Pro Microphone (Built-in)', 'iMac Microphone (Built-in)', 'Microphone (Realtek(R) Audio)', 'Microphone Array (Intel® Smart Sound Technology for Digital Microphones)', 'Microphone (High Definition Audio Device)']) {
    assert.equal(isComputerSound(sound('x', label)), true, label);
  }
  for (const label of ['External Microphone (Built-in)', 'Line In (Realtek(R) Audio)', 'Stereo Mix (Realtek(R) Audio)', 'Headset Microphone (Realtek(R) Audio)', 'BlackHole 2ch (Virtual)', 'AirPods (Bluetooth)', 'Studio Phone Microphone', stereo.label, 'Realtek USB Audio (0bda:4014)']) {
    assert.equal(isComputerSound(sound('x', label)), false, label);
  }
});

test('the computer’s microphone is questioned only while something better is connected', () => {
  assert.equal(betterSound(mac, 'mac-mic', 'mixer-cam')?.deviceId, 'mixer-stereo', 'The camera’s own sound');
  assert.equal(betterSound(mac, 'default', 'mixer-cam')?.deviceId, 'mixer-stereo', 'Also when it is still hidden behind Default');
  assert.equal(betterSound(mac, 'mac-mic')?.deviceId, 'mixer-stereo', 'An interface, for a source that is only a microphone');
  assert.equal(betterSound(mac, 'mac-mic', 'mac-cam')?.deviceId, 'mixer-stereo');
  for (const id of ['mixer-stereo', 'mixer-chat', 'phone', 'unplugged']) assert.equal(betterSound(mac, id, 'mixer-cam'), undefined, `${id} was a choice`);
  const extras = [macMic, camera('cam', 'HD Pro Webcam C920 (046d:082d)'), sound('cam-mic', 'HD Pro Webcam C920 (046d:082d)'),
    sound('headset', 'Jabra Headset (0b0e:0306)'), sound('pods', 'AirPods (Bluetooth)'), sound('virtual', 'BlackHole 2ch (Virtual)')];
  assert.equal(betterSound(extras, 'mac-mic'), undefined, 'A webcam, headset or virtual device is not an audio interface');
  assert.equal(betterSound(extras, 'mac-mic', 'cam')?.deviceId, 'cam-mic', 'Unless it is the sound of the camera in use');
  assert.equal(betterSound([macMic, sound('dock', 'Apollo Twin (Thunderbolt)')], 'mac-mic')?.deviceId, 'dock');
});

test('names are readable, and stay different where two inputs would look the same', () => {
  assert.equal(soundName('RODECaster Video S Stereo (19f7:0082)'), 'RODECaster Video S Stereo');
  assert.equal(soundName('MacBook Pro Microphone (Built-in)'), 'MacBook Pro Microphone');
  assert.equal(soundName('FaceTime HD Camera (Built-in) (05ac:8514)'), 'FaceTime HD Camera');
  assert.equal(soundName('Microphone (Realtek(R) Audio)'), 'Microphone (Realtek(R) Audio)');
  assert.equal(soundName('(19f7:0082)'), '(19f7:0082)', 'A name is never emptied');
  assert.deepEqual(soundOptions(mac).map(option => option.name), ['Studio Phone Microphone', 'RODECaster Video S Chat', 'RODECaster Video S Stereo', 'MacBook Pro Microphone']);
  assert.deepEqual(soundOptions([sound('a', 'USB Audio (0d8c:0014)'), sound('b', 'USB Audio (0d8c:0102)')]).map(option => option.name), ['USB Audio (0d8c:0014)', 'USB Audio (0d8c:0102)']);
  const twins = soundOptions([sound('a', 'USB Audio (0d8c:0014)'), sound('b', 'USB Audio (0d8c:0014)'), macMic]);
  assert.deepEqual(twins, [{ id: 'a', name: 'USB Audio 1', twin: true }, { id: 'b', name: 'USB Audio 2', twin: true }, { id: 'mac-mic', name: 'MacBook Pro Microphone', twin: false }]);
  assert.deepEqual(soundOptions([sound('a', ''), sound('b', '')]).map(option => option.name), ['Audio input 1', 'Audio input 2']);
});

test('the main mix is preferred whatever the device calls it', () => {
  const pick = (...names: string[]) => cameraSounds([camera('cam', 'Mixer (1234:0001)'), ...names.map(name => sound(name, `${name} (1234:0001)`))], 'cam')[0]?.deviceId;
  assert.equal(pick('Desk Chat', 'Desk Multitrack', 'Desk Main Stereo'), 'Desk Main Stereo');
  assert.equal(pick('Desk Main Multitrack', 'Desk'), 'Desk');
  assert.equal(pick('Desk Monitor Mix', 'Desk Stream Mix'), 'Desk Stream Mix');
  assert.equal(pick('Desk One', 'Desk Two'), 'Desk One', 'The device’s own order otherwise');
  assert.equal(pick('Desk Chat'), 'Desk Chat', 'An only sound is still the device’s own');
});

test('a new choice follows the camera until the operator picks a microphone', () => {
  const fresh = { sound: '', automatic: true }, silent = [...mac, camera('obs', 'OBS Virtual Camera')];
  assert.deepEqual(settleSound(mac, fresh, 'mixer-cam', ''), { sound: 'mixer-stereo', automatic: true });
  assert.deepEqual(settleSound(mac, { sound: 'mixer-stereo', automatic: true }, 'mac-cam', 'mixer-cam'), { sound: 'mac-mic', automatic: true });
  assert.deepEqual(settleSound(silent, { sound: 'mixer-stereo', automatic: true }, 'obs', 'mixer-cam'), { sound: 'mac-mic', automatic: true }, 'A camera without sound gets the computer’s microphone, by name');
  assert.deepEqual(settleSound(mac, fresh, '', ''), { sound: 'mac-mic', automatic: true }, 'So does a source that is only a microphone');
  assert.deepEqual(settleSound(mac, { sound: 'phone', automatic: false }, 'mac-cam', 'mixer-cam'), { sound: 'phone', automatic: false }, 'A microphone the operator picked stays');
});

test('an automatic choice is stable while devices come and go', () => {
  const chosen = { sound: 'mixer-stereo', automatic: true }, unplugged = [standIn(macMic), macMic, macCamera];
  assert.deepEqual(settleSound(unplugged, chosen, 'mixer-cam', 'mixer-cam'), chosen, 'Unplugging the camera does not swap in another microphone');
  assert.deepEqual(settleSound(unplugged, chosen, 'mixer-cam', ''), chosen);
  assert.deepEqual(settleSound(mac, chosen, 'mixer-cam', 'mixer-cam'), chosen);
  assert.deepEqual(settleSound(mac, { sound: 'mixer-chat', automatic: true }, 'mixer-cam', 'mixer-cam'), { sound: 'mixer-chat', automatic: true });
  assert.deepEqual(settleSound([standIn(stereo), stereo, macMic], { sound: 'mac-mic', automatic: true }, '', ''), { sound: 'mac-mic', automatic: true }, 'A new system default does not take over');
  assert.deepEqual(settleSound([sound('', ''), camera('', '')], { sound: '', automatic: true }, '', ''), { sound: '', automatic: true }, 'Nothing is guessed before access is allowed');
});

test('a saved source keeps the sound it has, now under its real name', () => {
  assert.deepEqual(settleSound(mac, { sound: 'default', automatic: false }, 'mixer-cam', 'mixer-cam'), { sound: 'mac-mic', automatic: false }, 'The hidden microphone is named, not replaced');
  assert.deepEqual(settleSound(mac, { sound: '', automatic: false }, 'mixer-cam', 'mixer-cam'), { sound: 'mac-mic', automatic: false });
  assert.deepEqual(settleSound(mac, { sound: 'gone', automatic: false }, 'mixer-cam', 'mixer-cam'), { sound: 'gone', automatic: false }, 'A disconnected microphone is reported, not replaced');
  assert.deepEqual(settleSound(mac, { sound: 'mixer-stereo', automatic: false }, 'mac-cam', 'mixer-cam'), { sound: 'mac-mic', automatic: true }, 'Replacing the camera replaces the sound that came from it');
  assert.deepEqual(settleSound(mac, { sound: 'mixer-stereo', automatic: false }, 'mac-cam', 'mac-cam'), { sound: 'mixer-stereo', automatic: false }, 'A mixer chosen for another camera stays');
});
