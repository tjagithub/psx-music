import {describe, expect, test} from "bun:test";
import {existsSync} from "node:fs";
import {CC, type Sequence} from "@psx/formats/seq";
import {driverGaps, DRIVERS} from "../src/library/drivers";

const STATUS = ["played", "partial", "missing", "unknown"];
const EVIDENCE = [undefined, "verified", "driver-code", "game-data", "ported", "guess"];
const seq = (cc?: number): Sequence => ({
  resolution: 48,
  tempo: 500000,
  beats: 4,
  byteLength: 0,
  events: cc === undefined ? [] : [{delta: 0, kind: CC, ch: 0, a: cc, b: 1}],
});

describe("driver manifests", () => {
  test("are well formed, one per family, with a write-up that exists", () => {
    expect(new Set(DRIVERS.map((d) => d.family)).size).toBe(DRIVERS.length);
    for (const d of DRIVERS) {
      expect(existsSync(d.doc)).toBe(true);
      expect(new Set(d.effects.map((e) => e.id)).size).toBe(d.effects.length);
      for (const e of d.effects) {
        expect(["spu", "driver"]).toContain(e.runs);
        expect(STATUS).toContain(e.status);
        expect(EVIDENCE).toContain(e.evidence);
        if (e.status !== "played") expect(e.note).toBeTruthy();
      }
    }
  });

  test("give a song the gaps it uses, and list what nothing accounts for", () => {
    const ids = (cc?: number): string[] => driverGaps("kdt", seq(cc)).map((e) => e.id);
    expect(ids()).toEqual([]);
    expect(ids(20)).toEqual([]);
    expect(ids(16)).toEqual(["keypan"]);
    expect(ids(99)).toEqual(["unhandled"]);
    expect(driverGaps("akao", {...seq(), skipped: {c4: 2}})[0].note).toContain("c4 ×2");
    expect(driverGaps("mpk", seq(99)).map((e) => e.id)).toEqual(["other"]);
  });
});
