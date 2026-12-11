/**
 * Microphone capture for voice mode: 16 kHz mono frames with the browser's
 * echo cancellation on, plus a recording buffer for the current utterance.
 */
import { concatFloat32, resample } from "../../../shared/voice/pcm";
import { MAX_UTTERANCE_SECONDS } from "../../../shared/voice/types";

export const MIC_RATE = 16_000;
/** 20 ms frames at 16 kHz. */
const FRAME = 320;
/** Frames in the longest utterance the recorder keeps. */
const MAX_RECORDING_FRAMES = (MAX_UTTERANCE_SECONDS * MIC_RATE) / FRAME;

export class MicCapture {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private node: ScriptProcessorNode | null = null;
  private pending: Float32Array = new Float32Array(0);
  private recording: Float32Array[] | null = null;
  /** Audio just before speech-start, so the first word isn't clipped. */
  private preroll: Float32Array[] = [];

  private stopped = false;

  /**
   * @param onFrame each 20 ms frame at 16 kHz
   * @param onEnded the microphone went away (unplugged, or access revoked)
   * @param onLimit the current recording reached the longest utterance kept
   */
  constructor(
    private readonly onFrame: (frame: Float32Array) => void,
    private readonly onEnded?: () => void,
    private readonly onLimit?: () => void,
  ) {}

  get active(): boolean {
    return this.stream !== null;
  }

  async start(): Promise<void> {
    if (this.stream || this.stopped) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    // Stopped while the permission prompt was up: let the microphone go at once.
    if (this.stopped) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.stream = stream;
    for (const track of stream.getAudioTracks()) {
      track.addEventListener("ended", () => {
        if (this.stream === stream) this.onEnded?.();
      });
    }
    this.ctx = new AudioContext();
    const source = this.ctx.createMediaStreamSource(this.stream);
    // ScriptProcessor keeps this dependency-free; an AudioWorklet is a follow-up.
    this.node = this.ctx.createScriptProcessor(2048, 1, 1);
    const rate = this.ctx.sampleRate;
    this.node.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      this.push(resample(new Float32Array(input), rate, MIC_RATE));
    };
    source.connect(this.node);
    // A ScriptProcessor only runs when connected; its output is silent.
    this.node.connect(this.ctx.destination);
  }

  stop(): void {
    this.stopped = true;
    this.node?.disconnect();
    this.node = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.pending = new Float32Array(0);
    this.recording = null;
    this.preroll = [];
  }

  beginRecording(): void {
    this.recording = [...this.preroll];
  }

  /** The recorded utterance at 16 kHz, or null when nothing was recording. */
  endRecording(): Float32Array | null {
    const chunks = this.recording;
    this.recording = null;
    return chunks ? concatFloat32(chunks) : null;
  }

  private push(samples: Float32Array): void {
    this.pending = concatFloat32([this.pending, samples]);
    while (this.pending.length >= FRAME) {
      const frame = this.pending.slice(0, FRAME);
      this.pending = this.pending.slice(FRAME);
      if (this.recording) {
        if (this.recording.length < MAX_RECORDING_FRAMES) {
          this.recording.push(frame);
          if (this.recording.length === MAX_RECORDING_FRAMES) this.onLimit?.();
        }
      }
      this.preroll.push(frame);
      if (this.preroll.length > 15) this.preroll.shift();
      this.onFrame(frame);
    }
  }
}
