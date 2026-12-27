import {describe, expect, test} from "bun:test";
import type {TrackEntry} from "../src/library/library";
import {buildLayout} from "../src/library/sunburst-data";
import {exstHeader, streamTable} from "@psx/formats/exst";
import {voiceTexts} from "@psx/formats/exst-text";
import {readExst} from "@psx/scan/exst-scan";
import {scanFile} from "@psx/scan/files";
import {decodeExst} from "../src/scan/exst-decode";
import {encodeAdpcm, makeDisc, sine} from "./fixtures";

const FULL = 0x1fff;
const words = (...v: number[]) => new Uint8Array(new Uint32Array(v).buffer);
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const padded = (d: Uint8Array, to: number) => join(d, new Uint8Array(to - d.length));

interface Spec {
  type: number;
  sectors: number;
  loop?: number;
  channels?: number;
  gain?: number;
}
const header = ({channels = 2, sectors, loop, gain = FULL}: Spec) => {
  const side = (on: number) => Array.from({length: 8}, (_, i) => (i === on ? gain : 0));
  const h = words(0x54535845, channels << 16, 22050, +(loop !== undefined), loop ?? 0, sectors);
  return join(h, words(...side(0), ...side(1), ...Array(8).fill(0)));
};
const SPECS: Spec[] = [
  {type: 0, sectors: 1},
  {type: 1, sectors: 3, loop: 1},
  {type: 1, sectors: 1},
  {type: 1, sectors: 1, loop: 0, gain: 0x1000},
  {type: 2, sectors: 1, loop: 0, channels: 4},
  {type: 0, sectors: 1, loop: 0},
];

/** The streams' table after some other data, as in the game's executable. */
const table = () => {
  let from = 0;
  const rows = SPECS.map((s) => {
    const row = words(from, from * 2048, s.sectors * 2048, 0x3f800000, s.type);
    from += s.sectors;
    return row;
  });
  return join(words(7, 7, 7), new Uint8Array(20), ...rows);
};

/** A sector: a loud left side, and a silent right side. */
const sector = () => join(encodeAdpcm(sine(28 * 64, 56)).subarray(0, 1024), new Uint8Array(1024));

/** Script 0 is empty; script 1 waits, writes "あ" and "い" on two lines, then clears and waits. */
const texts = () => {
  const code = words(0, 0x07, (480 << 4) | 6, 0x41, 2, 0xc1, (240 << 4) | 6, 5, (60 << 4) | 6, 0);
  const line = (a: number, b: number) => join(words(24), Uint8Array.of(a, b, 0, 0));
  return join(
    words(2, 16 + code.length, 16, 20),
    code,
    words(1),
    line(0x82, 0xa0),
    line(0x82, 0xa2),
  );
};

const disc = (exe: Uint8Array) => {
  const heads = join(new Uint8Array(120), ...SPECS.map(header));
  const dir = padded(
    join(
      words(0, 2),
      new Uint8Array(56),
      words(2048, heads.length, 0xc, 0),
      words(2048 + heads.length, texts().length, 0x97, 0),
    ),
    2048,
  );
  const total = SPECS.reduce((n, s) => n + s.sectors, 0);
  const raw = makeDisc({
    "SCPS_150.46": exe,
    "PACK.DAT": join(dir, heads, texts()),
    "STREAM.DAT": join(...Array.from({length: total}, sector)),
  });
  const iso = new Uint8Array((raw.length / 2352) * 2048);
  for (let s = 0; s * 2352 < raw.length; s++)
    iso.set(raw.subarray(s * 2352 + 24, s * 2352 + 24 + 2048), s * 2048);
  const f = new File([iso], "game.iso");
  return scanFile(f, [f], () => {});
};

describe("EXST streams", () => {
  test("a header gives the format, the loop and each channel's levels", () => {
    expect(exstHeader(header(SPECS[1]), 0)).toEqual({
      channels: 2,
      rate: 22050,
      loop: 1,
      sectors: 3,
      mix: [
        [1, 0],
        [0, 1],
      ],
    });
    expect(exstHeader(new Uint8Array(120), 0)).toBeNull();
  });

  test("the table is found by its shape, and only with the right count", () => {
    const rows = streamTable(table(), SPECS.length + 1)!;
    expect(rows[0]).toBeNull();
    expect(rows[2]).toEqual({from: 1, sectors: 3, type: 1});
    expect(streamTable(table(), SPECS.length + 2)).toBeNull();
  });

  test("a disc lists music first, then the other kinds", async () => {
    const {tracks} = await disc(table());
    expect(tracks!.map((t) => [t.name, t.part?.set, t.exst!.id])).toEqual([
      ["Music 1", "Music", 2],
      ["Scene 1", "Scenes that end in music", 6],
      ["Short piece 1", "Short pieces", 3],
      ["Ambience 1", "Ambience", 4],
      ["Ambience 2", "Ambience", 5],
      ["1: あ い", undefined, 1],
    ]);
    expect(tracks!.at(-1)!.cues).toEqual([{at: 2, dur: 1, text: "あ\nい"}]);
  });

  test("streams say what they are, and where each sits in its file", async () => {
    const {tracks} = await disc(table());
    const [music] = tracks!;
    const voice = tracks!.at(-1)!;
    expect([music.noun, music.role, voice.noun, voice.role]).toEqual([
      "stream",
      undefined,
      "voice clip",
      "voice",
    ]);
    expect(music.facts!.slice(0, 2)).toEqual(["SPU-ADPCM stream", "22.05 kHz stereo"]);
    const layout = buildLayout(tracks as TrackEntry[], music as TrackEntry)!;
    expect(layout.slices.length).toBe(tracks!.length);
    expect(layout.slices[0]).toMatchObject({at: 0, tracks: [voice]});
    expect(layout.sets).toContain("Music");
  });

  test("scripts give the stream they name and its timed lines", () => {
    const cues = [{at: 2, dur: 1, text: "あ\nい"}];
    expect(voiceTexts(texts())).toEqual([{stream: 1, cues}]);
    expect(voiceTexts(new Uint8Array(64))).toEqual([]);
  });

  test("a disc without the table lists nothing", async () => {
    expect((await disc(new Uint8Array(4096))).tracks).toEqual([]);
  });

  test("a loop plays twice and fades; the sides stay apart", async () => {
    const {tracks} = await disc(table());
    const [music, , piece] = tracks!;
    const perSector = 64 * 28;
    const pcm = new Int16Array(decodeExst(await readExst(music)).buffer);
    const seconds = pcm.length / 2 / music.rate;
    expect(seconds).toBeGreaterThan((5 * perSector) / music.rate + 7.9);
    expect(seconds).toBeCloseTo(music.duration, 0);
    const left = pcm.filter((_, i) => i % 2 === 0);
    const peak = (d: Int16Array) => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    expect(peak(left.subarray(0, 4000))).toBeGreaterThan(8000);
    expect(peak(left.subarray(-100))).toBeLessThan(100);
    expect(pcm.every((v, i) => i % 2 === 0 || v === 0)).toBe(true);

    const once = decodeExst(await readExst(piece));
    expect(once.length / 4).toBe(perSector);
    expect(once.length / 4 / piece.rate).toBeCloseTo(piece.duration, 6);
  });
});
