import { AMBIENCE_LAYERS, renderAmbienceLoop } from "../../../shared/arcade/pixel/ambience";
import { CueGate, MAX_VOICES } from "../../../shared/arcade/pixel/mix";
import { RATE, renderCueWav, soundTakes } from "../../../shared/arcade/pixel/sound";

export function createGameAudio(startsMuted) {
  let audio;
  let muted = startsMuted;
  let active = true;
  let voices = 0;
  let levels;
  const cues = new Map();
  const beds = new Map();
  const gate = new CueGate();

  function updateAmbience(next) {
    levels = next;
    if (!audio || audio.state !== "running") return;
    for (const layer of AMBIENCE_LAYERS) {
      const gain = active && !muted ? (levels?.[layer] ?? 0) * 0.6 : 0;
      let bed = beds.get(layer);
      if (!bed && gain > 0.01) {
        const pcm = renderAmbienceLoop(layer);
        const buffer = audio.createBuffer(1, pcm.length, RATE);
        buffer.copyToChannel(pcm, 0);
        const source = audio.createBufferSource();
        const volume = audio.createGain();
        source.buffer = buffer;
        source.loop = true;
        source.connect(volume).connect(audio.destination);
        source.start();
        bed = volume;
        beds.set(layer, bed);
      }
      bed?.gain.setTargetAtTime(gain, audio.currentTime, 0.05);
    }
  }

  window.addEventListener("touchend", () => {
    if (!active || muted) return;
    audio ??= new AudioContext();
    if (audio.state !== "running") void audio.resume().then(() => updateAmbience(levels)).catch(() => {});
  }, { passive: true, capture: true });

  return {
    setMuted(value) {
      muted = value;
      updateAmbience(levels);
    },
    setActive(value) {
      active = value;
      if (!audio) return;
      if (active && !muted) void audio.resume().then(() => updateAmbience(levels)).catch(() => {});
      else void audio.suspend().catch(() => {});
    },
    updateAmbience,
    play(event, gain = 1, pan = 0) {
      if (!audio || muted || !active || audio.state !== "running" || voices >= MAX_VOICES) return;
      const [tones] = soundTakes(event);
      if (!tones || !gate.allow(event, pan, Date.now())) return;
      let clip = cues.get(event);
      if (!clip) {
        const wav = renderCueWav(tones);
        clip = audio.decodeAudioData(wav.buffer);
        cues.set(event, clip);
      }
      voices++;
      void clip.then(buffer => {
        if (muted || !active || audio.state !== "running") {
          voices--;
          return;
        }
        const source = audio.createBufferSource();
        const volume = audio.createGain();
        const stereo = audio.createStereoPanner();
        source.buffer = buffer;
        volume.gain.value = Math.max(0, Math.min(gain, 1)) * 0.65;
        stereo.pan.value = Math.max(-1, Math.min(pan, 1));
        source.connect(volume).connect(stereo).connect(audio.destination);
        source.onended = () => { voices--; };
        source.start();
      }).catch(() => {
        voices--;
        cues.delete(event);
      });
    }
  };
}
