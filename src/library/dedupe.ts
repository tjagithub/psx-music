import type {SeqEvent} from "@psx/formats/seq";

const mix = (h: number, x: number): number => Math.imul(h ^ x, 0x1000193);

/** Format-independent fingerprint of a song's events. */
export function seqHash(ev: SeqEvent[]): string {
  let h = 0x811c9dc5;
  for (const e of ev) h = mix(mix(mix(mix(mix(h, e.delta), e.kind), e.ch), e.a), e.b);
  return (h >>> 0).toString(16) + ":" + ev.length;
}

/** Fingerprint of a bank's samples and instrument definitions. */
export function bankHash(b: {vb: Uint8Array; programs: unknown[]}): string {
  let h = 0x811c9dc5;
  for (const x of b.vb) h = mix(h, x);
  const p = JSON.stringify(b.programs);
  for (let i = 0; i < p.length; i++) h = mix(h, p.charCodeAt(i));
  return (h >>> 0).toString(16) + ":" + b.vb.length;
}

/** Keeps the first item of each key; the others are dropped and their locations added to its copies. */
export function mergeDuplicates<T extends {name: string; copies: string[]}>(
  items: T[],
  key: (t: T) => string,
): {kept: T[]; removed: Map<T, T>} {
  const first = new Map<string, T>();
  const removed = new Map<T, T>();
  for (const it of items) {
    const k = key(it);
    const keep = first.get(k);
    if (keep) {
      keep.copies.push(it.name);
      removed.set(it, keep);
    } else {
      first.set(k, it);
    }
  }
  return {kept: items.filter((it) => !removed.has(it)), removed};
}
