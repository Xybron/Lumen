import { ref, watch, type Ref } from 'vue';
import { isStandIn, settleSound, soundInputs } from '@/lib/studio/input-sound';

/** Keeps the microphone of the source being set up a real, named device. */
export function useSoundChoice(input: {
  devices: Ref<MediaDeviceInfo[]>;
  /** The selected camera, or '' for a source that is only a microphone. */
  camera: Ref<string>;
  active: Ref<boolean>;
  sound: Ref<string>;
  /** A saved "Default" turned out to be this device. Its sound has not changed. */
  onNamed: (deviceId: string) => void;
}) {
  const automatic = ref(true);
  let settledFor = '';
  function start(saved: boolean) { automatic.value = !saved; settledFor = saved ? input.camera.value : ''; }
  function choose(deviceId: string) { automatic.value = false; input.sound.value = deviceId; }
  function settle(deviceId: string) {
    const before = input.sound.value;
    if (deviceId === before) return;
    if (!automatic.value && (!before || isStandIn(before))) input.onNamed(deviceId);
    input.sound.value = deviceId;
  }
  /** Firefox and Safari list no "default", so which microphone they use is only
   * known once it is open. */
  function opened(stream: MediaStream) {
    const deviceId = stream.getAudioTracks()[0]?.getSettings().deviceId;
    if (!input.sound.value && soundInputs(input.devices.value).some(device => device.deviceId === deviceId)) settle(deviceId!);
  }
  watch([input.active, input.camera, input.devices, automatic], () => {
    if (!input.active.value) return;
    const next = settleSound(input.devices.value, { sound: input.sound.value, automatic: automatic.value }, input.camera.value, settledFor);
    settledFor = input.camera.value; automatic.value = next.automatic;
    settle(next.sound);
  });
  return { automatic, start, choose, opened };
}
