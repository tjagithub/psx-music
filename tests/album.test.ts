import {describe, expect, test} from "bun:test";
import {albumName, albumSongs, planParts, playlist, trackFile, ZipParts} from "../src/export/album";
import {encodeWavBytes} from "../src/export/wav";
import type {SongEntry} from "../src/library/library";

const song = (shelf: string, set?: string) =>
  ({shelf, part: set ? {set, name: "1"} : undefined}) as SongEntry;

describe("album export", () => {
  test("names tracks, the album and the playlist", () => {
    expect(trackFile(0, 9, "The Empress")).toBe("01 The Empress.wav");
    expect(trackFile(4, 120, 'A/B: "C"?')).toBe("005 A_B_ _C_.wav");
    expect(
      albumName([song("Vandal Hearts II.bin"), song("Vandal Hearts II.bin")], " wizard "),
    ).toBe("Vandal Hearts II - wizard");
    expect(albumName([song("a.bin"), song("b.iso")], "")).toBe("PSX Music");
    const m3u = new TextDecoder().decode(
      playlist("X", [{file: "01 A.wav", title: "A", sec: 61.6}]),
    );
    expect(m3u).toBe("#EXTM3U\n#PLAYLIST:X\n#EXTINF:62,A\n01 A.wav\n");
  });

  test("skips sound effects and songs without a bank", () => {
    const list = [song("d", "Song 3"), song("d", "Sound effects 37"), song("d")];
    expect(albumSongs(list, (s) => s !== list[2])).toEqual([list[0]]);
  });

  test("plans parts in track order under the target size", () => {
    expect(planParts([400, 400, 400, 100], 1000)).toEqual([0, 0, 1, 1]);
    expect(planParts([5000, 10], 1000)).toEqual([0, 1]);
    expect(planParts([10, 10, 10])).toEqual([0, 0, 0]);
  });

  test("a zip part is ready once all its tracks are saved or skipped; part 1 holds the playlist", async () => {
    const ready: [number, number][] = [];
    const z = new ZipParts(
      "Al",
      [0, 0, 1],
      () => new TextEncoder().encode("#EXTM3U\n"),
      (p, b) => ready.push([p, b ? b.size : -1]),
    );
    expect(z.parts.map((p) => [p.name, p.tracks])).toEqual([
      ["Al (part 1 of 2).zip", [0, 1]],
      ["Al (part 2 of 2).zip", [2]],
    ]);
    await z.write(2, "c.wav", new Uint8Array(10));
    expect(ready.map((r) => r[0])).toEqual([1]);
    await z.write(1, "b.wav", new Uint8Array(10));
    z.skip(0);
    expect(ready.map((r) => r[0])).toEqual([1, 0]);
    const files = (blob: number) => blob;
    expect(files(ready[1][1])).toBe(
      22 + (30 + 46) * 2 + "b.wav".length * 2 + "Al.m3u8".length * 2 + 10 + 8,
    );
    await z.close();
    expect(ready.length).toBe(2);
    const one = new ZipParts(
      "Al",
      [0, 0],
      () => new Uint8Array(0),
      (p, b) => ready.push([p, b ? 1 : -1]),
    );
    expect(one.parts[0].name).toBe("Al.zip");
    one.skip(0);
    one.skip(1);
    expect(ready.at(-1)).toEqual([0, -1]);
  });

  test("WAV INFO tags follow the padded data chunk", () => {
    const d = encodeWavBytes(new Float32Array(3), null, 44100, 24, {INAM: "Destiny", ITRK: "14"});
    const v = new DataView(d.buffer);
    expect(v.getUint32(4, true)).toBe(d.length - 8);
    const at = 44 + 9 + 1;
    expect(new TextDecoder().decode(d.subarray(at, at + 4))).toBe("LIST");
    expect(new TextDecoder().decode(d.subarray(at + 8, at + 20))).toBe("INFOINAM\u0008\0\0\0");
    expect(new TextDecoder().decode(d.subarray(at + 20, at + 27))).toBe("Destiny");
    expect(v.getUint32(at + 4, true)).toBe(d.length - at - 8);
  });
});
