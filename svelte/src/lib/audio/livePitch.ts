import type { SoundTouchHandle } from './soundtouch';

// Chrome, 44.1 and 48 kHz. The shorter WSOLA windows retain enough overlap
// for a pitched vocal while keeping a transient inside one 24 Hz frame at
// normal rates. The phone and the offline export keep their own defaults.
export const liveStretch = { sequenceMs: 24, seekWindowMs: 6, overlapMs: 6, quickSeek: false };

// The measured best alignment on the demo song is 26 ms. This compensates
// only the processor's lookahead. The device clock belongs to AudioTimeline.
const leadSeconds = .026;
const settleSeconds = .040;
const rampSeconds = .008;

/**
 * Keep the neutral Perform path sample-aligned and free of worklet processing.
 * On the first live change start a second reader on the SAME AudioBuffer. Its
 * output takes over once SoundTouch has enough samples. Further adjustments
 * reuse the reader until the next explicit seek or stop. No HTML media seek,
 * additional decode, change of transport origin or timers on the music path.
 */
export class LivePitch {
  private readonly dry: GainNode;
  private wet: GainNode | null = null;
  private outgoing: AudioBufferSourceNode | null = null;

  constructor(
    private readonly ctx: AudioContext,
    private readonly destination: GainNode,
    private readonly processor: SoundTouchHandle,
    private readonly origin: number
  ) {
    this.dry = ctx.createGain();
  }

  connect(source: AudioBufferSourceNode, shifted: boolean) {
    if (!shifted) {
      source.connect(this.dry);
      this.dry.connect(this.destination);
      return 0;
    }
    this.connectPitch(source);
    return leadSeconds;
  }

  private connectPitch(source: AudioBufferSourceNode) {
    const wet = this.ctx.createGain();
    this.wet = wet;
    source.connect(this.processor);
    this.processor.connect(wet);
    wet.connect(this.destination);
    return wet;
  }

  engage(current: AudioBufferSourceNode, rate: number): AudioBufferSourceNode {
    const buffer = current.buffer;
    if (this.wet || !buffer) return current;
    const time = this.ctx.currentTime;
    const next = this.ctx.createBufferSource();
    next.buffer = buffer;
    next.loop = current.loop;
    next.playbackRate.value = rate;
    const offset = time - this.origin + leadSeconds * rate;
    const wet = this.connectPitch(next);
    const ready = time + settleSeconds, end = ready + rampSeconds;
    wet.gain.setValueAtTime(0, time);
    wet.gain.setValueAtTime(0, ready);
    wet.gain.linearRampToValueAtTime(1, end);
    this.dry.gain.setValueAtTime(1, ready);
    this.dry.gain.linearRampToValueAtTime(0, end);
    next.start(time, next.loop ? offset % buffer.duration : Math.min(offset, buffer.duration));
    this.outgoing = current;
    current.onended = () => this.releaseOutgoing();
    current.stop(end);
    return next;
  }

  private releaseOutgoing() {
    if (!this.outgoing) return;
    this.outgoing.onended = null;
    this.outgoing.disconnect();
    this.outgoing = null;
    this.dry.disconnect();
  }

  disconnect() {
    // A manual seek, stop or track replacement can land during the 8 ms ramp.
    this.releaseOutgoing();
    this.dry.disconnect();
    if (this.wet) {
      this.processor.disconnect(this.wet);
      this.wet.disconnect();
      this.wet = null;
    }
  }
}
