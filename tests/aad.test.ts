import {describe, expect, test} from "bun:test";
import {parseAad} from "@psx/formats/aad";
import {aadSongs} from "@psx/formats/aad-song";
import {
  CC,
  END,
  LOOP_END,
  LOOP_START,
  NOTE_ON,
  REFRESH,
  type SeqEvent,
  type Sequence,
} from "@psx/formats/seq";
import {nameHash} from "@psx/scan/finders/aad";
import {scanFile} from "@psx/scan/files";
import {renderSong} from "../src/export/render";
import type {Bank} from "../src/player/types";
import {encodeAdpcm, sine} from "./fixtures";

const le = (v: number, n = 4): number[] =>
  Array.from({length: n}, (_, i) => (v >>> (8 * i)) & 0xff);
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

/** A command without delta. */
const cmd = (op: number, ...p: number[]): number[] => [0, 0xff, op, p.length, ...p];

const seq = (track: number[]): number[] => [
  ...ascii("QSMa"),
  ...le(500_000),
  ...le(480, 2),
  ...le(0x106, 2),
  ...le(1, 2),
  ...le(0, 2),
  ...le(20),
  ...track,
  ...(track.length % 4 ? Array<number>(4 - (track.length % 4)).fill(0) : []),
];

// Selects slot 1, gives it sequence 1 and starts it; in combat (variable 0 is 4) an octave up.
const plain = [...cmd(0x01, 1), ...cmd(0x02, 1), ...cmd(0x39, 0, 4, 0), ...cmd(0x08), ...cmd(0x44)];
const conductor = [...plain, ...cmd(0x1c, 12), ...cmd(0x08), ...cmd(0x44)];
// Key 60 for two beats (a note off is velocity 0): after one, live volume 100, then volume 50 for the next note. Jumps back.
const music = [
  0,
  0xc0,
  0,
  0,
  0x90,
  60,
  100,
  0x83,
  0x60,
  0xff,
  0x10,
  1,
  100,
  0,
  0xb0,
  7,
  50,
  0x83,
  0x60,
  0x90,
  60,
  0,
  ...cmd(0x32, 1),
];

const wave = encodeAdpcm(sine(28 * 64, 56), true);

function bank(): number[] {
  const seqs = [seq(conductor), seq(music)];
  return [
    ...ascii("DNSa"),
    ...[0x28, 0x106, 1, 1, 1, 2, 2, 0, 0].flatMap((v) => le(v)),
    1,
    0,
    0,
    0,
    127,
    64,
    0,
    0,
    10,
    0,
    127,
    64,
    60,
    0,
    0,
    127,
    4,
    2,
    ...le(0x80ff, 2),
    ...le(0x5fc0, 2),
    0,
    0,
    ...le(0),
    ...[0, seqs[0].length].flatMap((v) => le(v)),
    ...[plain.length, 0].flatMap((v) => le(v)),
    ...seqs.flat(),
  ];
}

const timed = (events: SeqEvent[]): (SeqEvent & {t: number})[] => {
  let t = 0;
  return events.map((e) => ({...e, t: (t += e.delta)}));
};

describe("Crystal Dynamics AAD (Soul Reaver)", () => {
  const b = parseAad(new Uint8Array(bank()))!;

  test("bank tables", () => {
    expect(b.seqs).toHaveLength(2);
    expect(b.labels).toEqual([plain.length, 0]);
    expect(b.vagOffsets).toEqual([0, 0]);
    expect(b.programs[0]).toMatchObject({mvol: 127});
    expect(b.programs[0]!.tones[0]).toMatchObject({
      center: 60,
      vag: 1,
      pbmin: 2,
      pbmax: 2,
      mode: 4,
    });
    expect(parseAad(new Uint8Array(bank()).fill(0, 8, 12))).toBeNull();
  });

  test("a damaged program has no tones from outside the tone table", () => {
    const d = new Uint8Array(bank());
    d.fill(0xff, 40, 42);
    expect(parseAad(d)!.programs[0]!.tones).toHaveLength(1);
    d[42] = 9;
    expect(parseAad(d)!.programs[0]!.tones).toEqual([]);
  });

  test("one song for each game state that sounds different", () => {
    const songs = aadSongs(b);
    expect(songs.map((s) => s.name)).toEqual(["Normal", "Combat"]);
    const keys = songs.map((s) => s.seq.events.filter((e) => e.kind === NOTE_ON).map((e) => e.a));
    expect(keys).toEqual([
      [60, 60],
      [72, 72],
    ]);
    expect(songs[0].seq).toMatchObject({tempo: 500_000, latched: true});
  });

  test("the loop, and volume that waits for the next note unless it is live", () => {
    const ev = timed(aadSongs(b)[0].seq.events);
    const at = (kind: number) => ev.filter((e) => e.kind === kind).map((e) => e.t);
    expect([at(LOOP_START), at(LOOP_END), at(END)]).toEqual([[0], [960], [960]]);
    expect(at(REFRESH)).toEqual([480]);
    const volume = ev.filter((e) => e.kind === CC && e.a === 7).map((e) => [e.t, e.b]);
    // The loop starts after the first note, so the note at its end is the next pass's first. Then the
    // volume goes back to what it was after the first note.
    expect(volume).toEqual([
      [480, 100],
      [960, 50],
      [960, 127],
    ]);
  });

  test("scanning names the bank from the big file's directory", async () => {
    const hash = nameHash("\\kain2\\music\\alma\\alma", 4);
    expect(hash).toBe(0x919c12a4);
    const d = new Uint8Array(0x2000 + 8 + wave.length);
    d.set([1, 0, 0, 0, 0, 0, 1, 0, ...le(0x800)]);
    d.set([...le(1), ...le(hash), ...le(0x800), ...le(0x1000), ...le(0)], 0x800);
    d.set(bank(), 0x1000);
    d.set([...ascii("PMSa"), ...le(wave.length), ...wave], 0x2000);
    const f = new File([d], "BIGFILE.DAT");
    const r = await scanFile(f, [f], () => {});
    const banks = r.banks.filter((x) => x.family === "aad");
    expect(banks).toHaveLength(1);
    expect(banks[0]).toMatchObject({entry: "alma", fit: 1, vagSizes: [0, wave.length]});
    const seqs = r.seqs.filter((x) => x.family === "aad");
    expect(seqs.map((x) => x.part)).toEqual([
      {set: "alma", name: "Normal"},
      {set: "alma", name: "Combat"},
    ]);
    expect(seqs.every((x) => x.tag === banks[0].tag)).toBe(true);
  });

  test("the player keeps a note's volume until REFRESH and pans by the square", async () => {
    const player: Bank = {
      name: "aad",
      mvol: 127,
      programs: b.programs,
      vagOffsets: b.vagOffsets,
      vagSizes: [0, wave.length],
      vb: wave,
    };
    const e = (delta: number, kind: number, a = 0, v = 0): SeqEvent => ({
      delta,
      kind,
      ch: 0,
      a,
      b: v,
    });
    const play = async (...then: SeqEvent[]): Promise<[number, number]> => {
      const events = [...then, e(480, END)];
      const s: Sequence = {resolution: 480, tempo: 500_000, beats: 4, events, byteLength: 0};
      const {L, R} = await renderSong({...s, latched: true}, player, {reverbType: 0}, 2);
      // From 0.25 to 0.45 s, after the settings have changed.
      const level = (x: Float32Array) => Math.hypot(...x.subarray(11025, 19845));
      return [level(L), level(R)];
    };
    const note = e(0, NOTE_ON, 60, 127);
    const [full] = await play(note);
    expect(full).toBeGreaterThan(1);
    const [waits] = await play(note, e(48, CC, 7, 0));
    expect(waits / full).toBeCloseTo(1, 3);
    const [live] = await play(note, e(48, CC, 7, 0), e(0, REFRESH));
    expect(live / full).toBeLessThan(0.01);
    const [left, right] = await play(e(0, CC, 10, 96), note);
    expect(left / right).toBeCloseTo(1023 / 4096, 2);
  });
});
