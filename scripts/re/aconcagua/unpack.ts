// Unpacks every packed EXE in Aconcagua's PROGRAM.BIN and reports the sound data inside.
// Usage: bun scripts/re/aconcagua/unpack.ts PROGRAM.BIN [OUTDIR]
const [path, outDir] = process.argv.slice(2);
const b = Buffer.from(await Bun.file(path).arrayBuffer());

/** Copies a token's run from earlier output; returns how many bytes pointed before the start. */
function copyBack(out: Uint8Array, o: number, token: number): {n: number; bad: number} {
  const from = o - (4096 - (token & 0xfff));
  const n = Math.min((token >> 12) + 3, out.length - o);
  for (let i = 0; i < n; i++) out[o + i] = from + i < 0 ? 0 : out[from + i];
  return {n, bad: Math.min(n, Math.max(0, -from))};
}

/** LZSS: flag bits LSB first, 1 = u16 LE token (low 12 bits: distance − 4096, high 4: length − 3). */
function unpack(src: Uint8Array, at: number, end: number, size: number) {
  const out = new Uint8Array(size);
  let [o, bad, flags, left] = [0, 0, 0, 0];
  while (o < size && at < end) {
    if (left === 0) [flags, left] = [src[at++], 8];
    if (flags & 1) {
      const run = copyBack(out, o, src[at] | (src[at + 1] << 8));
      at += 2;
      o += run.n;
      bad += run.bad;
    } else out[o++] = src[at++];
    flags >>= 1;
    left--;
  }
  return {out, used: at, filled: o, bad};
}

const count = (d: Buffer, s: string): number => {
  let n = 0;
  for (let i = d.indexOf(s, 0, "latin1"); i >= 0; i = d.indexOf(s, i + 1, "latin1")) n++;
  return n;
};

for (let at = 0; at < b.length; at += 2048) {
  if (b.toString("latin1", at, at + 8) !== "PS-X EXE") continue;
  const load = b.readUInt32LE(at + 0x18);
  const [sectors, size, packed, isPacked] = [0, 4, 8, 12].map((i) => b.readUInt32LE(at + 0xd0 + i));
  const end = at + 0x800 + packed;
  const r = isPacked
    ? unpack(b, at + 0x800, end, size)
    : {out: new Uint8Array(b.subarray(at + 0x800, end)), used: end, filled: packed, bad: 0};
  const d = Buffer.from(r.out.buffer);
  const tags = ["SShd", "SSsq", "pBAV", "pQES"].map((s) => s + "=" + count(d, s)).join(" ");
  console.log(
    at.toString(16).padStart(7),
    "load",
    load.toString(16),
    "sectors",
    sectors,
    isPacked ? "packed" : "stored",
    "size",
    size.toString(16),
    "packed",
    packed.toString(16),
    "filled",
    r.filled.toString(16),
    "left",
    end - r.used,
    "bad",
    r.bad,
    tags,
  );
  if (outDir) await Bun.write(outDir + "/" + at.toString(16).padStart(7, "0") + ".bin", d);
}
