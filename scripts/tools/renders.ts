// Checks that a set of songs covering each driver's features still sounds the same.
// Usage: bun scripts/tools/renders.ts check|accept [NAME] [IMAGE...] | pick [IMAGE...]
import {readdir} from "node:fs/promises";
import {basename, join} from "node:path";
import {SLICES} from "./disc-slice";
import {
  type Candidate,
  choose,
  features,
  hashSong,
  type Hashes,
  PARTS,
  playables,
} from "./render-set";

/** By disc and song: the hashes of PARTS, joined by spaces. */
type Stored = Record<string, Record<string, string>>;
const STORE = new URL("renders.json", import.meta.url).pathname;

const [mode, ...rest] = process.argv.slice(2);
const only = rest.find((x) => !x.includes("/")) ?? "";
const started = performance.now();

// Songs come from replay.ts recordings; discs without one (MGS2) are given as images.
const discs = new Map<string, string>();
for (const f of (await readdir(SLICES)).sort())
  if (f.endsWith(".slice")) discs.set(f.replace(/\.slice$/, ""), join(SLICES, f));
for (const path of rest.filter((x) => x.includes("/"))) discs.set(basename(path), path);

const save = (s: Stored) => Bun.write(STORE, JSON.stringify(s, null, 1) + "\n");

/** Chooses the songs again, with no hashes yet. */
async function pick(): Promise<void> {
  const all: Candidate[] = [];
  for (const [disc, path] of discs)
    for (const p of await playables(path))
      all.push({disc, key: p.key, family: p.song.family, features: features(p)});
  const chosen = choose(all);
  const stored: Stored = {};
  for (const {disc, key} of chosen) (stored[disc] ??= {})[key] = "";
  for (const family of new Set(all.map((c) => c.family))) {
    const songs = chosen.filter((c) => c.family === family);
    const covered = [...new Set(songs.flatMap((c) => [...c.features]))].sort();
    console.log(`${family}: ${songs.length} songs; ${covered.join(", ")}`);
  }
  await save(stored);
}

function changed(stored: string, now: Hashes): string[] {
  const was = stored.split(" ");
  return PARTS.filter((_, i) => was[i] !== now[i]);
}

/** Checks or accepts one disc's songs; the number that differ. */
async function runDisc(path: string, songs: Record<string, string>, accept: boolean) {
  const found = new Map((await playables(path)).map((p) => [p.key, p]));
  let bad = 0;
  for (const key of Object.keys(songs)) {
    const p = found.get(key);
    const now = p && hashSong(p);
    if (now?.peak === 0) console.log(`  ${key} is silent`);
    if (accept && now) songs[key] = now.hashes.join(" ");
    const parts = now ? changed(songs[key], now.hashes) : ["missing"];
    if (parts.length === 0) continue;
    bad++;
    console.log(`  ${key} (${p?.song.family ?? "?"}) differs: ${parts.join(", ")}`);
  }
  return bad;
}

async function run(accept: boolean): Promise<boolean> {
  const stored = (await Bun.file(STORE).json()) as Stored;
  const [totals, skipped] = [{songs: 0, bad: 0}, [] as string[]];
  for (const [disc, songs] of Object.entries(stored)) {
    if (!disc.includes(only)) continue;
    const path = discs.get(disc);
    if (!path) {
      skipped.push(disc);
      continue;
    }
    const bad = await runDisc(path, songs, accept);
    totals.songs += Object.keys(songs).length;
    totals.bad += bad;
    console.log(`${disc}: ${Object.keys(songs).length} songs, ${bad || "no"} differences`);
  }
  if (accept) await save(stored);
  for (const d of skipped) console.log(`${d}: NOT CHECKED; give its image`);
  const time = ((performance.now() - started) / 1000).toFixed(1);
  console.log(
    `${totals.songs} songs, ${totals.bad} differ, ${skipped.length} discs skipped, ${time} s`,
  );
  return totals.bad === 0 && totals.songs > 0;
}

if (mode === "pick") await pick();
else if (mode !== "accept" && mode !== "check")
  throw new Error("usage: renders.ts check|accept [NAME] [IMAGE...] | pick [IMAGE...]");
process.exit((await run(mode !== "check")) ? 0 : 1);
