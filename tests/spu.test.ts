import {describe, expect, test} from "bun:test";
import {decodeBlock, decodeSample, FLAG_END, oneShot} from "@psx/spu/adpcm";
import {ATTACK, DECAY, Envelope, OFF, RELEASE, SUSTAIN} from "@psx/spu/envelope";
import {GAUSS} from "@psx/spu/gauss";
import {REVERB_PRESETS} from "@psx/spu/presets";
import {Resampler} from "@psx/spu/resample";
import {Reverb} from "@psx/spu/reverb";
import {Spu} from "@psx/spu/spu";
import {Voice} from "@psx/spu/voice";
import {encodeAdpcm, sine} from "./fixtures";

describe("adpcm", () => {
  test("filter 0, shift 12 yields raw nibbles", () => {
    const blk = new Uint8Array(16);
    blk[0] = 0x0c;
    blk[1] = FLAG_END;
    blk[2] = 0xf7; // samples 7, -1
    const out = new Int16Array(28);
    const flags = decodeBlock(blk, 0, out, new Int32Array(2));
    expect(flags).toBe(FLAG_END);
    expect([out[0], out[1], out[2]]).toEqual([7, -1, 0]);
  });

  test("filter 1 predicts from the previous sample", () => {
    const blk = new Uint8Array(16);
    blk[0] = 0x10; // filter 1, shift 0
    const out = new Int16Array(28);
    const hist = new Int32Array([1000, 0]);
    decodeBlock(blk, 0, out, hist);
    expect(out[0]).toBe((1000 * 60 + 32) >> 6);
  });

  test("encode/decode round trip of a sine stays close", () => {
    const src = sine(28 * 40, 56);
    const {pcm, loopStart} = decodeSample(encodeAdpcm(src), 0);
    expect(pcm.length).toBe(src.length);
    expect(loopStart).toBe(-1);
    let err = 0;
    for (let i = 0; i < src.length; i++) err = Math.max(err, Math.abs(src[i] - pcm[i]));
    expect(err).toBeLessThan(1200);
  });

  test("looped sample reports its loop start", () => {
    expect(decodeSample(encodeAdpcm(sine(280, 28), true), 0).loopStart).toBe(0);
  });
});

describe("envelope", () => {
  test("fast linear attack, decay to sustain, release to off", () => {
    const e = new Envelope();
    e.setAdsr(0x000a, 0x1fc0 | 0x05); // attack shift 0, decay shift 0, sustain level 11
    e.keyOn();
    expect(e.phase).toBe(ATTACK);
    for (let i = 0; i < 3; i++) e.tick();
    expect(e.phase).toBe(DECAY);
    for (let i = 0; i < 200 && e.phase === DECAY; i++) e.tick();
    expect(e.phase).toBe(SUSTAIN);
    expect(e.level).toBeLessThanOrEqual(12 * 0x800);
    e.keyOff();
    expect(e.phase).toBe(RELEASE);
    for (let i = 0; i < 100000 && e.phase !== OFF; i++) e.tick();
    expect(e.phase).toBe(OFF);
    expect(e.level).toBe(0);
  });

  test("slow attack takes longer than fast attack", () => {
    const time = (a1: number) => {
      const e = new Envelope();
      e.setAdsr(a1, 0);
      e.keyOn();
      let n = 0;
      while (e.phase === ATTACK && n < 1e6) {
        e.tick();
        n++;
      }
      return n;
    };
    expect(time(0x3000)).toBeGreaterThan(time(0x1000));
  });
});

describe("voice and tables", () => {
  test("gauss table sums close to unity", () => {
    for (const i of [0, 64, 128, 255]) {
      const s = GAUSS[0xff - i] + GAUSS[0x1ff - i] + GAUSS[0x100 + i] + GAUSS[i];
      expect(Math.abs(s - 0x7f80)).toBeLessThan(4);
    }
  });

  test("voice plays a sample at pitch 0x1000 and stops at end+mute", () => {
    const v = new Voice(0);
    v.keyOn(encodeAdpcm(sine(28 * 10, 28)), 0, 0x000f, 0x1fc0);
    let peak = 0;
    let n = 0;
    while (v.on && n < 10000) {
      peak = Math.max(peak, Math.abs(v.tick()));
      n++;
    }
    expect(peak).toBeGreaterThan(8000);
    expect(n).toBeGreaterThan(270);
    expect(n).toBeLessThan(400);
  });

  test("reverb produces a tail after the input stops", () => {
    const r = new Reverb();
    r.setPreset(5);
    r.depth = 0x7fff;
    for (let i = 0; i < 2000; i++) r.process(i % 100 < 50 ? 8000 : -8000, 0);
    let tail = 0;
    for (let i = 0; i < 20000; i++) {
      r.process(0, 0);
      tail = Math.max(tail, Math.abs(r.outL) + Math.abs(r.outR));
    }
    expect(tail).toBeGreaterThan(50);
  });

  test("reverb presets are in the order of Sony's mode numbers", () => {
    const names = REVERB_PRESETS.slice(5).map((p) => p.name);
    expect(names).toEqual(["Hall", "Space Echo", "Chaos Echo", "Delay", "Half Echo"]);
  });
});

/** Plays a tone and lets it go after 441 samples: its zero crossings, and when it goes silent. */
function release(hz: number): {crossings: number; end: number} {
  const spu = new Spu();
  spu.reverb.setPreset(0);
  spu.setClock(hz);
  const v = spu.voices[0];
  v.keyOn(oneShot(encodeAdpcm(sine(28 * 2000, 100))), 0, 0x000f, 0x1fcd);
  v.volL = v.volR = 1;
  const l = new Float32Array(22050);
  const r = new Float32Array(l.length);
  spu.render(l, r, 0, 441, 1);
  v.keyOff();
  spu.render(l, r, 441, l.length - 441, 1);
  let crossings = 0;
  for (let i = 200; i < 4410; i++) if (l[i - 1] < 0 !== l[i] < 0) crossings++;
  let end = l.length;
  while (Math.abs(l[end - 1]) < 0.001) end--;
  return {crossings, end: end - 441};
}

/** The highest level of a tone after the resampler. */
function resampled(hz: number): number {
  const rs = new Resampler(48000, 44100);
  let top = 0;
  for (let i = 0, t = 0; i < 4410; i++) {
    for (let n = rs.need(); n > 0; n--) {
      const x = Math.sin((2 * Math.PI * hz * t++) / 48000);
      rs.push(x, -x);
    }
    rs.pull();
    if (i > 100) top = Math.max(top, Math.abs(rs.outL), Math.abs(rs.outR));
  }
  return top;
}

describe("the PS2's clock", () => {
  test("shortens a release and keeps the pitch", () => {
    const [ps1, ps2] = [release(44100), release(48000)];
    expect(Math.abs(ps1.crossings - ps2.crossings)).toBeLessThanOrEqual(1);
    expect(ps1.end / ps2.end).toBeCloseTo(48000 / 44100, 2);
  });

  test("the resampler keeps the level and removes what it can't hold", () => {
    expect(resampled(1000)).toBeCloseTo(1, 2);
    expect(resampled(18000)).toBeCloseTo(1, 1);
    expect(resampled(23950)).toBeLessThan(0.001);
  });
});
