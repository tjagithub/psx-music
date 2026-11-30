// Export Silent Hill 1's SND/*.VAB samples as WAV named like Nisto's list (A2_00000 = VAB sample 1), nominal 44.1 kHz.
// Usage: bun scripts/samples/sh1-export.ts IMAGE OUTDIR
import {listIso} from "../../src/formats/iso9660";
import {scanFile} from "../../src/scan/files";
import {openDisc} from "../../src/scan/sources";
import {decodeSample} from "../../src/spu/adpcm";

interface Entry {
  path: string;
  sector: number;
  size: number;
}

/** S_FileInfo: startSector:19, blockCount:12 (256 B), pathIdx:4, 8 six-bit chars (+0x20), type:4. */
function fileTable(d: Uint8Array): Entry[] {
  const v = new DataView(d.buffer, d.byteOffset, d.length);
  const base = v.getUint32(0x18, true) - 0x800;
  const cstr = (addr: number) => {
    let o = addr - base,
      s = "";
    if (o < 0 || o >= d.length) return "";
    while (d[o] && s.length < 16) s += String.fromCharCode(d[o++]);
    return s;
  };
  const six = (x: number) => {
    let s = "";
    for (let i = 0; i < 4; i++) {
      const c = (x >> (6 * i)) & 63;
      if (!c) break;
      s += String.fromCharCode(c + 0x20);
    }
    return s;
  };
  const rec = (o: number) => {
    const w0 = v.getUint32(o, true),
      w1 = v.getUint32(o + 4, true),
      w2 = v.getUint32(o + 8, true);
    return {
      sector: w0 & 0x7ffff,
      size: ((w0 >>> 19) & 0xfff) * 256,
      dir: w1 & 15,
      name: six(w1 >>> 4) + six(w2 & 0xffffff),
      type: (w2 >>> 24) & 15,
    };
  };
  const strTable = (ok: (s: string) => boolean) => {
    for (let o = 0; o + 16 <= d.length; o += 4) {
      const out: string[] = [];
      for (let k = o; k + 4 <= d.length; k += 4) {
        const s = cstr(v.getUint32(k, true));
        if (!ok(s)) break;
        out.push(s);
      }
      if (out.length >= 5) return out;
    }
    return [];
  };
  let best = [0, 0];
  for (let o = 0; o + 12 <= d.length; o += 4) {
    let c = 0,
      last = -1;
    for (let k = o; k + 12 <= d.length; k += 12) {
      const r = rec(k);
      if (!/^[A-Z0-9_]{1,8}$/.test(r.name) || r.sector < last) break;
      last = r.sector;
      c++;
    }
    if (c > best[1]) best = [o, c];
  }
  const dirs = strTable((s) => /^\\[A-Z0-9]+\\$/.test(s)),
    exts = strTable((s) => /^\.[A-Z]{3}$/.test(s));
  return Array.from({length: best[1]}, (_, i) => {
    const r = rec(best[0] + i * 12);
    return {
      path: (dirs[r.dir] ?? "?") + r.name + (exts[r.type] ?? ".?"),
      sector: r.sector,
      size: r.size,
    };
  });
}

function wav(pcm: Int16Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + pcm.length * 2),
    v = new DataView(out.buffer);
  const tag = (o: number, t: string) => {
    for (let i = 0; i < 4; i++) out[o + i] = t.charCodeAt(i);
  };
  tag(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  new Int16Array(out.buffer, 44).set(pcm);
  return out;
}

const [p, outDir] = process.argv.slice(2);
const f = new File([Bun.file(p)], p.split("/").pop()!);
const disc = await openDisc(f);
if (!disc) throw new Error("not a disc image: " + p);
const iso = await listIso((o, n) => disc.src.read(o, n));
const exe = iso.find(
  (x) => /^SLES_015\.14$|^SLUS_007\.07$|^S[LC][EU]S_\d{3}\.\d{2}$/.test(x.path) && x.size > 0x10000,
);
const silent = iso.find((x) => x.path === "SILENT");
if (!exe || !silent) throw new Error("no Silent Hill loader or SILENT archive");
const vabs = fileTable(await disc.src.read(exe.lba * 2048, exe.size)).filter((e) =>
  /^\\SND\\.+\.VAB$/.test(e.path),
);
const r = await scanFile(f, [f], () => {});
const seen = new Map<string, string>();
const dups: string[] = [];
let n = 0;
for (const b of r.banks) {
  if (b.file !== "SILENT" || !b.vb) continue;
  const sec = silent.lba + Math.floor(b.inner / 2048);
  const e = vabs.find((x) => sec >= x.sector && sec < x.sector + Math.ceil(x.size / 2048));
  if (!e) continue;
  const bank = e.path.slice(5, -4);
  for (let i = 1; i < b.vagOffsets.length; i++) {
    const o = b.vagOffsets[i],
      z = b.vagSizes[i];
    if (o === undefined || !z || o + z > b.vb.length) continue;
    const pcm = decodeSample(b.vb, o, z).pcm;
    if (pcm.length < 2048 || pcm.every((x) => Math.abs(x) < 300)) continue;
    const id = bank + "_" + String(i - 1).padStart(5, "0");
    const key = Bun.hash(new Uint8Array(pcm.buffer)).toString(16);
    if (seen.has(key)) {
      dups.push(id + "=" + seen.get(key));
      continue;
    }
    seen.set(key, id);
    // optilint-disable-next-line await-in-loop -- small files, written in order
    await Bun.write(outDir + "/" + id + ".wav", wav(pcm, 44100));
    n++;
  }
}
await Bun.write(outDir + "/duplicates.txt", dups.join("\n") + "\n");
console.log(JSON.stringify({vabs: vabs.length, samples: n, duplicates: dups.length}));
