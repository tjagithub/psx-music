import {describe, expect, test} from "bun:test";
import {BEND, CC, LOOP_END, LOOP_START, NOTE_OFF, NOTE_ON, PROGRAM} from "@psx/formats/seq";
import {parseLcd, parseWmd} from "@psx/formats/wess";
import {scanFile} from "@psx/scan/files";

function le(d: number[], v: number, n = 4): void {
  for (let i = 0; i < n; i++) d.push((v >>> (8 * i)) & 0xff);
}
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** One track: 24-byte header (patch 0, volume 100, 192 ppq, 120 BPM), labels, then events. */
function track(labels: number[], data: number[], reverb = 0x28): number[] {
  const t = [1, 24, 0x80, 0, 1, reverb];
  le(t, 0, 2);
  le(t, 0, 2);
  t.push(100, 64, 0, 0);
  le(t, 192, 2);
  le(t, 120, 2);
  le(t, labels.length, 2);
  le(t, data.length);
  for (const l of labels) le(t, l);
  return [...t, ...data];
}

// Song: null (the loop label), key 60 on, bend +4096, key off 12 s later, jump to label 0, end.
const song = track(
  [1],
  [0, 0x23, 0, 0x11, 60, 100, 0, 0x09, 0x00, 0x10, 0xa4, 0x00, 0x12, 60, 0, 0x20, 0, 0, 0, 0x22],
);
const sfx = track([], [0, 0x11, 64, 127, 0x10, 0x12, 64, 0, 0x22], 0);

function wmd(): Uint8Array<ArrayBuffer> {
  const d = [...ascii("SPSX")];
  le(d, 1);
  le(d, 2, 2);
  d.push(1, 0x1a, 0x19, 2, 2, 2);
  le(d, 15);
  d.push(1, 24);
  for (const v of [0, 1, 4, 1, 16, 1, 12, 0, 0]) le(d, v, 2);
  le(d, 0);
  d.push(1, 0, 0, 0); // patch 0: one key map from map 0
  d.push(0x80, 0x80, 100, 64, 60, 0, 0, 127, 2, 2, 0, 0, 0xff, 0x80, 0xcf, 0x5f);
  le(d, 0);
  le(d, 32);
  le(d, 0);
  for (const t of [song, sfx]) {
    le(d, 1, 2);
    le(d, 0, 2);
    d.push(...t);
  }
  return new Uint8Array(d);
}

function lcd(): Uint8Array<ArrayBuffer> {
  const d = new Uint8Array(2048 + 32);
  d.set([1, 0, 0, 0]);
  d[2048 + 16 + 1] = 1; // end flag on the sample's second block
  return d;
}

describe("Williams WESS (.WMD + .LCD)", () => {
  test("patches, looping song, bend and one-shot effect", () => {
    const m = parseWmd(wmd())!;
    expect(m.sampleSizes).toEqual([32]);
    expect(m.programs[0]!.tones[0]).toMatchObject({
      center: 60,
      mode: 0,
      vol: 100,
      vag: 1,
      pbmax: 2,
      adsr1: 0x80ff,
    });
    const [s, fx] = m.seqs;
    expect(s.loops).toBe(true);
    expect(fx.loops).toBe(false);
    expect(s.samples).toEqual(new Set([0]));
    let t = 0;
    const ev = s.seq.events.map((e) => ({...e, t: (t += e.delta)}));
    const at = (kind: number) => ev.find((e) => e.kind === kind)!;
    expect(at(PROGRAM)).toMatchObject({a: 0, t: 0});
    expect(ev.find((e) => e.kind === CC && e.a === 7)).toMatchObject({b: 100});
    expect(at(NOTE_ON)).toMatchObject({a: 60, b: 100, t: 0});
    expect(at(BEND)).toMatchObject({a: 4096});
    expect(at(NOTE_OFF)).toMatchObject({a: 60, t: 4608});
    expect(at(LOOP_START).t).toBe(0);
    expect(at(LOOP_END).t).toBe(4608);
    expect(60e6 / s.seq.tempo).toBe(120);
    const rev = (q: typeof s) => q.seq.events.find((e) => e.kind === CC && e.a === 91)?.b;
    expect([rev(s), rev(fx)]).toEqual([127, 0]);
  });

  test("an .LCD only fits the module whose sample sizes it matches", () => {
    expect(parseLcd(lcd(), [32])).toEqual([{id: 0, offset: 2048}]);
    expect(parseLcd(lcd(), [48])).toBeNull();
  });

  test("scanning pairs the module with the .LCD beside it", async () => {
    const w = new File([wmd()], "SND.WMD");
    const l = new File([lcd()], "MUSIC.LCD");
    const r = await scanFile(w, [w, l], () => {});
    const banks = r.banks.filter((b) => b.family === "wess");
    expect(banks).toHaveLength(1);
    expect(banks[0]).toMatchObject({vbFrom: "MUSIC.LCD", fit: 1});
    const seqs = r.seqs.filter((s) => s.family === "wess");
    expect(seqs.map((s) => s.part)).toEqual([
      {set: "Songs", name: "Song 0"},
      {set: "Sound effects", name: "SFX 1"},
    ]);
    expect(seqs.every((s) => s.tag === banks[0].tag)).toBe(true);
  });
});
