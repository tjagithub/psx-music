import {describe, expect, test} from "bun:test";
import {BEND, LOOP_END, LOOP_START, NOTE_OFF, NOTE_ON, TEMPO} from "@psx/formats/seq";
import {parseSShd, parseSSsq} from "@psx/formats/sss";
import {Library} from "../src/library/library";
import {Sequencer} from "../src/player/sequencer";
import {Spu} from "@psx/spu/spu";
import {scanFile} from "@psx/scan/files";
import {sss} from "@psx/scan/finders/sss";
import type {ScanCtx, ScanResult} from "@psx/scan/types";
import {encodeAdpcm, sine} from "./fixtures";

const s1 = encodeAdpcm(sine(28 * 200, 56));
const s2 = encodeAdpcm(sine(28 * 120, 40));
const body = new Uint8Array([...s1, ...s2]);

function le(d: Uint8Array, o: number, v: number, n = 4): void {
  for (let i = 0; i < n; i++) d[o + i] = (v >>> (8 * i)) & 0xff;
}
const tag = (d: Uint8Array, o: number, s: string) =>
  d.set(
    [...s].map((c) => c.charCodeAt(0)),
    o,
  );

test("a pack's directory gives each bank its samples, and each song the bank after it", async () => {
  const [song, bank] = [makeSSsq(), makeSShd()];
  const at = 0x200 + ((song.length + 3) & ~3);
  // The bank's entry is padded, so the samples start later than the header ends.
  const data = at + 0x100;
  // A second copy of the song with no bank after it takes the first one's.
  const copy = data + body.length + 0x40;
  const d = new Uint8Array(copy + song.length);
  [0x200, at, data, data + body.length].forEach((v, i) => le(d, 0x100 + 4 * i, v));
  d.set(song, 0x200);
  d.set(bank, at);
  d.set(body, data);
  d.set(song, copy);
  const file = "GAME/DATA/PACK0.PAK";
  const ctx = {
    origin: "disc",
    place: () => ({name: file, file, inner: 0}),
    files: () => [{path: file, offset: 0, size: d.length}],
  };
  const src = {read: async (o: number, n: number) => d.subarray(o, o + n)};
  const out: ScanResult = {banks: [], seqs: [], vags: []};
  const run = sss.start(src as never, ctx as unknown as ScanCtx, out);
  await run.hit(0x200 + 12, "SSsq");
  await run.hit(at + 12, "SShd");
  await run.hit(copy + 12, "SSsq");
  await run.finish?.();
  expect(out.banks[0].vb).toEqual(body);
  expect(out.banks[0].tag).toBeDefined();
  expect(out.seqs.map((s) => s.tag)).toEqual([out.banks[0].tag, out.banks[0].tag]);
});

test("songs take the reverb their game's executable sets", async () => {
  // SetReverbModeType(4); SetReverbDepth(48, 48)
  const words = [0x0c000000, 0x24040004, 0x24040030, 0x0c000000, 0x00802821];
  const exe = new Uint8Array(words.length * 4);
  words.forEach((w, i) => le(exe, i * 4, w));
  const seqs = ["GAME/DATA/PACK0.PAK", "OTHER/SONG.BIN"].map((file) => ({
    file,
    family: "sss",
    tag: 1,
    seq: {reverb: {type: 4, depth: 0x0a00}},
  }));
  const out = {banks: [], seqs, vags: []} as unknown as ScanResult;
  const ctx = {files: () => [{path: "GAME/GAME.EXE", offset: 0, size: exe.length}]};
  const src = {read: async (o: number, n: number) => exe.subarray(o, o + n)};
  await sss.start(src as never, ctx as unknown as ScanCtx, out).finish?.();
  expect(seqs.map((s) => s.seq.reverb.depth)).toEqual([0x3000, 0x0a00]);
});

/** Two one-tone programs: 0 plays sample 1, 1 plays sample 2. */
function makeSShd(): Uint8Array {
  const d = new Uint8Array(0x26 + 2 * 24);
  le(d, 0, d.length);
  le(d, 4, body.length);
  tag(d, 12, "SShd");
  le(d, 16, 0x20);
  le(d, 0x20, 1, 2);
  [0, 1].forEach((p) => {
    const po = 6 + p * 24;
    le(d, 0x22 + 2 * p, po, 2);
    const pr = 0x20 + po;
    d.set([0, 100, 64, 0, 12, 127, 0, 0], pr);
    d.set([0, 127, 60, 0xfc], pr + 8);
    le(d, pr + 12, p ? s1.length / 8 : 0, 2);
    le(d, pr + 14, 0x80ff, 2);
    le(d, pr + 16, 0x5fc8, 2);
    d.set([0, 110, 40, 12, 0x7f, 0x80], pr + 18);
  });
  return d;
}

function makeSSsq(): Uint8Array {
  const ev = [
    0xb0, 99, 20, 0, 6, 127, 0, 0x90, 60, 100, 0x83, 0x60, 60, 0, 0, 0xff, 0x51, 150, 0, 0, 0xe0,
    0x50, 0, 0xc0, 1, 0, 0x90, 62, 90, 0x83, 0x60, 0x80, 62, 0, 0, 0xb0, 99, 30, 0, 0xff, 0x2f,
  ];
  const d = new Uint8Array(16 + 256 + ev.length);
  le(d, 0, 100, 2);
  le(d, 2, 480, 2);
  le(d, 4, 120);
  tag(d, 12, "SSsq");
  for (let c = 0; c < 16; c++) d.set([0, c, c ? 0xff : 0, 100, 64], 16 + c * 16);
  d.set(ev, 16 + 256);
  return d;
}

/**
 * Adds a two-wave LFO table (a ramp and its inverse) and gives program 0's tone the vibrato flag
 * with wave 1.
 */
function withLfo(d: Uint8Array): Uint8Array {
  const b = new Uint8Array(d.length + 16 + 128);
  b.set(d);
  le(b, 0, b.length);
  le(b, 0x18, d.length);
  le(b, d.length, 1, 2); // highest wave index
  le(b, d.length + 2, 16, 2);
  le(b, d.length + 4, 80, 2);
  for (let i = 0; i < 64; i++) {
    b[d.length + 16 + i] = 4 * i;
    b[d.length + 80 + i] = 255 - 4 * i;
  }
  b.set([1, 0xa0], 0x26 + 22);
  return b;
}

/** Archive entry: n block sizes, n offsets (the first is 8n), then the blocks. */
function member(blocks: Uint8Array[]): Uint8Array {
  const n = blocks.length;
  const offs: number[] = [];
  let p = 8 * n;
  for (const b of blocks) {
    offs.push(p);
    p += (b.length + 7) & ~7;
  }
  const d = new Uint8Array((p + 2047) & ~2047);
  blocks.forEach((b, i) => {
    le(d, 4 * i, b.length);
    le(d, 4 * (n + i), offs[i]);
    d.set(b, offs[i]);
  });
  return d;
}

describe("Sony SShd/SSsq", () => {
  test("bank fields", () => {
    const b = parseSShd(makeSShd(), 0);
    expect(b?.vagOffsets).toEqual([0, 0, s1.length]);
    const t = b?.programs[1]?.tones[0];
    expect(t).toMatchObject({
      vag: 2,
      center: 60,
      shift: -32,
      adsr1: 0x80ff,
      adsr2: 0x5fc8,
      vol: 110,
      pan: 40,
      mode: 4,
      pbmax: 12,
    });
  });

  test("LFO waves and the tone vibrato flag", () => {
    const b = parseSShd(withLfo(makeSShd()), 0);
    expect(b?.lfo?.map((w) => [w[0], w[63]])).toEqual([
      [0, 252],
      [255, 3],
    ]);
    expect(b?.programs[0]?.tones[0]).toMatchObject({lfo: 1, mode: 4});
    expect(b?.programs[1]?.tones[0].lfo).toBeUndefined();
    expect(parseSShd(makeSShd(), 0)?.lfo).toEqual([]);
  });

  test("vibrato: CC1 depth swings the pitch at 60 Hz on flagged tones only", () => {
    const d = parseSShd(withLfo(makeSShd()), 0)!;
    const spu = new Spu();
    const sq = new Sequencer(spu);
    sq.load(null, {
      name: "x",
      mvol: 127,
      programs: d.programs,
      vagOffsets: d.vagOffsets,
      vagSizes: d.vagSizes,
      vb: body,
      lfo: d.lfo,
    });
    const sweep = (prog: number, mod: number) => {
      sq.reset();
      sq.ch[0].program = prog;
      sq.control(0, 1, mod);
      sq.noteOn(0, 60, 100);
      const v = spu.voices.find((x) => x.on)!;
      const seen = new Set<number>();
      for (let i = 0; i < 60; i++) {
        sq.driver.tick();
        seen.add(v.pitch);
      }
      return seen.size;
    };
    expect(sweep(0, 127)).toBeGreaterThan(4);
    expect(sweep(0, 0)).toBe(1);
    expect(sweep(1, 127)).toBe(1);
  });

  test("drum kit: one tone per key, ff entries skipped", () => {
    const d = makeSShd();
    const kit = new Uint8Array(8 + 3 * 16).fill(0xff);
    kit.set([0xff, 100, 64, 0, 12, 127, 36, 38]);
    kit.set(d.subarray(0x26 + 8, 0x26 + 24), 8);
    kit.set(d.subarray(0x26 + 24 + 8, 0x26 + 48), 8 + 32);
    const b = new Uint8Array(0x26 + kit.length);
    b.set(d.subarray(0, 0x26));
    b.set(kit, 0x26);
    b.set([0, 0], 0x20);
    le(b, 0, b.length);
    const tones = parseSShd(b, 0)?.programs[0]?.tones ?? [];
    expect(tones.map((t) => [t.min, t.max, t.vag])).toEqual([
      [36, 36, 1],
      [38, 38, 2],
    ]);
  });

  test("events: delta after the event, running status, short tempo meta, 1-byte bend, loops", () => {
    const s = parseSSsq(makeSSsq(), 0);
    expect(s?.resolution).toBe(480);
    expect(s?.tempo).toBe(500000);
    expect(s?.linear).toBe(true);
    expect(s?.reverb).toEqual({type: 4, depth: 0x0a00});
    const ev = s?.events.filter((e) => e.kind !== 2 && e.kind !== 3) ?? [];
    expect(ev.map((e) => [e.kind, e.delta])).toEqual([
      [LOOP_START, 0],
      [NOTE_ON, 0],
      [NOTE_OFF, 480],
      [TEMPO, 0],
      [BEND, 0],
      [NOTE_ON, 0],
      [NOTE_OFF, 480],
      [LOOP_END, 0],
      [8, 0],
    ]);
    expect(ev[3].a).toBe(400000);
    expect(ev[4].a).toBe(16 * 128);
  });

  test("finds a body right after the header, with or without a size word before it", async () => {
    const silent = new Uint8Array([...new Uint8Array(16), ...body]);
    const shd = makeSShd();
    le(shd, 4, silent.length);
    const pad = new Uint8Array((4 - (shd.length % 4)) % 4);
    const size = new Uint8Array(4);
    le(size, 0, silent.length);
    for (const between of [[...pad], [...pad, ...size]]) {
      const disc = new Uint8Array([...shd, ...between, ...silent]);
      const r = await scanFile(new File([disc], "PACK.PAK"), [], () => {});
      expect(r.banks.map((b) => b.vb)).toEqual([silent]);
    }
  });

  test("songs pair with the bank of their entry; embedded copies merge into the original", async () => {
    const sq = makeSSsq();
    const a = member([makeSShd(), sq, body]);
    const sqB = makeSSsq();
    sqB[16 + 256 + 8] = 64;
    const shdB = makeSShd();
    shdB[0x26 + 1] = 90;
    const b = member([shdB, sqB, body]);
    const copy = new Uint8Array(4096);
    copy.fill(0x55, 0, 0x800);
    copy.set(sq, 0x800);
    const disc = new Uint8Array([...a, ...b, ...copy]);
    const r = await scanFile(new File([disc], "KK.DAT"), [], () => {});
    expect(r.banks.map((x) => x.fit)).toEqual([1, 1]);
    const lib = new Library();
    lib.add("KK.DAT", r.kind, r);
    const picks = lib.songs.map((s) => lib.banks.findIndex((x) => x.id === s.bankId));
    expect(picks).toEqual([0, 1]);
    expect(lib.songs[0].copies).toHaveLength(1);
  });

  test("identical banks merge; songs that used the dropped one follow its twin", async () => {
    const sqB = makeSSsq();
    sqB[16 + 256 + 8] = 64;
    const disc = new Uint8Array([
      ...member([makeSShd(), makeSSsq(), body]),
      ...member([makeSShd(), sqB, body]),
    ]);
    const r = await scanFile(new File([disc], "KK.DAT"), [], () => {});
    const lib = new Library();
    lib.add("KK.DAT", r.kind, r);
    expect(lib.banks).toHaveLength(1);
    expect(lib.banks[0].copies).toHaveLength(1);
    expect(lib.songs.map((s) => s.bankId)).toEqual([lib.banks[0].id, lib.banks[0].id]);
  });
});
