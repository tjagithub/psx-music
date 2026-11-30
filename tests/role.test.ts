import {describe, expect, test} from "bun:test";
import {entryAt, parseLvlIndex} from "@psx/disc/lvl";
import {type BankCand, pairAll, type SongCand} from "../src/library/pairing";
import {roleOf} from "../src/library/role";

function lvl(entries: [string, number, number][]): Uint8Array {
  const d = new Uint8Array(0x800);
  const v = new DataView(d.buffer);
  d.set([0x49, 0x6e, 0x64, 0x78], 8);
  v.setUint32(0x10, entries.length, true);
  for (let i = 0; i < entries.length; i++) {
    const [name, sector, size] = entries[i];
    const e = 0x20 + i * 0x18;
    d.set(new TextEncoder().encode(name), e);
    v.setUint32(e + 12, sector, true);
    v.setUint32(e + 16, Math.ceil(size / 2048), true);
    v.setUint32(e + 20, size, true);
  }
  return d;
}

const song = (file: string): SongCand => ({
  origin: "a",
  file,
  offset: 0x1000,
  family: "sony",
  seq: {
    resolution: 480,
    tempo: 500000,
    beats: 4,
    byteLength: 0,
    events: [{delta: 0, kind: 0, ch: 0, a: 60, b: 100}],
  },
});
function bank(file: string, offset: number, role?: BankCand["role"]): BankCand {
  const programs: any[] = Array.from({length: 128}, () => null);
  programs[0] = {index: 0, mvol: 127, prior: 0, mode: 0, mpan: 64, tones: [{min: 0, max: 127}]};
  return {origin: "a", file, offset, family: "sony", programs, fit: 1, role};
}

describe("bank roles", () => {
  test("names, archive entries and folders give the role", () => {
    expect(roleOf("ABESODSE/E1.LVL", "SPEAKIN.VH")).toBe("voice");
    expect(roleOf("ABESODSE/E1.LVL", "E1SNDFX.VH")).toBe("sfx");
    expect(roleOf("RC/SE1.RC")).toBe("sfx");
    expect(roleOf("MONSTER/SE/MONSE.VH")).toBe("sfx");
    expect(roleOf("MONSTER/BGM/BGM01.VH")).toBe("music");
    expect(roleOf("FKARTS/SOUND/VOICES.VH")).toBe("voice");
    expect(roleOf("HOUSE/STAGE0.VH")).toBeUndefined();
    expect(roleOf("PE.IMG")).toBeUndefined();
  });

  test("LVL index maps offsets to entry names", () => {
    const idx = parseLvlIndex(
      lvl([
        ["E1SNDFX.VH", 2, 3000],
        ["E1SEQ.BSQ", 4, 900],
      ]),
      0x4000,
    );
    expect(idx?.map((e) => e.name)).toEqual(["E1SNDFX.VH", "E1SEQ.BSQ"]);
    expect(entryAt(idx ?? [], 0x1100)?.name).toBe("E1SNDFX.VH");
    expect(entryAt(idx ?? [], 0x2100)?.name).toBe("E1SEQ.BSQ");
    expect(entryAt(idx ?? [], 0x1000 + 3000)).toBeUndefined();
    expect(parseLvlIndex(lvl([["X.VH", 9, 100]]), 0x4000)).toBeNull();
  });

  test("songs avoid voice banks even when they cover every note", () => {
    const banks = [
      bank("E1.LVL", 0x9000, "voice"),
      {
        ...bank("E1.LVL", 0, "sfx"),
        programs: bank("E1.LVL", 0).programs.map((p, i) =>
          i === 0 && p ? {...p, tones: [{...p.tones[0], min: 60, max: 60}]} : p,
        ),
      },
    ];
    expect(pairAll([song("E1.LVL")], banks)).toEqual([1]);
  });

  test("a song stays in its own game folder when that folder has a bank", () => {
    const own = bank("ABE/C1.LVL", 0);
    own.programs[0] = null;
    own.programs[1] = bank("X", 0).programs[0];
    expect(pairAll([song("ABE/S1.LVL")], [bank("RALLY/SAMPLER.DAT", 0), own])).toEqual([1]);
    expect(pairAll([song("ABE/S1.LVL")], [bank("RALLY/SAMPLER.DAT", 0)])).toEqual([0]);
  });
});
