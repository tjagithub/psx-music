// Scans PS1 disc images headless: which music formats each top folder holds, and what nothing claimed.
// Usage: bun scripts/tools/census.ts DIR|IMAGE... [--json OUT]
import {readdir, stat} from "node:fs/promises";
import {join} from "node:path";
import {ascii} from "@psx/disc/bytes";
import {type IsoFile, listIso} from "@psx/disc/iso9660";
import {type FileScan, scanFile} from "@psx/scan/files";
import {openDisc} from "@psx/scan/sources";

/** Streams, boot files and pictures: never music containers. */
const SKIP = /\.(STR|XA|MOV|BS|TIM|CNF|EXE|IRX|DAT;?\d*\.BAK)$|^[A-Z]{4}_\d{3}\.\d{2}/i;
const MIN_QUIET = 64 << 10;

interface Image {
  path: string;
  name: string;
  audioTracks: number;
}
interface Folder {
  hits: Record<string, number>;
  quietFiles: number;
  quietBytes: number;
}
interface Quiet {
  disc: string;
  path: string;
  size: number;
  magic: string;
}
interface DiscCensus {
  name: string;
  serial?: string;
  region?: string;
  kind: string;
  seconds: number;
  audioTracks: number;
  folders: Record<string, Folder>;
  quiet: Quiet[];
}

const top = (p: string): string => (p.includes("/") ? p.slice(0, p.indexOf("/")) + "/" : "(root)");
const strip = (p: string): string => p.replace(/;\d+$/, "");

/** First four bytes as text when printable, else as hex. */
function magicOf(d: Uint8Array): string {
  const s = ascii(d, 0, 4);
  if (s.length === 4 && /^[\x20-\x7E]{4}$/.test(s)) return JSON.stringify(s);
  return Array.from(d.subarray(0, 4), (b) => b.toString(16).padStart(2, "0")).join(" ");
}

/** The data track a folder's cue names, else its biggest BIN. */
async function dataTrack(
  arg: string,
  cue: string[],
  pick: (re: RegExp) => string[],
): Promise<Image | undefined> {
  const text = cue.length > 0 ? await Bun.file(cue[0]).text() : "";
  const first = text.match(/FILE\s+"([^"]+)"/i)?.[1];
  const audio = (text.match(/TRACK\s+\d+\s+AUDIO/gi) ?? []).length;
  if (first && (await Bun.file(join(arg, first)).exists()))
    return {path: join(arg, first), name: first, audioTracks: audio};
  // No cue, or one naming a file since renamed: take the biggest image.
  const bins = pick(/\.(bin|img)$/i);
  const sizes = await Promise.all(bins.map(async (p) => (await stat(p)).size));
  const i = sizes.indexOf(Math.max(...sizes));
  if (i < 0) return undefined;
  return {path: bins[i], name: bins[i].replace(/^.*\//, ""), audioTracks: audio};
}

/** One image per disc folder: a CHD or ISO, else the data track a cue names, else the biggest BIN. */
async function findImages(arg: string): Promise<Image[]> {
  const st = await stat(arg);
  if (st.isFile()) return [{path: arg, name: arg.replace(/^.*\//, ""), audioTracks: 0}];
  const names = await readdir(arg);
  const out: Image[] = [];
  const pick = (re: RegExp) => names.filter((n) => re.test(n)).map((n) => join(arg, n));
  const [chd, iso, cue] = [pick(/\.chd$/i), pick(/\.iso$/i), pick(/\.cue$/i)];
  if (chd.length > 0 || iso.length > 0)
    for (const p of [...chd, ...iso])
      out.push({path: p, name: p.replace(/^.*\//, ""), audioTracks: 0});
  else {
    const img = await dataTrack(arg, cue, pick);
    if (img) out.push(img);
  }
  for (const n of names) {
    const p = join(arg, n);
    if ((await stat(p)).isDirectory()) out.push(...(await findImages(p)));
  }
  return out;
}

function hitsByFile(r: FileScan): Map<string, string[]> {
  const m = new Map<string, string[]>();
  const add = (file: string, what: string) => {
    const k = strip(file);
    m.set(k, [...(m.get(k) ?? []), what]);
  };
  for (const s of r.seqs) add(s.file, "seq " + s.format);
  for (const b of r.banks) add(b.file, "bank " + b.format);
  for (const v of r.vags) add(v.file, "vag");
  for (const t of r.tracks ?? []) if (t.xa) add(t.xa.path, "xa");
  return m;
}

async function census(img: Image): Promise<DiscCensus> {
  const t0 = performance.now();
  const f = new File([Bun.file(img.path)], img.name);
  const r = await scanFile(f, [f], () => {});
  const disc = await openDisc(f);
  const files: IsoFile[] = disc ? await listIso((o, n) => disc.src.read(o, n)).catch(() => []) : [];
  const hits = hitsByFile(r);
  const folders: Record<string, Folder> = {};
  const folder = (p: string) => (folders[top(p)] ??= {hits: {}, quietFiles: 0, quietBytes: 0});
  for (const [file, whats] of hits)
    for (const w of whats) folder(file).hits[w] = (folder(file).hits[w] ?? 0) + 1;
  const quiet: Quiet[] = [];
  for (const fl of files) {
    const p = strip(fl.path);
    if (hits.has(p) || fl.size < MIN_QUIET || SKIP.test(p.replace(/^.*\//, ""))) continue;
    folder(p).quietFiles++;
    folder(p).quietBytes += fl.size;
    const head = disc ? await disc.src.read(fl.lba * 2048, 16) : new Uint8Array(4);
    quiet.push({disc: img.name, path: p, size: fl.size, magic: magicOf(head)});
  }
  return {
    name: img.name,
    serial: r.tags?.serial,
    region: r.tags?.region,
    kind: r.kind,
    seconds: (performance.now() - t0) / 1000,
    audioTracks: img.audioTracks,
    folders,
    quiet,
  };
}

const mb = (n: number): string => (n / (1 << 20)).toFixed(1) + " MB";
const summary = (h: Record<string, number>): string =>
  Object.entries(h)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => n + " " + k)
    .join(", ");

function report(d: DiscCensus): void {
  const id = [d.serial, d.region].filter(Boolean).join(", ");
  console.log(
    `\n== ${d.name}${id ? " (" + id + ")" : ""}: ${d.kind}, ${d.audioTracks} CD audio tracks, ${d.seconds.toFixed(1)} s`,
  );
  for (const [name, fo] of Object.entries(d.folders).sort((a, b) => a[0].localeCompare(b[0]))) {
    const found = summary(fo.hits);
    const q = fo.quietFiles
      ? `${found ? "; " : ""}nothing in ${fo.quietFiles} files (${mb(fo.quietBytes)})`
      : "";
    console.log(`  ${name.padEnd(14)} ${found}${q}`);
  }
}

/** Magic numbers of the files nothing claimed, across all discs: leads for formats to add. */
function leads(all: DiscCensus[]): void {
  const by = new Map<string, Quiet[]>();
  for (const q of all.flatMap((d) => d.quiet)) by.set(q.magic, [...(by.get(q.magic) ?? []), q]);
  const rows = [...by].filter(
    ([, qs]) => new Set(qs.map((q) => q.disc)).size > 1 || qs.length >= 3,
  );
  rows.sort((a, b) => b[1].length - a[1].length);
  console.log("\n== Unclaimed files by magic (on 2+ discs or 3+ files)");
  for (const [magic, qs] of rows.slice(0, 40)) {
    const discs = new Set(qs.map((q) => q.disc)).size;
    const exts = [...new Set(qs.map((q) => q.path.match(/\.([^./]+)$/)?.[1] ?? "-"))]
      .slice(0, 5)
      .join(" ");
    const ex = qs
      .slice(0, 2)
      .map((q) => q.path)
      .join(", ");
    console.log(
      `  ${magic.padEnd(13)} ${String(qs.length).padStart(4)} files, ${discs} discs, ${mb(qs.reduce((s, q) => s + q.size, 0))} [${exts}] e.g. ${ex}`,
    );
  }
}

const args = process.argv.slice(2);
const ji = args.indexOf("--json");
const jsonOut = ji >= 0 ? args.splice(ji, 2)[1] : null;
const images = (await Promise.all(args.map(findImages))).flat();
const results: DiscCensus[] = [];
for (const img of images) {
  // optilint-disable-next-line await-in-loop -- one disc at a time keeps the drive reading in order
  const d = await census(img).catch(
    (e: Error) => (console.error(img.name + ": " + e.message), null),
  );
  if (!d) continue;
  results.push(d);
  report(d);
}
leads(results);
if (jsonOut) await Bun.write(jsonOut, JSON.stringify(results, null, 2));
