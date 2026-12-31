import {ascii, hex} from "@psx/disc/bytes";
import {type IsoFile, listIso} from "@psx/disc/iso9660";
import {entryAt, type LvlEntry, parseLvlIndex} from "@psx/disc/lvl";
import {unpackPsf} from "@psx/disc/psf";
import type {GlyphNames} from "@psx/formats/mgs-font";
import {discId, type Job, knownJobs, type ManifestStore, sweepId} from "./manifest";
import {
  FINDERS,
  parseJobs,
  type Place,
  type ScanCtx,
  type ScanResult,
  scanSource,
  sweep,
} from "./scanner";
import {chdTracks, type FoundTrack} from "./cdda";
import {damageNote} from "./damage";
import {bootSerial} from "./system-cnf";
import {findXa} from "./xa-scan";
import {findMgsVoice} from "./mgs-voice";
import {exstDisc, findExst} from "./exst-scan";
import {findSvag, type StreamSet} from "./svag-scan";
import {findAds} from "./ads-scan";
import {findMgs2OnDisc, findMgs2Voice, mgs2Streams} from "./mgs2-voice";
import {blobSource, cancellable, memorySource, openDisc, type Source} from "./sources";

const base = (p: string): string =>
  p
    .replace(/^.*[\\/]/, "")
    .replace(/\.[^.]*$/, "")
    .toUpperCase();
const ext = (p: string): string => (p.match(/\.([^.\\/]*)$/)?.[1] ?? "").toUpperCase();
const at = (name: string, inner: number): string => (inner ? name + "@" + hex(inner) : name);

export interface FileScan extends ScanResult {
  kind: string;
  note?: string;
  /** PSF tags (title, game, artist…) when the file is a rip. */
  tags?: Record<string, string>;
  /** Red Book audio tracks of a disc. */
  tracks?: FoundTrack[];
  format?: "bin" | "iso" | "chd" | "ecm";
}

/**
 * FMV and XA streams: video and ADPCM sectors only, so the sweep skips them (a CHD would decode
 * them).
 */
const MEDIA = /\.(STR|XA)$/i;

/** Reads zeros over `files` that are streamed media and over `streams`, without reading them. */
function skipMedia(src: Source, files: IsoFile[], streams: IsoFile[]): Source {
  const media = files.filter((f) => MEDIA.test(f.path) && f.size >= 1 << 20);
  const holes = [...new Set([...media, ...streams])]
    .sort((a, b) => a.lba - b.lba)
    .map((f) => [f.lba * 2048, f.lba * 2048 + Math.ceil(f.size / 2048) * 2048]);
  if (holes.length === 0) return src;
  return {
    size: src.size,
    async read(o, n) {
      n = Math.max(0, Math.min(n, src.size - o));
      const out = new Uint8Array(n);
      const parts: [number, number][] = [];
      let at = o;
      for (const [a, b] of holes) {
        if (b <= at || a >= o + n) continue;
        if (a > at) parts.push([at, a]);
        at = Math.max(at, b);
      }
      if (at < o + n) parts.push([at, o + n]);
      await Promise.all(parts.map(async ([a, b]) => out.set(await src.read(a, b - a), a - o)));
      return out;
    },
  };
}

/** The serial and region of a disc's boot executable, from its SYSTEM.CNF. */
async function readBoot(src: Source, files: IsoFile[]): Promise<Record<string, string> | null> {
  const cnf = files.find((x) => /^SYSTEM\.CNF(;1)?$/i.test(x.path));
  if (!cnf) return null;
  const text = new TextDecoder("latin1").decode(
    await src.read(cnf.lba * 2048, Math.min(cnf.size, 2048)),
  );
  return bootSerial(text);
}

/** A disc image's boot serial without scanning it; null for other files. */
export async function discSerial(b: Blob): Promise<Record<string, string> | null> {
  const disc = await openDisc(b);
  if (!disc) return null;
  const files = await listIso((o, n) => disc.src.read(o, n)).catch(() => [] as IsoFile[]);
  return readBoot(disc.src, files);
}

/** A disc's jobs from its manifest, else from a sweep, which writes one if the disc is `intact`. */
async function discJobs(
  src: Source,
  ctx: ScanCtx,
  intact: () => boolean,
  serial?: string,
  store?: ManifestStore,
): Promise<Job[]> {
  const files = ctx.files?.() ?? [];
  if (!store || files.length === 0) return sweep(src, ctx.onProgress);
  const id = discId(serial, src.size, files);
  const by = sweepId(FINDERS);
  const known = await knownJobs(store, id, by, src);
  if (known) return known;
  const jobs = await sweep(src, ctx.onProgress);
  if (intact()) await store.put(id, {sweep: by, jobs});
  return jobs;
}

/** The streams of the PS2 games that keep them in one file, with the part of the disc they fill. */
async function ps2Streams(
  image: {blob: File; chd: boolean; src: Source},
  files: IsoFile[],
): Promise<StreamSet[]> {
  const exst = exstDisc(files);
  const music = exst ? await findExst(image, exst) : [];
  const svag = await findSvag(image, files);
  return [
    ...(exst && music.length > 0 ? [{tracks: music, hole: exst.stream}] : []),
    ...(svag ? [svag] : []),
    ...(await findAds(image, files)),
  ];
}

/** Scans a disc image: ISO9660 names hits and pairs VH files with their VB files. */
async function scanDisc(
  f: File,
  onProgress: (x: number) => void,
  glyphs?: GlyphNames,
  manifests?: ManifestStore,
  signal?: AbortSignal,
): Promise<FileScan | null> {
  const opened = await openDisc(f);
  if (!opened) return null;
  const disc = cancellable(opened, signal);
  const {src} = disc;
  const files = (await listIso((o, n) => src.read(o, n)).catch(() => [] as IsoFile[])).sort(
    (a, b) => a.lba - b.lba,
  );
  const fileAt = (off: number): IsoFile | null => {
    let lo = 0;
    let hi = files.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const fl = files[mid];
      if (off < fl.lba * 2048) hi = mid - 1;
      else if (off >= fl.lba * 2048 + Math.max(fl.size, 1)) lo = mid + 1;
      else return fl;
    }
    return null;
  };
  const boot = await readBoot(src, files);
  const lvl = new Map<string, LvlEntry[]>();
  const lvlFiles = files.filter((x) => ext(x.path) === "LVL" && x.size >= 0x800);
  const heads = await Promise.all(
    lvlFiles.map((fl) => src.read(fl.lba * 2048, Math.min(fl.size, 0x10000))),
  );
  for (let i = 0; i < lvlFiles.length; i++) {
    const idx = parseLvlIndex(heads[i], lvlFiles[i].size);
    if (idx) lvl.set(lvlFiles[i].path, idx);
  }
  // Metal Gear Solid 2 came on DVDs, which have no raw sectors
  const streams = disc.raw ? [] : await mgs2Streams(src, files);
  const share = streams.reduce((n, x) => n + x.size, 0) / src.size;
  const ctx: ScanCtx = {
    origin: f.name,
    onProgress: (x) => onProgress(share + x * (1 - share)),
    signal,
    place(off) {
      const fl = fileAt(off);
      if (!fl) return {name: f.name + "@" + hex(off), file: "", inner: off};
      const inner = off - fl.lba * 2048;
      const entry = entryAt(lvl.get(fl.path) ?? [], inner)?.name;
      return {
        name: at(fl.path, inner),
        file: fl.path,
        inner,
        fileSize: inner ? undefined : fl.size,
        key: fl.path,
        entry,
      };
    },
    files: () => files.map((x) => ({path: x.path, offset: x.lba * 2048, size: x.size})),
    siblings(place: Place) {
      const dir = place.file.replace(/[^/]*$/, "");
      return files
        .filter((x) => x.path.replace(/[^/]*$/, "") === dir)
        .map((x) => ({path: x.path, offset: x.lba * 2048, size: x.size}));
    },
    async findVb(place: Place, bodySize: number) {
      if (!place.key) return null;
      const want = base(place.key);
      const dir = place.key.replace(/[^/]*$/, "");
      const cands = files.filter((x) => ext(x.path) === "VB" && x.size >= bodySize);
      const vbf =
        cands.find((x) => x.path.startsWith(dir) && base(x.path) === want)
        ?? cands.find((x) => base(x.path) === want)
        ?? cands.find((x) => x.path.startsWith(dir) && x.size === bodySize);
      if (!vbf) return null;
      return {data: await src.read(vbf.lba * 2048, bodySize), name: vbf.path};
    },
  };
  const mgs2 = await findMgs2OnDisc(
    {blob: f, chd: !!disc.chd, src, files, streams},
    (x) => onProgress(x * share),
    signal,
  );
  const music = disc.raw ? [] : await ps2Streams({blob: f, chd: !!disc.chd, src}, files);
  // found streams hold nothing else to look for
  const skip = [...streams, ...music.map((m) => m.hole)];
  const data = skipMedia(src, files, skip);
  const intact = () => !disc.chd?.damaged.size;
  const r = await parseJobs(data, await discJobs(data, ctx, intact, boot?.serial, manifests), ctx);
  const xa = disc.raw ? await findXa(disc.raw, files, f, f.name, !!disc.chd) : [];
  const voice = disc.raw
    ? await findMgsVoice(
        disc.raw,
        files,
        f,
        f.name,
        !!disc.chd,
        xa.length + 1,
        glyphs,
        boot?.serial,
      )
    : [];
  const cd = disc.chd ? chdTracks(disc.chd, f, f.name) : [];
  const tracks = [...cd, ...xa, ...voice, ...mgs2, ...music.flatMap((m) => m.tracks)];
  return {
    ...r,
    tracks,
    tags: boot ?? undefined,
    warning:
      [disc.chd && damageNote(disc.chd, fileAt), r.warning].filter(Boolean).join("; ") || undefined,
    format: disc.format,
    kind: disc.format.toUpperCase() + " disc image, " + files.length + " files",
  };
}

async function scanPsf(f: File): Promise<FileScan | null> {
  const d = new Uint8Array(await f.arrayBuffer());
  const psf = await unpackPsf(d);
  if (!psf) return null;
  const r = await scanSource(memorySource(psf.exe), {
    origin: f.name,
    place: (o) => ({name: at(f.name, o), file: f.name, inner: o}),
  });
  if (psf.tags.title) for (const s of r.seqs) s.title = psf.tags.title;
  const lib = psf.tags._lib ? " (uses " + psf.tags._lib + ")" : "";
  return {...r, kind: "PSF" + lib, tags: psf.tags};
}

/** Scans any dropped file. Loose .VH files are paired with a .VB of the same name. */
export async function scanFile(
  f: File,
  all: File[],
  onProgress: (x: number) => void,
  glyphs?: GlyphNames,
  manifests?: ManifestStore,
  signal?: AbortSignal,
): Promise<FileScan> {
  const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
  if (ascii(head, 0, 3) === "PSF")
    return (await scanPsf(f)) ?? {banks: [], seqs: [], vags: [], kind: "PSF (not PS1)"};
  const mgs2 = await findMgs2Voice(f, all, onProgress, signal);
  if (mgs2) return {banks: [], seqs: [], vags: [], ...mgs2};
  const disc = await scanDisc(f, onProgress, glyphs, manifests, signal);
  if (disc) return disc;
  const vbs = all.filter((x) => ext(x.name) === "VB");
  const ctx: ScanCtx = {
    origin: f.name,
    onProgress,
    signal,
    place: (o) => ({
      name: at(f.name, o),
      file: f.name,
      inner: o,
      fileSize: o ? undefined : f.size,
      key: f.name,
    }),
    async findVb(_p, bodySize) {
      const vbf =
        vbs.find((x) => base(x.name) === base(f.name)) ?? (vbs.length === 1 ? vbs[0] : undefined);
      if (!vbf || vbf.size < bodySize) return null;
      return {data: new Uint8Array(await vbf.slice(0, bodySize).arrayBuffer()), name: vbf.name};
    },
    loose: (name) =>
      Promise.all(
        all
          .filter((x) => x !== f && name.test(x.name))
          .map(async (x) => ({path: x.name, data: new Uint8Array(await x.arrayBuffer())})),
      ),
  };
  const r = await scanSource(blobSource(f), ctx);
  return {...r, kind: ext(f.name) ? ext(f.name) + " file" : "file"};
}
