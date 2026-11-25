import type { Msg, Snapshot } from '../player/types';
import workletUrl from './worklet.ts?worker&url';

/** Main-thread handle to the AudioWorklet engine. Starts lazily on the first user gesture. */
export class Player {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private queue: Msg[] = [];
  private starting: Promise<void> | null = null;
  onSnapshot: ((s: Snapshot) => void) | null = null;

  get rate(): number {
    return this.ctx?.sampleRate ?? 0;
  }

  async ensure(): Promise<void> {
    this.starting ??= this.start();
    return this.starting.then(() => (this.ctx?.state === 'suspended' ? this.ctx.resume() : undefined));
  }

  private async start(): Promise<void> {
    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ sampleRate: 44100, latencyHint: 'interactive' });
    } catch {
      ctx = new AudioContext({ latencyHint: 'interactive' });
    }
    await ctx.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(ctx, 'psx-spu', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    node.connect(ctx.destination);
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
