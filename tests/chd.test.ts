import {describe, expect, test} from "bun:test";
import {deflateRawSync} from "node:zlib";
import {Chd, useHunkPool} from "@psx/scan/chd";
import {decodeHunk} from "@psx/scan/chd-codecs";
import {flacDecodeStereo} from "@psx/disc/flac";
import {hunkPool} from "@psx/scan/chd-pool";
import {scanFile} from "@psx/scan/files";
import {openDisc} from "@psx/scan/sources";
import {CHD_FIXTURE, chdTracks} from "./chd-fixture";

// If chdTracks() changes, rebuild the fixture: bun scripts/tools/make-chd-fixture.ts DIR
const {data, audio} = chdTracks();
const blob = () => Bun.file(CHD_FIXTURE);

describe("CHD images", () => {
  test("every hunk matches its stored checksum", async () => {
    const chd = await Chd.open(blob());
    expect(chd.tracks.map((t) => t.type)).toEqual(["MODE2_RAW", "AUDIO"]);
    expect(new Set(chd.map.type)).toEqual(new Set([0, 1, 2, 5]));
    for (let i = 0; i < chd.hunks; i++) await chd.hunk(i);
    expect(chd.damaged.size).toBe(0);
  });

  test.each(["cdlz", "cdzl", "cdfl"])("%s blocks with real subcode are intact", async (codec) => {
    const path = CHD_FIXTURE.replace("tiny", "subcode-" + codec);
    const chd = await Chd.open(Bun.file(path));
    expect(chd.map.type[0]).toBe(0);
    const d = await chd.hunk(0);
    expect(chd.damaged.size).toBe(0);
    expect(d.subarray(2352, 2448).some((x) => x)).toBe(true);
  });

  test("sectors match the source tracks, with sync and parity rebuilt", async () => {
    const chd = await Chd.open(blob());
    const lz = chd.map.type.indexOf(0);
    const head = new Uint8Array(
      await blob()
        .slice(chd.map.offset[lz], chd.map.offset[lz] + 1)
        .arrayBuffer(),
    );
    expect(head[0]).not.toBe(0);
    const [d, a] = chd.tracks;
    for (let s = 0; s < d.frames; s++)
      expect(await chd.sector(d.start + s)).toEqual(data.subarray(s * 2352, (s + 1) * 2352));
    for (let f = 0; f < a.frames; f++) {
      const want = audio.slice(f * 2352, (f + 1) * 2352);
      for (let i = 0; i < want.length; i += 2) [want[i], want[i + 1]] = [want[i + 1], want[i]];
      expect(await chd.sector(a.start + f)).toEqual(want);
    }
  });

  test("a disc source reads the data track like the BIN", async () => {
    const chd = (await openDisc(blob()))!;
    const bin = (await openDisc(new Blob([data as BlobPart])))!;
    expect(chd.format).toBe("chd");
    expect(chd.src.size).toBe(bin.src.size);
    expect(await chd.src.read(0, chd.src.size)).toEqual(await bin.src.read(0, bin.src.size));
  });

  test("scanning finds the same songs and banks as the BIN", async () => {
    const file = new File([await blob().arrayBuffer()], "tiny.chd");
    const a = await scanFile(file, [file], () => {});
    const b = await scanFile(new File([data as BlobPart], "tiny.bin"), [], () => {});
    expect(a.kind).toStartWith("CHD disc image");
    expect([a.seqs.length, a.banks.length]).toEqual([b.seqs.length, b.banks.length]);
    expect(a.seqs.length).toBeGreaterThan(0);
  });

  test("a worker pool decodes the same bytes", async () => {
    useHunkPool(
      hunkPool(() => new Worker(new URL("../src/scan/chd-worker.ts", import.meta.url).href), 2),
    );
    try {
      const chd = (await openDisc(blob()))!;
      const bin = (await openDisc(new Blob([data as BlobPart])))!;
      expect(await chd.src.read(0, chd.src.size)).toEqual(await bin.src.read(0, bin.src.size));
    } finally {
      useHunkPool(null);
    }
  });

  test("a damaged block is reported, and the scan keeps the rest", async () => {
    const good = await Chd.open(blob());
    const lz = good.map.type.indexOf(0);
    const bytes = new Uint8Array(await blob().arrayBuffer());
    bytes[good.map.offset[lz] + (good.map.length[lz] >> 1)] ^= 0x55;
    const chd = await Chd.open(new Blob([bytes]));
    for (let i = 0; i < chd.hunks; i++) await chd.hunk(i);
    expect(chd.damaged.has(lz)).toBe(true);
    const f = new File([bytes], "tiny.chd");
    const stored: string[] = [];
    const store = {get: async () => undefined, put: async (id: string) => void stored.push(id)};
    const r = await scanFile(f, [f], () => {}, undefined, store);
    expect(r.kind).toStartWith("CHD disc image");
    expect(r.warning).toMatch(/^\d+ damaged blocks?/);
    expect(stored).toEqual([]);
  });

  test("a FLAC stream that ends inside its header is refused, not read forever", () => {
    const head = Uint8Array.of(0xff, 0xf8, 0x10, 0, 0, 0, 1);
    expect(() => flacDecodeStereo(head, new Uint8Array(4))).toThrow();
  });

  test("a block that inflates to far more than its size is cut there", async () => {
    const src = new Uint8Array(deflateRawSync(new Uint8Array(1 << 26).fill(7)));
    const {data: got, damaged} = await decodeHunk("zlib", src, 100);
    expect(damaged).toBe(false);
    expect(got).toEqual(new Uint8Array(100).fill(7));
    expect((await decodeHunk("zlib", src.subarray(0, 9), 1 << 20)).damaged).toBe(true);
  });

  test("a header with sizes no CD can have is refused", async () => {
    for (const at of [35, 56]) {
      const d = new Uint8Array(await blob().arrayBuffer());
      d[at] = 0xff;
      await expect(Chd.open(new Blob([d]))).rejects.toThrow(/not a CD CHD/);
    }
  });

  test("a damaged map is refused", async () => {
    const d = new Uint8Array(await blob().arrayBuffer());
    const v = new DataView(d.buffer);
    const map = Number(v.getBigUint64(40));
    d[map + 20] ^= 0xff;
    await expect(Chd.open(new Blob([d]))).rejects.toThrow(/CHD map/);
  });
});
