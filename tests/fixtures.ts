// Builders for synthetic PSX data: ADPCM samples, VAB banks, SEQ files and raw disc images.

/** Writes block b of encodeAdpcm's output: shift, flags and 28 nibbles. */
function encodeBlock(out: Uint8Array, pcm: Int16Array, b: number, flags: number): void {
  let peak = 1;
  for (let i = 0; i < 28; i++) peak = Math.max(peak, Math.abs(pcm[b * 28 + i] ?? 0));
  const range = Math.min(12, Math.max(0, Math.ceil(Math.log2(peak / 7))));
  out[b * 16] = 12 - range;
  out[b * 16 + 1] = flags;
  for (let i = 0; i < 28; i++) {
    const s = pcm[b * 28 + i] ?? 0;
    const nib = Math.max(-8, Math.min(7, Math.round(s / 2 ** range))) & 15;
    out[b * 16 + 2 + (i >> 1)] |= i & 1 ? nib << 4 : nib;
  }
}

/** Minimal filter-0 SPU-ADPCM encoder. loop=true marks the whole sample as a loop. */
export function encodeAdpcm(pcm: Int16Array, loop = false): Uint8Array {
  const blocks = Math.ceil(pcm.length / 28);
  const out = new Uint8Array(blocks * 16);
  for (let b = 0; b < blocks; b++) {
    let flags = 0;
    if (b === blocks - 1) flags |= loop ? 3 : 1;
    if (loop && b === 0) flags |= 4;
    encodeBlock(out, pcm, b, flags);
  }
  return out;
}

export function sine(len: number, period: number, amp = 12000): Int16Array {
  const a = new Int16Array(len);
  for (let i = 0; i < len; i++) a[i] = Math.round(amp * Math.sin((2 * Math.PI * i) / period));
  return a;
}

export interface ToneSpec {
  min?: number;
  max?: number;
  center?: number;
  vag: number;
  vol?: number;
  mode?: number;
  adsr1?: number;
  adsr2?: number;
}

/** Writes one 32-byte tone record of program p at offset o. */
function writeTone(d: Uint8Array, o: number, p: number, t: ToneSpec): void {
  const v = new DataView(d.buffer);
  d[o + 1] = t.mode ?? 0;
  d[o + 2] = t.vol ?? 127;
  d[o + 3] = 64;
  d[o + 4] = t.center ?? 60;
  d[o + 6] = t.min ?? 0;
  d[o + 7] = t.max ?? 127;
  d[o + 12] = 2;
  d[o + 13] = 2;
  v.setUint16(o + 16, t.adsr1 ?? 0x80ff, true);
  v.setUint16(o + 18, t.adsr2 ?? 0x5fc8, true);
  v.setInt16(o + 20, p, true);
  v.setInt16(o + 22, t.vag, true);
}

/** Writes program p's attributes, and its tones in the given tone block. */
function writeProgram(d: Uint8Array, p: number, block: number, tones: ToneSpec[]): void {
  const po = 32 + p * 16;
  d[po] = tones.length;
  d[po + 1] = 127;
  d[po + 4] = 64;
  for (let ti = 0, len = tones.length; ti < len; ti++) {
    const t = tones[ti];
    if (t === undefined && !(ti in tones)) continue;
    writeTone(d, 32 + 2048 + block * 512 + ti * 32, p, t);
  }
}

/** Builds a VAB (header + body). programs maps program index to its tones. */
export function makeVab(
  programs: Record<number, ToneSpec[]>,
  vags: Uint8Array[],
  packed = true,
): Uint8Array {
  const idx = Object.keys(programs)
    .map(Number)
    .sort((a, b) => a - b);
  const ps = packed ? idx.length : Math.max(...idx) + 1;
  const hsize = 32 + 2048 + ps * 512 + 512;
  const body = vags.reduce((n, v) => n + v.length, 0);
  const d = new Uint8Array(hsize + body);
  const v = new DataView(d.buffer);
  d.set([0x70, 0x42, 0x41, 0x56]);
  v.setUint32(4, 7, true);
  v.setUint32(12, d.length, true);
  v.setUint16(18, ps, true);
  v.setUint16(
    20,
    idx.reduce((n, i) => n + programs[i].length, 0),
    true,
  );
  v.setUint16(22, vags.length, true);
  d[24] = 127;
  d[25] = 64;
  for (let k = 0, len2 = idx.length; k < len2; k++) {
    const p = idx[k];
    if (p === undefined && !(k in idx)) continue;
    writeProgram(d, p, packed ? k : p, programs[p]);
  }
  const tbl = 32 + 2048 + ps * 512;
  for (let i = 0, len3 = vags.length; i < len3; i++) {
    const g = vags[i];
    if (g === undefined && !(i in vags)) continue;
    v.setUint16(tbl + (i + 1) * 2, g.length / 8, true);
  }
  let o = hsize;
  for (const g of vags) {
    d.set(g, o);
    o += g.length;
  }
  return d;
}

/** Builds a SEQ v1 file around raw event bytes. */
export function makeSeq(events: number[], resolution = 480, tempo = 500000): Uint8Array {
  const head = [0x70, 0x51, 0x45, 0x53, 0, 0, 0, 1, resolution >> 8, resolution & 0xff];
  head.push((tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff, 4, 2);
  return new Uint8Array([...head, ...events]);
}

/** Raw 2352-byte Mode 2 Form 1 image with a tiny ISO9660 tree: /SOUND/<files>. */
export function makeDisc(files: Record<string, Uint8Array>): Uint8Array {
  const names = Object.keys(files);
  const sectors: Uint8Array[] = [];
  const lbaOf: number[] = [];
  let next = 20;
  for (const n of names) {
    lbaOf.push(next);
    next += Math.max(1, Math.ceil(files[n].length / 2048));
  }
  const total = next;
  for (let i = 0; i < total; i++) sectors.push(new Uint8Array(2048));
  const rec = (lba: number, size: number, dir: boolean, name: number[]) => {
    const len = 33 + name.length + (name.length % 2 === 0 ? 1 : 0);
    const r = new Uint8Array(len);
    const v = new DataView(r.buffer);
    r[0] = len;
    v.setUint32(2, lba, true);
    v.setUint32(6, lba, false);
    v.setUint32(10, size, true);
    v.setUint32(14, size, false);
    r[25] = dir ? 2 : 0;
    r[32] = name.length;
    r.set(name, 33);
    return r;
  };
  const enc = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const pvd = sectors[16];
  pvd[0] = 1;
  pvd.set(enc("CD001"), 1);
  pvd.set(rec(18, 2048, true, [0]), 156);
  let p = 0;
  for (const r of [
    rec(18, 2048, true, [0]),
    rec(18, 2048, true, [1]),
    rec(19, 2048, true, enc("SOUND")),
  ]) {
    sectors[18].set(r, p);
    p += r.length;
  }
  p = 0;
  const dirRecs = [rec(19, 2048, true, [0]), rec(18, 2048, true, [1])];
  for (let i = 0, len2 = names.length; i < len2; i++) {
    const n = names[i];
    dirRecs.push(rec(lbaOf[i], files[n].length, false, enc(n + ";1")));
  }
  for (const r of dirRecs) {
    sectors[19].set(r, p);
    p += r.length;
  }
  for (let i = 0, len3 = names.length; i < len3; i++) {
    const n = names[i];
    const data = files[n];
    for (let o = 0; o < data.length; o += 2048)
      sectors[lbaOf[i] + o / 2048].set(data.subarray(o, o + 2048));
  }
  const img = new Uint8Array(total * 2352);
  for (let i = 0, len4 = sectors.length; i < len4; i++) {
    const s = sectors[i];
    if (s === undefined && !(i in sectors)) continue;
    const o = i * 2352;
    img.fill(0xff, o + 1, o + 11);
    img[o + 15] = 2;
    img.set(s, o + 24);
  }
  return img;
}
