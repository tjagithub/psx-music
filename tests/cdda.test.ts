import {describe, expect, test} from "bun:test";
import {cueTracks, parseCue, readPcm, SECTOR} from "../src/scan/cdda";
import {guessTracks} from "../src/scan/cd-guess";
import {scanFile} from "../src/scan/files";
import {chdTracks as chdFixture} from "./chd-fixture";

const sized = (name: string, sectors: number, fill = 0) =>
  new File([new Uint8Array(sectors * SECTOR).fill(fill) as BlobPart], name);

describe("CD audio tracks", () => {
  test("reads a single-file cue: tracks end where the next one starts", () => {
    const cue =
      'FILE "DISC.BIN" BINARY\n  TRACK 01 MODE2/2352\n    INDEX 01 00:00:00\n  TRACK 02 AUDIO\n    PREGAP 00:02:00\n    INDEX 01 00:01:00\n  TRACK 03 AUDIO\n    INDEX 00 00:03:00\n    INDEX 01 00:03:10\n';
    expect(parseCue(cue).map((t) => [t.number, t.type, t.index0, t.index1])).toEqual([
      [1, "MODE2/2352", undefined, 0],
      [2, "AUDIO", undefined, 75],
      [3, "AUDIO", 225, 235],
    ]);
    const bin = sized("disc.bin", 300);
    const {tracks, origin, audioOnly} = cueTracks(cue, new File([cue], "disc.cue"), [bin]);
    expect(origin).toBe(bin);
    expect(audioOnly).toEqual([]);
    expect(tracks.map((t) => [t.name, t.at / SECTOR, t.sectors, t.origin])).toEqual([
      ["Track 02", 75, 150, "disc.bin"],
      ["Track 03", 235, 65, "disc.bin"],
    ]);
  });

  test("reads a cue with one file per track, skipping each pregap", () => {
    const cue = [
      'FILE "Game (Track 1).bin" BINARY',
      "  TRACK 01 MODE2/2352",
      "    INDEX 01 00:00:00",
      'FILE "Game (Track 2).bin" BINARY',
      "  TRACK 02 AUDIO",
      "    INDEX 00 00:00:00",
      "    INDEX 01 00:02:00",
    ].join("\r\n");
    const data = sized("Game (Track 1).bin", 20);
    const audio = sized("Game (Track 2).bin", 400);
    const {tracks, audioOnly} = cueTracks(cue, new File([cue], "Game.cue"), [data, audio]);
    expect(audioOnly).toEqual([audio]);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      origin: "Game (Track 1).bin",
      blob: audio,
      at: 150 * SECTOR,
      sectors: 250,
      chd: false,
    });
  });

  test("without a cue sheet, splits the audio after the data track at silences", async () => {
    const sync = [0, ...Array(10).fill(0xff), 0];
    const tone = (n: number) =>
      Int16Array.from({length: n * 1176}, (_, i) => Math.round(Math.sin(i / 9) * 8000));
    const parts = [
      new Uint8Array(20 * SECTOR),
      tone(400),
      new Int16Array(150 * 1176),
      tone(600),
      new Int16Array(200 * 1176),
    ];
    for (let s = 0; s < 20; s++) parts[0].set(sync, s * SECTOR);
    const img = new File(parts as BlobPart[], "disc.bin");
    const t = await guessTracks(img, "disc.bin");
    expect(t.map((x) => [x.name, x.at / SECTOR, x.sectors, x.guessed])).toEqual([
      ["Track 02", 20, 400, true],
      ["Track 03", 570, 600, true],
    ]);
    expect(
      await guessTracks(
        new File([parts[0] as BlobPart, parts[0] as BlobPart], "data.bin"),
        "data.bin",
      ),
    ).toEqual([]);
  });

  test("lists CHD audio tracks and reads them as little-endian PCM", async () => {
    const f = new File([Bun.file("tests/data/tiny.chd")], "tiny.chd");
    const r = await scanFile(f, [f], () => {});
    expect(r.tracks?.map((t) => [t.name, t.chd])).toEqual([["Track 02", true]]);
    const {audio} = chdFixture();
    const pcm = await readPcm(r.tracks?.[0] as NonNullable<typeof r.tracks>[0]);
    expect(pcm).toEqual(audio.subarray(0, pcm.length));
    expect(pcm.length).toBe(audio.length);
  });
});
