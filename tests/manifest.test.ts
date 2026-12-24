import {describe, expect, test} from "bun:test";
import {scanFile} from "@psx/scan/files";
import type {Manifest, ManifestStore} from "@psx/scan/manifest";
import {encodeAdpcm, makeDisc, makeSeq, makeVab, sine} from "./fixtures";

const vab = makeVab({0: [{vag: 1}]}, [encodeAdpcm(sine(28 * 200, 56), true)]);
const seq = makeSeq([
  0x00, 0xc0, 0, 0x00, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 0, 0x00, 0xff, 0x2f,
]);
const image = makeDisc({"BGM.VAB": vab, "BGM.SEQ": seq});
const disc = (d: Uint8Array = image) => new File([d as BlobPart], "game.bin");

function memory(): ManifestStore & {kept: Map<string, Manifest>; puts: number} {
  const kept = new Map<string, Manifest>();
  return {
    kept,
    puts: 0,
    get: async (id) => kept.get(id),
    async put(id, m) {
      this.puts++;
      kept.set(id, m);
    },
  };
}
const scan = (store?: ManifestStore, f = disc()) => scanFile(f, [f], () => {}, undefined, store);

describe("disc manifest", () => {
  test("a run from the manifest finds the same as a sweep", async () => {
    const store = memory();
    const swept = await scan(store);
    expect(swept.banks.length + swept.seqs.length).toBe(2);
    expect(await scan(store)).toEqual(swept);
    expect(await scan()).toEqual(swept);
    expect(store.puts).toBe(1);
  });

  test("a known disc is not swept", async () => {
    const store = memory();
    await scan(store);
    const [m] = store.kept.values();
    m.jobs = m.jobs.filter((j) => j.sig !== "pQES");
    const r = await scan(store);
    expect([r.banks.length, r.seqs.length]).toEqual([1, 0]);
  });

  test("a signature that is not in its place causes a new sweep", async () => {
    const store = memory();
    const swept = await scan(store);
    const [m] = store.kept.values();
    m.jobs = m.jobs.map((j) => ({...j, offset: j.offset + 4}));
    expect(await scan(store)).toEqual(swept);
    expect(store.puts).toBe(2);
  });

  test("another sweep's manifest is not used", async () => {
    const store = memory();
    const swept = await scan(store);
    const [m] = store.kept.values();
    Object.assign(m, {sweep: "old", jobs: []});
    expect(await scan(store)).toEqual(swept);
    expect(store.puts).toBe(2);
  });
});
