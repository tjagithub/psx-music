// Checks what the scanner finds on real discs, from small recordings of the sectors it reads.
// Usage: bun scripts/tools/replay.ts record IMAGE... | accept IMAGE... | check [NAME]
// record keeps an older recording that found other music, and accept replaces it.
import {mkdir, readdir} from "node:fs/promises";
import {basename, join} from "node:path";
import {useHunkPool} from "@psx/scan/chd";
import {hunkPool} from "@psx/scan/chd-pool";
import {sweepId} from "@psx/scan/manifest";
import {FINDERS} from "@psx/scan/scanner";
import {compare, differences, loadSlice, record, saveSlice, type Slice, SLICES} from "./disc-slice";

const seconds = (t: number) => ((performance.now() - t) / 1000).toFixed(1) + " s";

function list(lines: string[]): void {
  for (const l of lines.slice(0, 20)) console.log("  " + l);
  if (lines.length > 20) console.log(`  and ${lines.length - 20} more`);
}

/** Writes a slice, unless it would hide a change from the older recording; true if it did. */
async function keep(s: Slice, accept: boolean): Promise<boolean> {
  const path = join(SLICES, s.name + ".slice");
  const old = (await Bun.file(path).exists()) ? await loadSlice(path) : undefined;
  const lines = old ? compare(old.marks, s.marks) : [];
  if (lines.length > 0) {
    console.log(`${s.name}: ${lines.length} differences from the older recording`);
    list(lines);
    if (!accept) console.log("  not replaced; use accept if these are right");
  }
  if (lines.length > 0 && !accept) return false;
  await saveSlice(path, s);
  return true;
}

async function recordAll(images: string[], accept: boolean): Promise<boolean> {
  let all = true;
  const worker = new URL("../../src/scan/chd-worker.ts", import.meta.url).href;
  useHunkPool(hunkPool(() => new Worker(worker), 2));
  await mkdir(SLICES, {recursive: true});
  for (const path of images) {
    const t = performance.now();
    try {
      const s = await record(new File([Bun.file(path)], basename(path)));
      const kept = await keep(s, accept);
      all &&= kept;
      if (kept) console.log(`${s.name}: ${s.marks.length} items, ${seconds(t)}`);
      const wrong = (await differences(s)).length;
      if (wrong) console.log(`  ${wrong} items differ when it is replayed`);
    } catch (e) {
      all = false;
      console.log(`${basename(path)}: ${String(e)}`);
    }
  }
  return all;
}

async function check(name: string): Promise<boolean> {
  const t = performance.now();
  const s = await loadSlice(join(SLICES, name));
  if (s.manifest.sweep !== sweepId(FINDERS)) {
    console.log(`${s.name}: the sweep looks for other signatures now; record it again`);
    return false;
  }
  const lines = await differences(s);
  console.log(`${s.name}: ${lines.length || "no"} differences, ${seconds(t)}`);
  list(lines);
  if (lines.length > 0)
    console.log("  if these are right, raise the finder's version and accept them");
  return lines.length === 0;
}

const [mode, ...rest] = process.argv.slice(2);
let same = true;
if (mode === "record" || mode === "accept") same = await recordAll(rest, mode === "accept");
else if (mode === "check") {
  const names = (await readdir(SLICES)).filter((x) => x.includes(rest[0] ?? "")).sort();
  for (const name of names) same = (await check(name)) && same;
} else throw new Error("usage: replay.ts record IMAGE... | accept IMAGE... | check [NAME]");
process.exit(same ? 0 : 1);
