// .spum: a zip holding scan results, with each unique piece of sample data stored once.
import type {FileScan} from "@psx/scan/files";
import {decode, encode, type Json} from "./spum-codec";
import {unzip, ZipWriter} from "./zip";

export const SPUM_VERSION = 1;
const MANIFEST = "manifest.json.gz";

/** CD audio and streams are left out, so a pack has no tracks. */
export type SpumSource = Omit<FileScan, "tracks"> & {name: string};

interface Manifest {
  magic: "spum";
  version: number;
  platform: "psx";
  /** SHA-256 of each chunk the sources refer to by index. */
  chunks: string[];
  sources: Json;
}

async function sha256(d: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", d as BufferSource);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function pipe(d: Uint8Array, through: CompressionStream | DecompressionStream) {
  const stream = new Blob([d as BlobPart]).stream().pipeThrough(through);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function writeSpum(sources: SpumSource[]): Promise<Blob> {
  const parts: Uint8Array[] = [];
  const bare = sources.map((s) => ({...s, tracks: undefined}));
  const body = encode(bare, parts);
  const chunks = await Promise.all(parts.map(sha256));
  const manifest: Manifest = {
    magic: "spum",
    version: SPUM_VERSION,
    platform: "psx",
    chunks,
    sources: body,
  };
  const zip = new ZipWriter();
  const json = new TextEncoder().encode(JSON.stringify(manifest));
  zip.add(MANIFEST, await pipe(json, new CompressionStream("gzip")));
  const seen = new Set<string>();
  for (const [i, hash] of chunks.entries()) {
    if (seen.has(hash)) continue;
    seen.add(hash);
    zip.add("chunks/" + hash, parts[i]);
  }
  return zip.blob();
}

export async function readSpum(data: Uint8Array): Promise<SpumSource[]> {
  const files = unzip(data);
  const packed = files.get(MANIFEST);
  if (!packed) throw new Error("not a .spum file");
  const json = await pipe(packed, new DecompressionStream("gzip"));
  const m = JSON.parse(new TextDecoder().decode(json)) as Manifest;
  if (m.magic !== "spum") throw new Error("not a .spum file");
  if (m.platform !== "psx") throw new Error("this .spum is for " + m.platform + ", not psx");
  if (m.version !== SPUM_VERSION) throw new Error("rebuild this .spum: format " + m.version);
  return decode(m.sources, (i) => {
    const d = files.get("chunks/" + m.chunks[i]);
    if (!d) throw new Error("missing chunk in .spum");
    return d;
  }) as SpumSource[];
}
