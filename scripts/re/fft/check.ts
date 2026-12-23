// Checks what docs/square-fft.md says about the songs and the sample set against a disc.
// Usage: bun check.ts IMAGE
import {listIso} from "@psx/disc/iso9660";
import {parseSmds, parseWds} from "@psx/formats/fft";
import {NOTE_OFF, NOTE_ON} from "@psx/formats/seq";
import {openDisc} from "@psx/scan/sources";

const disc = await openDisc(Bun.file(process.argv[2]));
if (!disc) throw new Error("not a disc image");
const files = await listIso((o, n) => disc.src.read(o, n));
const skipped: Record<string, number> = {};
const meters = new Map<string, number>();
const reverbs = new Map<string, number>();
let [songs, notes, zero, hung] = [0, 0, 0, 0];
const count = (m: Map<string, number>, k: string): unknown => m.set(k, (m.get(k) ?? 0) + 1);

/** Instruments whose loop offset is not the sample's own loop-start block. */
function loops(d: Uint8Array): string[] {
  const v = new DataView(d.buffer, d.byteOffset);
  const bank = parseWds(d, 0);
  if (!bank) return ["not parsed"];
  const out: string[] = [];
  for (let i = 0; i <= v.getUint32(0x1c, true); i++) {
    const e = 0x30 + i * 16;
    const [start, loop] = [v.getUint32(e, true), v.getUint16(e + 4, true)];
    const at = v.getUint32(0x10, true) + start;
    let flag = -1;
    for (let p = 0; p < bank.vagSizes[i + 1]; p += 16) {
      if (d[at + p + 1] & 4 && flag < 0) flag = p;
      if (d[at + p + 1] & 1) break;
    }
    if (flag !== loop) out.push(i + ": header " + loop + ", flag " + flag);
  }
  return out;
}

for (const f of files) {
  if (/\.WD$/i.test(f.path)) {
    const bad = loops(await disc.src.read(f.lba * 2048, f.size));
    console.log(f.path, "loop differs for", bad.length, bad.slice(0, 12).join("; "));
  }
  if (!/SOUND\/.*\.SMD$/i.test(f.path)) continue;
  const s = parseSmds(await disc.src.read(f.lba * 2048, f.size), 0);
  if (!s) continue;
  songs++;
  for (const [k, n] of Object.entries(s.seq.skipped ?? {})) skipped[k] = (skipped[k] ?? 0) + n;
  count(meters, s.seq.beats + "/" + s.seq.beatNote);
  count(reverbs, String(s.seq.reverb?.type));
  const on = new Map<string, number>();
  let tick = 0;
  for (const e of s.seq.events) {
    tick += e.delta;
    const key = e.ch + ":" + e.a;
    if (e.kind === NOTE_ON) {
      notes++;
      if (on.has(key)) hung++;
      on.set(key, tick);
    } else if (e.kind === NOTE_OFF) {
      if (on.get(key) === tick) zero++;
      on.delete(key);
    }
  }
}
console.log({songs, notes, zero, hung, skipped, meters, reverbs});
