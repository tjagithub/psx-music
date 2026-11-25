import { describe, expect, test } from 'bun:test';
import { decodeBlock, decodeSample, FLAG_END } from '../src/spu/adpcm';
import { ATTACK, DECAY, Envelope, OFF, RELEASE, SUSTAIN } from '../src/spu/envelope';
import { GAUSS } from '../src/spu/gauss';
import { Reverb } from '../src/spu/reverb';
import { Voice } from '../src/spu/voice';
import { encodeAdpcm, sine } from './fixtures';

describe('adpcm', () => {
  test('filter 0, shift 12 yields raw nibbles', () => {
    const blk = new Uint8Array(16);
    blk[0] = 0x0c;
    blk[1] = FLAG_END;
    blk[2] = 0xf7; // samples 7, -1
    const out = new Int16Array(28);
    const flags = decodeBlock(blk, 0, out, new Int32Array(2));
    expect(flags).toBe(FLAG_END);
    expect([out[0], out[1], out[2]]).toEqual([7, -1, 0]);
  });

  test('filter 1 predicts from the previous sample', () => {
    const blk = new Uint8Array(16);
    blk[0] = 0x10; // filter 1, shift 0
    const out = new Int16Array(28);
    const hist = new Int32Array([1000, 0]);
    decodeBlock(blk, 0, out, hist);
    expect(out[0]).toBe((1000 * 60 + 32) >> 6);
  });

  test('encode/decode round trip of a sine stays close', () => {
    const src = sine(28 * 40, 56);
    const { pcm, loopStart } = decodeSample(encodeAdpcm(src), 0);
    expect(pcm.length).toBe(src.length);
    expect(loopStart).toBe(-1);
    let err = 0;
    for (let i = 0; i < src.length; i++) err = Math.max(err, Math.abs(src[i] - pcm[i]));
    expect(err).toBeLessThan(1200);
  });

  test('looped sample reports its loop start', () => {
    expect(decodeSample(encodeAdpcm(sine(280, 28), true), 0).loopStart).toBe(0);
  });
});

describe('envelope', () => {
  test('fast linear attack, decay to sustain, release to off', () => {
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

  test('slow attack takes longer than fast attack', () => {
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

describe('voice and tables', () => {
  test('gauss table sums close to unity', () => {
    for (const i of [0, 64, 128, 255]) {
      const s = GAUSS[0xff - i] + GAUSS[0x1ff - i] + GAUSS[0x100 + i] + GAUSS[i];
      expect(Math.abs(s - 0x7f80)).toBeLessThan(4);
    }
  });

  test('voice plays a sample at pitch 0x1000 and stops at end+mute', () => {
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

  test('reverb produces a tail after the input stops', () => {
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
});
