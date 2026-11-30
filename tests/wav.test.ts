import {describe, expect, test} from "bun:test";
import {resample} from "../src/export/resample";
import {encodeRender, encodeWavBytes} from "../src/export/wav";

const tone = (n: number, hz: number, rate: number) =>
  Float32Array.from({length: n}, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));

describe("audio export formats", () => {
  test("44.1 kHz to 48 kHz keeps a tone's pitch and level", () => {
    for (const hz of [1000, 15000]) {
      const y = resample(tone(44100, hz, 44100), 44100, 48000);
      expect(y.length).toBe(48000);
      const want = tone(48000, hz, 48000);
      let err = 0;
      for (let i = 1000; i < 47000; i++) err = Math.max(err, Math.abs(y[i] - want[i]));
      expect(err).toBeLessThan(0.002);
    }
  });

  test("24-bit PCM and 32-bit float write the right header and samples", () => {
    const L = new Float32Array([0.5, -1]);
    const d24 = encodeWavBytes(L, null, 48000, 24);
    const v24 = new DataView(d24.buffer);
    expect([
      v24.getUint16(20, true),
      v24.getUint16(34, true),
      v24.getUint32(24, true),
      v24.getUint16(32, true),
    ]).toEqual([1, 24, 48000, 3]);
    expect(v24.getUint32(40, true)).toBe(6);
    expect(d24[44] | (d24[45] << 8) | (d24[46] << 16)).toBe(Math.round(0.5 * 8388607));
    const df = encodeWavBytes(L, L, 44100, 32);
    const vf = new DataView(df.buffer);
    expect([vf.getUint16(20, true), vf.getUint16(22, true), vf.getUint16(34, true)]).toEqual([
      3, 2, 32,
    ]);
    expect(String.fromCharCode(...df.subarray(38, 42))).toBe("fact");
    expect(String.fromCharCode(...df.subarray(50, 54))).toBe("data");
    expect(vf.getUint32(4, true)).toBe(df.length - 8);
    expect([vf.getFloat32(58, true), vf.getFloat32(62, true), vf.getFloat32(66, true)]).toEqual([
      0.5, 0.5, -1,
    ]);
  });

  test("mono stems average the two sides", () => {
    const d = encodeRender(
      new Float32Array([0.5, 0.2]),
      new Float32Array([0.1, 0.2]),
      {rate: 44100, bits: 32, monoStems: true},
      true,
    );
    const v = new DataView(d.buffer);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getFloat32(58, true)).toBeCloseTo(0.3, 6);
  });
});
