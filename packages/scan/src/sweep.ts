import {u32} from "@psx/disc/bytes";
import type {Source} from "./sources";

const CHUNK = 8 << 20;
const MAX_HITS = 20000;

const code = (s: string): number =>
  (s.charCodeAt(0) | (s.charCodeAt(1) << 8) | (s.charCodeAt(2) << 16) | (s.charCodeAt(3) << 24))
  >>> 0;

/** Every offset where one of the 4-byte `sigs` starts, as [offset, index into sigs], in disc order. */
export async function findHits(
  src: Source,
  sigs: string[],
  onProgress?: (f: number) => void,
): Promise<[number, number][]> {
  const kind = new Map(sigs.map((s, i) => [code(s), i]));
  const first = new Uint8Array(256);
  for (const s of sigs) first[s.charCodeAt(0)] = 1;
  const hits: [number, number][] = [];
  const read = (pos: number): Promise<Uint8Array> => {
    const d = src.read(pos, CHUNK + 3);
    d.catch(() => {}); // the sweep may stop before it awaits this one
    return d;
  };
  let next = read(0);
  for (let pos = 0; pos < src.size && hits.length < MAX_HITS; pos += CHUNK) {
    // optilint-disable-next-line await-in-loop -- in order to bound memory: one chunk ahead
    const d = await next;
    if (pos + CHUNK < src.size) next = read(pos + CHUNK);
    const lim = Math.min(CHUNK, d.length - 3);
    for (let i = 0; i < lim; i++) {
      if (!first[d[i]]) continue;
      const k = kind.get(u32(d, i));
      if (k !== undefined) hits.push([pos + i, k]);
    }
    onProgress?.(Math.min(1, (pos + CHUNK) / src.size));
  }
  return hits;
}
