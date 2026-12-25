import {describe, expect, test} from "bun:test";
import {decodeDpcm, firstHead, languageOf, mgs2Text, splitStereo} from "@psx/formats/mgs2";
import {scanFile} from "@psx/scan/files";
import {readVox} from "@psx/scan/mgs-voice";
import {decodeVox} from "../src/scan/mgs-decode";

const le = (...v: number[]) =>
  v.flatMap((x) => [x & 255, (x >> 8) & 255, (x >> 16) & 255, x >>> 24]);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const chunk = (type: number, body: number[], time = 0) => {
  const pad = [...body, ...Array((16 - (body.length % 16)) % 16).fill(0)];
  return [...le(type, pad.length + 16, time, 0), ...pad];
};
const head = (bytes: number, channels: number, codec = 0) =>
  chunk(1, [0, 0, bytes >> 8, bytes & 255, 0, 0x7f, 0xac, 0x44, channels, 0, codec, 0]);
const line = (from: number, to: number, text: number[]) => {
  const t = [...text, 0];
  while (t.length % 4) t.push(0);
  return [...le(from, to, 0, t.length + 16), ...t];
};
const subs = (type: number, lines: number[]) => chunk(type, [...le(lines.length), ...lines]);
const sector = (d: number[]) => [...d, ...Array((2048 - (d.length % 2048)) % 2048).fill(0)];

const clip = (channels: number, audio: number[], extra: number[] = [], codec = 0) =>
  sector([
    ...chunk(0x10, []),
    ...head(audio.length, channels, codec),
    ...chunk(1, audio),
    ...extra,
    ...chunk(0xf0, []),
  ]);
const scan = (d: number[]) => {
  const f = new File([new Uint8Array(d)], "VOX.DAT");
  return scanFile(f, [f], () => {});
};

describe("Metal Gear Solid 2 voice clips", () => {
  test("a loose VOX.DAT lists its clips with their lines in each language", async () => {
    const en = subs(0x10004, [
      ...line(300, 600, ascii("Snake, \x80|do you copy?")),
      ...line(900, 1200, ascii("Yes.")),
      // lip data: size 0 ends the lines
      ...le(13, 7, 0, 0),
    ]);
    const fr = subs(0x20004, line(300, 600, [0x1f, 0x04, ...ascii("coute")]));
    const r = await scan([
      ...clip(1, Array(32).fill(0)),
      ...clip(1, Array(64).fill(0), [...en, ...fr]),
    ]);
    expect(r.kind).toBe("Metal Gear Solid 2 stream");
    expect(r.tracks!.map((t) => t.name)).toEqual(["Clip 1", "Snake, do you copy?"]);
    const t = r.tracks![1];
    expect(t.cues).toEqual([
      {at: 1, dur: 1, text: "Snake, do you copy?"},
      {at: 3, dur: 1, text: "Yes."},
    ]);
    expect(t.langs!.French).toEqual([{at: 1, dur: 1, text: "Écoute"}]);
    expect(t.vox).toMatchObject({from: 1, to: 2, channels: 1, mgs2: true});
    expect(t.duration).toBeCloseTo((4 * 28) / 44100);
  });

  test("stereo audio is regrouped as left half then right half", async () => {
    const run = (v: number, n = 0x800) => Array(n).fill(v);
    const audio = [...run(1), ...run(2), ...run(3), ...run(4), ...run(5, 16), ...run(6, 16)];
    expect([...splitStereo(new Uint8Array(audio))]).toEqual([
      ...run(1),
      ...run(3),
      ...run(5, 16),
      ...run(2),
      ...run(4),
      ...run(6, 16),
    ]);
    const {tracks} = await scan(clip(2, audio));
    const v = await readVox(tracks![0]);
    expect([v.channels, v.parts.length, v.parts[0].length]).toEqual([2, 1, audio.length]);
  });

  test("a DPCM cutscene plays, a byte per side in turn", async () => {
    // 07 and 87 add 0, 0F adds 1, 8F takes 1, 00 adds 1024, F8 takes 1984
    const audio = [0x0f, 0x8f, 0x00, 0x07, 0x87, 0xf8, ...Array(26).fill(0x07)];
    const {tracks} = await scan(clip(2, audio, [], 1));
    expect(tracks![0].duration).toBeCloseTo(16 / 44100, 8);
    const pcm = new Int16Array(decodeVox(await readVox(tracks![0])).buffer);
    expect(pcm.length).toBe(32);
    expect([...pcm.subarray(0, 6)].map((x) => x / 16)).toEqual([1, -1, 1025, -1, 1025, -1985]);
    const mono = decodeDpcm(1, [new Uint8Array([0, 0]), new Uint8Array([0])]);
    expect([...mono].map((x) => x / 16)).toEqual([1024, 1024, 2047, 2047, 2047, 2047]);
  });

  test("a movie, whose video comes before its audio header, is listed", async () => {
    const video = chunk(0xf, Array(4800).fill(1));
    const {tracks} = await scan(
      sector([...chunk(0x10, []), ...video, ...clip(1, Array(32).fill(0)).slice(16)]),
    );
    expect(tracks!.map((t) => t.vox!.from)).toEqual([0]);
  });

  test("damage costs only the clip it is in", async () => {
    const bad = clip(1, Array(32).fill(0));
    bad.fill(0xff, 0, 64);
    const good = clip(1, Array(32).fill(0));
    const {tracks} = await scan([...good, ...bad, ...good]);
    expect(tracks!.map((t) => t.vox!.from)).toEqual([0, 2]);
  });

  test("another codec is reported, and other data is not claimed", async () => {
    const r = await scan(sector([...chunk(0x10, []), ...head(32, 2, 2)]));
    expect([r.tracks, r.warning]).toEqual([[], "this file's audio format is not supported yet"]);
    expect(firstHead(new Uint8Array(2048))).toBeNull();
    // MGS1's marker: a one-byte type and a 24-bit size
    expect(firstHead(new Uint8Array([0x10, 8, 0, 0, ...Array(2044).fill(0)]))).toBeNull();
  });

  test("subtitle types name their language, and marks stay out of the text", () => {
    expect([0x10004, 0x50006, 0x60004, 5].map(languageOf)).toEqual([
      "English",
      "Spanish",
      undefined,
      undefined,
    ]);
    const t = new Uint8Array([...ascii("backup unit"), 0x80, 0x23, 0x83, 0x12, 0]);
    expect(mgs2Text(t, 0, t.length)).toBe("backup unit");
  });
});
