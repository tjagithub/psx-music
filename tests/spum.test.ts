import {describe, expect, test} from "bun:test";
import {fft} from "@psx/scan/finders/fft";
import {wvd} from "@psx/scan/finders/wvd";
import {readSpum, type SpumSource, writeSpum} from "../src/export/spum";
import {unzip} from "../src/export/zip";
import {isPack, openPack} from "../src/scan/pack";

const bank = (name: string, vb: number[]) => ({
  name,
  origin: "a",
  offset: 0,
  file: "",
  inner: 0,
  format: "VAB",
  family: "sony",
  programs: [null],
  vagOffsets: [0, 4],
  vagSizes: [4, 4],
  mvol: 127,
  vb: new Uint8Array(vb),
  vbFrom: "",
  fit: 1,
  keys: new Map([[1, [60, 62]]]),
});

const source: SpumSource = {
  name: "disc",
  kind: "test",
  banks: [bank("one", [1, 2, 3, 4, 5, 6, 7, 8, 9]), bank("two", [5, 6, 7, 8, 1, 2, 3, 4])],
  seqs: [],
  vags: [],
  parsers: {},
};

describe("spum", () => {
  test("reads back what was written", async () => {
    const data = new Uint8Array(await (await writeSpum([source])).arrayBuffer());
    expect(await readSpum(data)).toEqual([source]);
  });

  test("stores a sample two banks share once", async () => {
    const data = new Uint8Array(await (await writeSpum([source])).arrayBuffer());
    const chunks = [...unzip(data).keys()].filter((n) => n.startsWith("chunks/"));
    expect(chunks).toHaveLength(3);
  });

  test("opens as one scan result per disc", async () => {
    const two = {...source, name: "disc 2", warning: "damaged"};
    const f = new File([await writeSpum([source, two])], "Pack.SPUM");
    expect(isPack(f.name)).toBe(true);
    const found = await openPack(f);
    expect(found.map((e) => [e.file, e.warning, e.more])).toEqual([
      ["disc", undefined, true],
      ["disc 2", "damaged", false],
    ]);
    // The worker transfers each body, which fails if two share a buffer.
    const bodies = found.flatMap((e) => e.banks.map((b) => b.vb.buffer));
    expect(new Set(bodies).size).toBe(4);
    expect(found[1].banks[0].vb).toEqual(source.banks[0].vb);
  });

  test("warns when a parser changed after the pack was made", async () => {
    const warning = async (parsers?: Record<string, number>) =>
      (await openPack(new File([await writeSpum([{...source, parsers}])], "a.spum")))[0].warning;
    expect(await warning({fft: fft.version, wvd: wvd.version})).toBeUndefined();
    expect(await warning({fft: fft.version - 1, wvd: wvd.version})).toContain("(fft)");
    expect(await warning({gone: 1})).toContain("(gone)");
    expect(await warning()).toContain("rebuild this pack");
  });

  test("rejects other files", async () => {
    await expect(readSpum(new Uint8Array(40))).rejects.toThrow("not a zip");
  });
});
