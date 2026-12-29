import { ref, watch, type Ref } from 'vue';

/** The peak (0–1) of a live sound track, measured in this window. Nothing is played. */
export function useTrackLevel(sound: Ref<MediaStreamTrack | undefined>) {
  const level = ref(0);
  watch(sound, (track, _previous, cleanup) => {
    level.value = 0;
    if (!track) return;
    const audio = new AudioContext(), analyser = audio.createAnalyser(), source = audio.createMediaStreamSource(new MediaStream([track]));
    // Longer than the time between readings, so a short word is never missed.
    analyser.fftSize = 8192;
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      level.value = samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
    }, 120);
    cleanup(() => { clearInterval(timer); source.disconnect(); void audio.close(); });
  }, { immediate: true });
  return level;
}
