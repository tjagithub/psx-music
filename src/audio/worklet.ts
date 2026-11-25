import { Engine } from '../player/engine';
import type { Msg } from '../player/types';
import { RATE } from '../spu/spu';

declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const BLOCK = 128;

/** Runs the engine at 44.1 kHz; resamples linearly when the context runs at another rate. */
class SpuProcessor extends AudioWorkletProcessor {
  private engine = new Engine();
  private since = 0;
  private step = RATE / sampleRate;
  private phase = 1;
  private bl = new Float32Array(BLOCK);
  private br = new Float32Array(BLOCK);
  private bi = BLOCK;
  private pl = 0;
  private pr = 0;
  private cl = 0;
  private cr = 0;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<Msg>) => this.engine.handle(e.data);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const L = outputs[0][0];
    const R = outputs[0][1] ?? new Float32Array(L.length);
    if (this.step === 1) this.engine.render(L, R, 0, L.length);
    else this.resample(L, R);
    this.since += L.length;
    if (this.since >= sampleRate / 60) {
      this.since = 0;
      this.port.postMessage(this.engine.snapshot());
    }
    return true;
  }

  private resample(L: Float32Array, R: Float32Array): void {
    for (let i = 0; i < L.length; i++) {
      while (this.phase >= 1) {
        this.phase -= 1;
        if (this.bi >= BLOCK) {
          this.engine.render(this.bl, this.br, 0, BLOCK);
          this.bi = 0;
        }
        this.pl = this.cl;
        this.pr = this.cr;
        this.cl = this.bl[this.bi];
        this.cr = this.br[this.bi];
        this.bi++;
      }
      L[i] = this.pl + (this.cl - this.pl) * this.phase;
      R[i] = this.pr + (this.cr - this.pr) * this.phase;
      this.phase += this.step;
    }
  }
}

registerProcessor('psx-spu', SpuProcessor);
