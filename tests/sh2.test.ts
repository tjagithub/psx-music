import {describe, expect, test} from "bun:test";
import {parseSdDt} from "@psx/formats/sddt";
import {CC, NOTE_ON, TEMPO} from "@psx/formats/seq";
import {parseHd} from "@psx/formats/sony-hd";
import {readExst} from "@psx/scan/exst-scan";
import {scanFile} from "@psx/scan/files";
import {Library} from "../src/library/library";
import {decodeExst} from "../src/scan/exst-decode";
import {encodeAdpcm, makeDisc, sine} from "./fixtures";

const text = (s: string) => new TextEncoder().encode(s);
const words = (...v: number[]) => new Uint8Array(new Uint32Array(v).buffer);
const half = (v: number) => [v & 0xff, v >> 8];
const join = (...parts: ArrayLike<number>[]) =>
  Uint8Array.from(parts.flatMap((p) => Array.from(p)));
const padded = (d: Uint8Array, unit: number) =>
  join(d, new Uint8Array(Math.ceil(d.length / unit) * unit - d.length));

/** A chunk of an HD header with one entry. */
const chunk = (type: string, ...body: ArrayLike<number>[]) => {
  const d = join(...body);
  return padded(join(text("IECS" + type), words(20 + d.length, 0, 20), d), 4);
};

/** A bank whose program 0 plays one sample at 24000 Hz, base note 60, on the given core. */
function bank(core: 0 | 1, body: Uint8Array): Uint8Array {
  const program = [...words(36), 1, 20, 127, 64, 0, 0, ...new Uint8Array(26)];
  const split = [
    0,
    0,
    12,
    0,
    96,
    0,
    ...half(256),
    ...half(128),
    ...new Uint8Array(6),
    127,
    64,
    0,
    0,
  ];
  const sample = new Uint8Array(42);
  sample.set([0, 0, 0, 0, 127, 0], 0);
  sample.set([60, 0, 64, 0, 9, 100, 0, ...half(0x80ff), ...half(0x5fc0)], 11);
  sample[41] = core ? 0x2f : 0x1f;
  const chunks = [
    chunk("gorP", program, split),
    chunk("teSS", [0, 0, 127, 1, 0, 0]),
    chunk("lpmS", sample),
    chunk("igaV", words(0), half(24000), [0, 0]),
  ];
  const at = [0x40];
  for (const c of chunks) at.push(at.at(-1)! + c.length);
  const head = join(
    text("IECSsreV"),
    words(16, 0x20000),
    text("IECSdaeH"),
    words(0x30, at[4], body.length, ...at.slice(0, 4)),
  );
  return join(padded(head, 0x40), ...chunks, body);
}

/** A song of one note, with the PS2's tempo command 76 and the volume v. */
function song(id: number, v: number): Uint8Array {
  const len = id % 100;
  const track = [0, 0xcc, 104, 0, 0xc9, 0, 0, 60, 100, len, 60, 0, 0, 0xff, 0];
  const kdt = padded(
    join(text("KDT1"), words(18 + track.length, 480, 1), half(track.length), track),
    16,
  );
  return join(text("tmid"), words(24 + kdt.length, id, 0), [v], new Uint8Array(15), kdt);
}
const effect = (program: number, key: number) =>
  join(text("tvag"), words(0x18, 900, 0), [program, key, 127], new Uint8Array(13));
const block = (...entries: Uint8Array[]) => {
  const d = join(...entries);
  return join(text("SdDt"), words(8), text("sdtr"), words(d.length), d);
};

const TURN = 0x8000;
const loud = encodeAdpcm(sine((TURN / 16) * 28, 56)).subarray(0, TURN);
/** A stream with a full round of both channels, then a short one, whose left side is loud. */
const stream = () => {
  const last = join(loud.subarray(0, 32), [0, 7], new Uint8Array(14).fill(0x77));
  const data = join(loud, new Uint8Array(TURN), last, new Uint8Array(48));
  return join(
    padded(join(text("Svag"), words(data.length, 44100, 2, TURN)), 2048),
    padded(data, 2048),
  );
};

const body = encodeAdpcm(sine(28 * 100, 50));
const soundDat = () =>
  join(
    ...[
      bank(1, body),
      block(effect(0, 40), effect(0, 41), song(10051, 127)),
      bank(0, encodeAdpcm(sine(28 * 100, 80))),
      block(song(50001, 100)),
      bank(1, body),
      block(song(10051, 127)),
    ].map((d) => padded(d, 2048)),
    stream(),
    stream(),
  );

const disc = () => {
  const raw = makeDisc({"SOUND.DAT": soundDat()});
  const iso = new Uint8Array((raw.length / 2352) * 2048);
  for (let s = 0; s * 2352 < raw.length; s++)
    iso.set(raw.subarray(s * 2352 + 24, s * 2352 + 24 + 2048), s * 2048);
  const f = new File([iso], "game.iso");
  return scanFile(f, [f], () => {});
};

describe("Silent Hill 2", () => {
  test("an HD bank gives tones at the player's rate", () => {
    const hd = parseHd(bank(1, body))!;
    expect(hd).toMatchObject({core: 1, vagOffsets: [0, 0], vagSizes: [0, body.length]});
    const [tone] = hd.programs[0]!.tones;
    expect(tone).toMatchObject({min: 12, max: 96, vol: 100, pan: 64, mode: 4, vag: 1});
    expect([tone.pbmin, tone.pbmax, tone.adsr1, tone.adsr2]).toEqual([2, 1, 0x80ff, 0x5fc0]);
    // base note 60 plays 24000 Hz, so the key that plays 44100 Hz is 10.53 above it
    expect(tone.center - tone.shift / 128).toBeCloseTo(60 + 12 * Math.log2(44100 / 24000), 2);
    expect(parseHd(new Uint8Array(64))).toBeNull();
  });

  test("a block gives songs with their volume and tempo, and the effects' keys", () => {
    const {songs, keys} = parseSdDt(block(effect(3, 40), song(50001, 100), effect(3, 41)));
    expect([...keys]).toEqual([[3, [40, 41]]]);
    const [{id, seq}] = songs;
    expect(id).toBe(50001);
    expect(seq.gain).toBeCloseTo((0.3 * 100) / 127, 6);
    expect(seq.reverb).toEqual({type: 4, depth: 0x2800});
    // step 104 at one update per 1950 us, on the driver's 120-tick quarter
    const tempo = seq.events.filter((e) => e.kind === TEMPO).at(-1)!;
    expect(60e6 / tempo.a).toBeCloseTo((60 * 104 * 1e6) / (1950 * 256 * 120), 1);
    expect(seq.events.filter((e) => e.kind === CC && e.a === 76)).toEqual([]);
    expect(seq.events.filter((e) => e.kind === NOTE_ON).map((e) => e.a)).toEqual([60]);
    expect(parseSdDt(block(song(1, 127)), 1).songs[0].seq.reverb).toEqual({type: 2, depth: 0x1400});
  });

  test("each song plays on the bank before it; copies are listed once", async () => {
    const r = await disc();
    expect(r.banks.map((b) => [b.family, b.keys?.get(0)])).toEqual([
      ["kdt", [40, 41]],
      ["kdt", undefined],
    ]);
    const lib = new Library();
    lib.add("game.iso", r.kind, r);
    expect(lib.songs.map((s) => [s.short, lib.bank(s.bankId)?.offset])).toEqual([
      ["Effects and ambience · Effect 10051", r.banks[0].offset],
      ["Song 50001", r.banks[1].offset],
    ]);
  });

  test("streams follow the banks; the sides stay apart and the closing frame is silent", async () => {
    const {tracks} = await disc();
    expect(tracks!.map((t) => t.name)).toEqual(["Stream 1", "Stream 2"]);
    const pcm = new Int16Array(decodeExst(await readExst(tracks![1])).buffer);
    expect(pcm.length / 2).toBe((TURN / 16 + 3) * 28);
    expect(pcm.length / 2 / 44100).toBeCloseTo(tracks![1].duration, 6);
    const peak = (d: Int16Array) => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak(pcm.filter((_, i) => i % 2 === 1))).toBe(0);
    expect(peak(pcm.subarray(-6 * 28, -2 * 28))).toBeGreaterThan(1000);
    expect(peak(pcm.subarray(-2 * 28))).toBe(0);
  });
});
