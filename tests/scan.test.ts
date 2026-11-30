import {describe, expect, test} from "bun:test";
import {listIso} from "@psx/disc/iso9660";
import {type BankCand, pairAll, type SongCand} from "../src/library/pairing";
import {scanFile} from "@psx/scan/files";
import {openDisc} from "@psx/scan/sources";
import {encodeAdpcm, makeDisc, makeSeq, makeVab, sine} from "./fixtures";

const sample = encodeAdpcm(sine(28 * 200, 56), true);
const vab = makeVab({0: [{vag: 1}], 5: [{vag: 2, min: 40, max: 80}]}, [
  sample,
  encodeAdpcm(sine(28 * 300, 40)),
]);
const vhLen = 32 + 2048 + 2 * 512 + 512;
const seq = makeSeq([
  0x00, 0xc0, 5, 0x00, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 0, 0x00, 0xff, 0x2f,
]);
const file = (d: Uint8Array, name: string) => new File([d as BlobPart], name);

function song(file: string, offset: number): SongCand {
  const events = [
    {delta: 0, kind: 3, ch: 0, a: 5, b: 0},
    {delta: 0, kind: 0, ch: 0, a: 60, b: 100},
  ];
  return {
    origin: "a",
    file,
    offset,
    family: "sony",
    seq: {resolution: 480, tempo: 500000, beats: 4, byteLength: 0, events},
  };
}
function bank(file: string, offset: number, covers = true): BankCand {
  const programs: any[] = Array.from({length: 128}, () => null);
  if (covers)
    programs[5] = {
      index: 5,
      mvol: 127,
      prior: 0,
      mode: 0,
      mpan: 64,
      tones: [{min: 0, max: 127}],
    };
  return {origin: "a", file, offset, family: "sony", programs, fit: 1};
}

describe("disc scanning", () => {
  const img = makeDisc({
    "BGM.VAB": vab,
    "BGM.SEQ": seq,
    "SE.VH": vab.subarray(0, vhLen),
    "SE.VB": vab.subarray(vhLen),
  });

  test("raw image maps logical sectors and lists ISO files", async () => {
    const disc = (await openDisc(new Blob([img as BlobPart])))!;
    expect(disc.format).toBe("bin");
    const files = await listIso((o, n) => disc.src.read(o, n));
    expect(files.map((f) => f.path).sort()).toEqual([
      "SOUND/BGM.SEQ",
      "SOUND/BGM.VAB",
      "SOUND/SE.VB",
      "SOUND/SE.VH",
    ]);
    const vabFile = files.find((f) => f.path.endsWith("BGM.VAB"))!;
    const back = await disc.src.read(vabFile.lba * 2048, vab.length);
    expect(back).toEqual(vab);
  });

  test("finds banks and sequences by file name, pairing VH with VB", async () => {
    const r = await scanFile(file(img, "game.bin"), [], () => {});
    expect(r.kind).toContain("BIN");
    expect(r.seqs.map((s) => s.name)).toEqual(["SOUND/BGM.SEQ"]);
    const names = r.banks.map((b) => b.name).sort();
    expect(names).toEqual(["SOUND/BGM.VAB", "SOUND/SE.VH"]);
    const se = r.banks.find((b) => b.name === "SOUND/SE.VH")!;
    expect(se.vbFrom).toBe("SOUND/SE.VB");
    expect(se.vb).toEqual(vab.subarray(vhLen));
  });

  test("loose VH + VB files are paired", async () => {
    const vb = file(vab.subarray(vhLen), "MUSIC.VB");
    const r = await scanFile(file(vab.subarray(0, vhLen), "MUSIC.VH"), [vb], () => {});
    expect(r.banks.length).toBe(1);
    expect(r.banks[0].vbFrom).toBe("MUSIC.VB");
  });

  test("PSF payload is inflated and scanned", async () => {
    const exe = new Uint8Array(4096 + vab.length + seq.length);
    exe.set(vab, 2048);
    exe.set(seq, 2048 + vab.length + 16);
    const z = new Uint8Array(
      await new Response(
        new Blob([exe]).stream().pipeThrough(new CompressionStream("deflate")),
      ).arrayBuffer(),
    );
    const psf = new Uint8Array(16 + z.length + 32);
    const v = new DataView(psf.buffer);
    psf.set([0x50, 0x53, 0x46, 0x01]);
    v.setUint32(8, z.length, true);
    psf.set(z, 16);
    psf.set(new TextEncoder().encode("[TAG]title=Stage 1\n"), 16 + z.length);
    const r = await scanFile(file(psf, "stage1.minipsf"), [], () => {});
    expect(r.banks.length).toBe(1);
    expect(r.seqs.length).toBe(1);
    expect(r.seqs[0].title).toBe("Stage 1");
    expect(r.seqs[0].file).toBe("stage1.minipsf");
  });

  test("pairing prefers the bank that covers the notes", () => {
    const s = song("X.SEQ", 0);
    const empty = bank("Y.VAB", 0, false);
    const good = {...bank("Z.VAB", 0), origin: "b"};
    expect(pairAll([s], [empty, good])).toEqual([1]);
  });

  test("pairing follows the archive layout (bank before its song)", () => {
    const banks = [bank("DATA.DAT", 0), bank("DATA.DAT", 0x1000), bank("DATA.DAT", 0x1900)];
    const songs = [song("DATA.DAT", 0x800), song("DATA.DAT", 0x1800)];
    expect(pairAll(songs, banks)).toEqual([0, 1]);
  });

  test("archive layout holds for a song the bank only partly covers", () => {
    const own = bank("E1.LVL", 0);
    for (const t of own.programs[5]?.tones ?? []) {
      t.min = 60;
      t.max = 60;
    }
    const chord = song("E1.LVL", 0x3000);
    chord.seq.events.push(
      {delta: 0, kind: 0, ch: 0, a: 48, b: 100},
      {delta: 0, kind: 0, ch: 0, a: 72, b: 100},
    );
    const voices = bank("C1.LVL", 0x9000);
    expect(pairAll([song("E1.LVL", 0x2000), chord, song("E1.LVL", 0x4000)], [own, voices])).toEqual(
      [0, 0, 0],
    );
  });

  test("pairing uses the driver bank tag over position", () => {
    const banks = [
      {...bank("A.WD", 0), tag: 3},
      {...bank("B.WD", 0), tag: 0},
    ];
    const s = {...song("MUSIC_01.SMD", 0), tag: 0};
    expect(pairAll([s], banks)).toEqual([1]);
  });
});
