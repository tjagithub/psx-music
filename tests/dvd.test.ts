import {describe, expect, test} from "bun:test";
import {scanFile} from "@psx/scan/files";
import {readVox} from "@psx/scan/mgs-voice";
import {openDisc} from "@psx/scan/sources";
import {DVD_FIXTURE, dvdImage} from "./dvd-fixture";

// If dvdImage() changes, rebuild the fixture: bun scripts/tools/make-dvd-fixture.ts DIR
const iso = dvdImage();
const chd = await Bun.file(DVD_FIXTURE).arrayBuffer();
const scan = (d: BlobPart, name: string) => {
  const f = new File([d], name);
  return scanFile(f, [f], () => {});
};

describe("DVD images", () => {
  test("a CHD reads like the ISO, with LZMA, Huffman and FLAC blocks", async () => {
    const d = (await openDisc(new Blob([chd])))!;
    expect(new Set(d.chd!.map.type.filter((t) => t < 4))).toEqual(new Set([0, 2, 3]));
    expect(d.raw).toBeUndefined();
    expect(await d.src.read(0, d.src.size)).toEqual(iso);
    expect(d.chd!.damaged.size).toBe(0);
  });

  test("Metal Gear Solid 2 clips are found on the disc, in either image", async () => {
    const a = await scan(iso as BlobPart, "tiny.iso");
    const b = await scan(chd, "tiny.chd");
    for (const {tracks} of [a, b]) {
      expect(tracks!.map((t) => [t.number, t.folder, t.vox!.to - t.vox!.from])).toEqual([
        [1, "SOUND/VOX.DAT", 1],
        [2, "SOUND/VOX.DAT", 1],
      ]);
      expect(tracks![1].vox!.from).toBe(tracks![0].vox!.from + 1);
    }
    const sound = await readVox(a.tracks![1]);
    expect(sound.parts[0].some((x) => x)).toBe(true);
    expect(await readVox(b.tracks![1])).toEqual(sound);
  });

  test("a damaged block is reported with its file", async () => {
    const d = (await openDisc(new Blob([chd])))!;
    const {map} = d.chd!;
    const bad = new Uint8Array(chd.slice());
    bad[map.offset[map.type.indexOf(2)] + 200] ^= 0x55;
    const r = await scan(bad, "tiny.chd");
    expect(r.warning).toMatch(/^1 damaged block in SOUND\/NOISE.BIN/);
  });
});
