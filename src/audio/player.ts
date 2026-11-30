import type {Msg, Snapshot} from "../player/types";
import workletUrl from "./worklet.ts?worker&url";

/** Analysers on the audio output: both channels mixed, and each on its own. */
export interface Taps {
  mix: AnalyserNode;
  left: AnalyserNode;
  right: AnalyserNode;
}

/** Main-thread handle to the AudioWorklet engine. Starts lazily on the first user gesture. */
export class Player {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private queue: Msg[] = [];
  private starting: Promise<void> | null = null;
  /** The output, for the spectrogram; null until audio starts. */
  taps: Taps | null = null;
  /** A media element (CD and XA tracks) to route through the same output once audio starts. */
  media: HTMLMediaElement | null = null;
  onSnapshot: ((s: Snapshot) => void) | null = null;

  get rate(): number {
    return this.ctx?.sampleRate ?? 0;
  }

  async ensure(): Promise<void> {
    this.starting ??= this.start();
    return this.starting.then(() =>
      this.ctx?.state === "suspended" ? this.ctx.resume() : undefined,
    );
  }

  private async start(): Promise<void> {
    let ctx: AudioContext;
    try {
      ctx = new AudioContext({sampleRate: 44100, latencyHint: "interactive"});
    } catch {
      ctx = new AudioContext({latencyHint: "interactive"});
    }
    await ctx.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(ctx, "psx-spu", {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    node.connect(ctx.destination);
    const tap = () => {
      const an = ctx.createAnalyser();
      an.fftSize = 8192;
      an.smoothingTimeConstant = 0;
      an.minDecibels = -110;
      an.maxDecibels = -15;
      return an;
    };
    const taps = {mix: tap(), left: tap(), right: tap()};
    const split = ctx.createChannelSplitter(2);
    split.connect(taps.left, 0);
    split.connect(taps.right, 1);
    const sources: AudioNode[] = [node];
    if (this.media) sources.push(ctx.createMediaElementSource(this.media));
    for (const s of sources) {
      if (s !== node) s.connect(ctx.destination);
      s.connect(taps.mix);
      s.connect(split);
    }
    this.taps = taps;
    node.port.onmessage = (e: MessageEvent<Snapshot>) => this.onSnapshot?.(e.data);
    this.ctx = ctx;
    this.node = node;
    for (const m of this.queue) node.port.postMessage(m);
    this.queue = [];
  }

  send(m: Msg): void {
    if (this.node) this.node.port.postMessage(m);
    else this.queue.push(m);
  }
}
