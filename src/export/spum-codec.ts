// Scan results as JSON: bytes go to a chunk list, so equal samples are stored once.
type Json = null | boolean | number | string | Json[] | {[key: string]: Json};

/** Cuts a sample body at every sample start and end; the pieces join back to the whole. */
function pieces(vb: Uint8Array, offsets: number[], sizes: number[]): Uint8Array[] {
  const cuts = new Set([0, vb.length]);
  for (const [i, o] of offsets.entries())
    for (const c of [o, o + (sizes[i] ?? 0)]) if (c > 0 && c < vb.length) cuts.add(c);
  const at = [...cuts].sort((a, b) => a - b);
  return at.slice(1).map((end, i) => vb.subarray(at[i], end));
}

const special = (n: number): boolean => !Number.isFinite(n) || Object.is(n, -0);

const num = (x: number): Json =>
  special(x) ? {$: "n", v: Object.is(x, -0) ? "-0" : String(x)} : x;

/** A record; a bank's sample body is stored as one chunk per sample. */
function record(x: object, walk: (v: unknown) => Json, chunk: (d: Uint8Array) => number): Json {
  if (Object.getPrototypeOf(x) !== Object.prototype || "$" in x)
    throw new Error("spum cannot store " + Object.prototype.toString.call(x));
  const {vagOffsets, vagSizes} = x as {vagOffsets?: number[]; vagSizes?: number[]};
  const field = (k: string, v: unknown): Json =>
    k === "vb" && v instanceof Uint8Array && vagOffsets && vagSizes
      ? {$: "j", v: pieces(v, vagOffsets, vagSizes).map(chunk)}
      : walk(v);
  const set = Object.entries(x).filter(([, v]) => v !== undefined);
  return Object.fromEntries(set.map(([k, v]) => [k, field(k, v)]));
}

export function encode(v: unknown, chunks: Uint8Array[]): Json {
  const chunk = (d: Uint8Array): number => chunks.push(d) - 1;
  const walk = (x: unknown): Json => {
    if (x === null || typeof x === "boolean" || typeof x === "string") return x;
    if (x === undefined) return {$: "u"};
    if (typeof x === "number") return num(x);
    if (Array.isArray(x)) return x.map(walk);
    if (x instanceof Uint8Array) return {$: "b", v: chunk(x)};
    if (x instanceof Map) return {$: "m", v: [...x].map(([k, val]) => [walk(k), walk(val)])};
    if (typeof x !== "object") throw new TypeError("spum cannot store a " + typeof x);
    return record(x, walk, chunk);
  };
  return walk(v);
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function decode(v: Json, chunk: (index: number) => Uint8Array): unknown {
  const walk = (x: Json): unknown => {
    if (x === null || typeof x !== "object") return x;
    if (Array.isArray(x)) return x.map(walk);
    if (x.$ === "u") return undefined;
    if (x.$ === "n") return Number(x.v);
    if (x.$ === "b") return chunk(x.v as number).slice();
    if (x.$ === "j") return join((x.v as number[]).map(chunk));
    if (x.$ === "m")
      return new Map((x.v as [Json, Json][]).map(([k, val]) => [walk(k), walk(val)]));
    return Object.fromEntries(Object.entries(x).map(([k, val]) => [k, walk(val)]));
  };
  return walk(v);
}
export type {Json};
