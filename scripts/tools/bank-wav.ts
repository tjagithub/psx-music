// Writes the samples of a bank's programs as mono WAV files, to listen to or to transcribe.
// usage: bun scripts/tools/bank-wav.ts IMAGE BANK_SUFFIX FIRST-LAST OUT_DIR [RATE=22050]
import {scanFile} from "@psx/scan/files";
import {decodeSample} from "@psx/spu/adpcm";

const [image, suffix, range, outDir, rateArg = "22050"] = process.argv.slice(2);
if (!outDir) throw new Error("usage: bank-wav.ts IMAGE BANK_SUFFIX FIRST-LAST OUT_DIR [RATE]");
const [first, last = first] = range.split("-").map(Number);
const rate = Number(rateArg);

function wav(pcm: Int16Array): Uint8Array {
  const out = new Uint8Array(44 + pcm.length * 2);
  const v = new DataView(out.buffer);
  const tag = (o: number, s: string) => [...s].forEach((c, k) => (out[o + k] = c.charCodeAt(0)));
  tag(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  tag(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  out.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.length * 2), 44);
  return out;
}

const file = Bun.file(image);
const found = await scanFile(file, [file], () => {});
const banks = found.banks as any[];
const b = banks.find((x) => x.name.endsWith(suffix));
if (!b)
  throw new Error("no bank ends with " + suffix + "; have " + banks.map((x) => x.name).join(", "));
const vb: Uint8Array = b.vb instanceof Uint8Array ? b.vb : new Uint8Array(await b.vb.arrayBuffer());
for (let p = first; p <= last; p++) {
  for (const [i, t] of (b.programs[p]?.tones ?? []).entries()) {
    const {pcm} = decodeSample(vb, b.vagOffsets[t.vag], b.vagSizes[t.vag]);
    await Bun.write(outDir + "/p" + p + "_" + i + ".wav", wav(pcm));
    console.log(
      "p" + p,
      "tone",
      i,
      "vag",
      t.vag,
      "center",
      t.center,
      (pcm.length / rate).toFixed(2) + "s",
    );
  }
}
