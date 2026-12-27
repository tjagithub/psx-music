// The sectors one scan of a disc reads, kept as a small file: a scan can be replayed without the disc.
import {homedir} from "node:os";
import {join} from "node:path";
import {type FileScan, scanFile} from "@psx/scan/files";
import type {Manifest, ManifestStore} from "@psx/scan/manifest";
import {openDisc, type RawReader} from "@psx/scan/sources";

const RAW = 2352;
/** What a walk over streamed media looks at in each sector, and how many sectors it reads at once. */
const PEEK = 40;
const WALK = 2048;
/** Game data, so not in the repo; results from before a change can't be rebuilt, so not in /tmp. */
export const SLICES =
  process.env.PSX_SLICES ?? join(homedir(), "Library/Application Support/psx-music/slices");

/** One found item and a hash of everything in it. */
export type Mark = [key: string, hash: string];
/** Bytes written over the image, at an offset in raw sectors. */
export interface Patch {
  at: number;
  bytes: Uint8Array;
}

interface Head {
  name: string;
  size: number;
  lbas: number[];
  /** Sectors that only media walks read: just their first bytes are kept. */
  thin: number[];
  /** The first sector of every read: files and structures start here. */
  starts: number[];
  manifest: Manifest;
  marks: Mark[];
}
export interface Slice extends Head {
  sectors: Map<number, Uint8Array>;
}

/** A raw disc image whose bytes come from `read`, as the File that the scanner takes. */
function imageFile(name: string, size: number, read: RawReader): File {
  const bytes = async (from: number, to: number): Promise<ArrayBuffer> => {
    from = Math.min(Math.max(0, from), size);
    to = Math.min(Math.max(from, to), size);
    const lba = Math.floor(from / RAW);
    const d = await read(lba, Math.ceil(to / RAW) - lba);
    return d.slice(from - lba * RAW, to - lba * RAW).buffer as ArrayBuffer;
  };
  const slice = (from = 0, to = size) => ({
    size: Math.max(0, Math.min(to, size) - from),
    arrayBuffer: () => bytes(from, to),
  });
  return {name, size, slice, arrayBuffer: () => bytes(0, size)} as unknown as File;
}

/** The slice as a disc image. Sectors the recorded scan never read are zeros. */
export function sliceFile(s: Slice, patches: Patch[] = []): File {
  return imageFile(s.name, s.size, async (lba, count) => {
    const out = new Uint8Array(count * RAW);
    for (let i = 0; i < count; i++) {
      const d = s.sectors.get(lba + i);
      if (d) out.set(d, i * RAW);
    }
    for (const {at, bytes} of patches)
      for (let i = 0; i < bytes.length; i++) {
        const o = at + i - lba * RAW;
        if (o >= 0 && o < out.length) out[o] = bytes[i];
      }
    return out;
  });
}

/** A store that always gives this manifest, so a scan does not sweep. */
export const fixedStore = (m: Manifest): ManifestStore => ({
  get: async () => m,
  put: async () => {},
});

/** For JSON.stringify: byte and number arrays become hashes, and maps and sets lists. */
export const plain = (_: string, v: unknown): unknown => {
  if (ArrayBuffer.isView(v))
    return Bun.hash(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).toString(36);
  if (v instanceof Map || v instanceof Set) return [...v];
  if (v && typeof v === "object" && "arrayBuffer" in v) return "blob";
  return v;
};

/** What the app only shows of a track. Its data has a hash, so new wording changes no recording. */
const SHOWN = {
  noun: undefined,
  badge: undefined,
  facts: undefined,
  role: undefined,
  span: undefined,
};

/** A hash of each bank, song, sample and track that a scan found. */
export function marks(r: FileScan): Mark[] {
  const list = (kind: string, items: {name: string}[]): Mark[] =>
    items.map((x, i) => [
      `${kind} ${i} ${x.name}`,
      Bun.hash(JSON.stringify(x, plain)).toString(36),
    ]);
  return [
    ...list("bank", r.banks),
    ...list("song", r.seqs),
    ...list("sample", r.vags),
    ...list(
      "track",
      (r.tracks ?? []).map((t) => ({...t, ...SHOWN})),
    ),
  ];
}

/** Scans a disc image and keeps the sectors that a scan with a known manifest reads. */
export async function record(image: File): Promise<Slice> {
  const disc = await openDisc(image);
  if (!disc?.raw) throw new Error("not a disc image with raw sectors");
  const {raw, src} = disc;
  const size = (src.size / 2048) * RAW;
  let manifest: Manifest | undefined;
  const file = imageFile(image.name, size, raw);
  await scanFile(file, [file], () => {}, undefined, {
    get: async () => undefined,
    put: async (_, m) => void (manifest = m),
  });
  if (!manifest) throw new Error("the scan wrote no manifest");
  const sectors = new Map<number, Uint8Array>();
  const thin = new Set<number>();
  const starts = new Set<number>();
  let walked = -1;
  const kept = imageFile(image.name, size, async (lba, count) => {
    const d = await raw(lba, count);
    const walk = count === WALK || (count < WALK && lba === walked);
    walked = count === WALK ? lba + count : -1;
    starts.add(lba);
    for (let i = 0; i < d.length / RAW; i++) {
      if (!walk) thin.delete(lba + i);
      else if (!sectors.has(lba + i)) thin.add(lba + i);
      sectors.set(lba + i, d.slice(i * RAW, (i + 1) * RAW));
    }
    return d;
  });
  const r = await scanFile(kept, [kept], () => {}, undefined, fixedStore(manifest));
  const lbas = [...sectors.keys()].sort((a, b) => a - b);
  const s: Slice = {
    name: image.name,
    size,
    lbas,
    thin: [],
    starts: [...starts],
    manifest,
    marks: marks(r),
    sectors,
  };
  const small: Slice = {...s, thin: [...thin], sectors: new Map(sectors)};
  for (const lba of thin) small.sectors.set(lba, sectors.get(lba)!.slice(0, PEEK));
  return (await differences(small)).length === 0 ? small : s;
}

/** What a scan of the slice now finds that differs from the recording. */
export async function differences(s: Slice): Promise<string[]> {
  const f = sliceFile(s);
  return compare(
    s.marks,
    marks(await scanFile(f, [f], () => {}, undefined, fixedStore(s.manifest))),
  );
}

/** One line for each item that is new, changed or missing. */
export function compare(before: Mark[], now: Mark[]): string[] {
  const was = new Map(before);
  const lines: string[] = [];
  for (const [key, hash] of now) {
    if (!was.has(key)) lines.push("new      " + key);
    else if (was.get(key) !== hash) lines.push("changed  " + key);
    was.delete(key);
  }
  return [...lines, ...[...was.keys()].map((k) => "missing  " + k)];
}

/** A slice file: the length of the JSON head, the head, then the sectors in disc order. */
export async function saveSlice(path: string, s: Slice): Promise<number> {
  const {sectors, ...head} = s;
  const json = new TextEncoder().encode(JSON.stringify(head));
  const parts = [new Uint8Array(Uint32Array.of(json.length).buffer), json];
  return Bun.write(path, new Blob([...parts, ...s.lbas.map((x) => sectors.get(x)!)] as BlobPart[]));
}

export async function loadSlice(path: string): Promise<Slice> {
  const d = new Uint8Array(await Bun.file(path).arrayBuffer());
  const body = 4 + new DataView(d.buffer).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(d.subarray(4, body))) as Head;
  const thin = new Set(head.thin);
  const sectors = new Map<number, Uint8Array>();
  let at = body;
  for (const lba of head.lbas) {
    const end = at + (thin.has(lba) ? PEEK : RAW);
    sectors.set(lba, d.subarray(at, end));
    at = end;
  }
  return {...head, sectors};
}
