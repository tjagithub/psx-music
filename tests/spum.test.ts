import {describe, expect, test} from "bun:test";
import {readSpum, type SpumSource, writeSpum} from "../src/export/spum";
import {unzip} from "../src/export/zip";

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

  test("rejects other files", async () => {
    await expect(readSpum(new Uint8Array(40))).rejects.toThrow("not a zip");
  });
});
