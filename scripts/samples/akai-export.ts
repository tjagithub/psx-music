// Export every sample on an Akai S1000 CD to 16-bit mono WAV: OUTDIR/<part>-<volume>/<name>.wav. Usage: bun scripts/samples/akai-export.ts IMAGE OUTDIR
import {openDisc} from "../../src/scan/sources";
import {files, partitions, readFile} from "./akai";

const HEADER = 150;
const [p, outDir] = process.argv.slice(2);
const disc = await openDisc(new File([Bun.file(p)], p.split("/").pop()!));
if (!disc) throw new Error("not a disc image: " + p);
const safe = (s: string) => s.replace(/[^A-Za-z0-9 #+.-]/g, "_").trim() || "_";

function wav(pcm: Uint8Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const v = new DataView(out.buffer);
  const tag = (o: number, t: string) => {
    for (let i = 0; i < 4; i++) out[o + i] = t.charCodeAt(i);
  };
  tag(0, "RIFF");
  v.setUint32(4, 36 + pcm.length, true);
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
  v.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

let n = 0,
  skipped = 0,
  seconds = 0;
for (const pt of await partitions(disc.src)) {
  const samples = (await files(disc.src, pt)).filter((f) => f.type === 0x73 && f.size > HEADER);
  for (const f of samples) {
    // optilint-disable-next-line await-in-loop -- sequential reads keep CHD hunk decoding in order
    const d = await readFile(disc.src, pt, f);
    const v = new DataView(d.buffer, d.byteOffset);
    const words = v.getUint32(26, true),
      rate = v.getUint16(138, true);
    if (d[0] !== 3 || !rate || HEADER + 2 * words > d.length) {
      skipped++;
      continue;
    }
    // optilint-disable-next-line await-in-loop -- one write at a time bounds memory
    await Bun.write(
      outDir + "/" + safe(pt.index + "-" + f.volume) + "/" + safe(f.name) + ".wav",
      wav(d.subarray(HEADER, HEADER + 2 * words), rate),
    );
    n++;
    seconds += words / rate;
  }
}
console.log(JSON.stringify({samples: n, skipped, minutes: Math.round(seconds / 60)}));
