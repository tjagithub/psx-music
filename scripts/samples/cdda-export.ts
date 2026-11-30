// Export every CD audio track of an image to 16-bit stereo WAV: OUTDIR/Track NN.wav. Usage: bun scripts/samples/cdda-export.ts IMAGE OUTDIR
import {openDisc} from "../../src/scan/sources";
import {chdTracks, readPcm} from "../../src/scan/cdda";

const [p, outDir] = process.argv.slice(2);
const f = new File([Bun.file(p)], p.split("/").pop()!);
const disc = await openDisc(f);
if (!disc?.chd) throw new Error("needs a CHD image: " + p);
let n = 0,
  seconds = 0;
for (const t of chdTracks(disc.chd, f, f.name)) {
  // optilint-disable-next-line await-in-loop -- one track in memory at a time
  const pcm = await readPcm(t);
  const out = new Uint8Array(44 + pcm.length);
  const v = new DataView(out.buffer);
  const tag = (o: number, s: string) => {
    for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i);
  };
  tag(0, "RIFF");
  v.setUint32(4, 36 + pcm.length, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, 44100, true);
  v.setUint32(28, 176400, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  // optilint-disable-next-line await-in-loop -- one write at a time bounds memory
  await Bun.write(outDir + "/" + t.name + ".wav", out);
  n++;
  seconds += t.duration;
}
console.log(JSON.stringify({tracks: n, minutes: Math.round(seconds / 60)}));
