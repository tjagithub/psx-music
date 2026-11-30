import { scanFile } from "../../../src/scan/files";
import { Library } from "../../../src/library/library";
import { Engine } from "../../../src/player/engine";
// Renders FROM..TO seconds of a song to a 16-bit WAV: bun renderwav.ts DISC LABEL FROM TO OUT
const f = Bun.file(process.argv[2]) as unknown as File;
Object.defineProperty(f, 'name', { value: 'disc.bin' });
const r = await scanFile(f, [f], () => {});
const lib = new Library();
lib.add(f.name, r.kind, r, undefined, r.tags);
const s = lib.songs.find((x) => new RegExp(process.argv[3]).test(x.label))!;
const from = +process.argv[4], to = +process.argv[5];
const e = new Engine();
e.handle({ t: 'load', seq: s.seq, bank: lib.bank(s.bankId!)!.bank });
e.handle({ t: 'opts', loops: 1, fadeSec: 1 });
e.handle({ t: 'play' });
const n = Math.round((to - from) * 44100), pcm = new Int16Array(2 * n), L = new Float32Array(512), R = new Float32Array(512);
for (let t = 0; t < to * 44100; t += 512) {
  L.fill(0); R.fill(0); e.render(L, R, 0, 512);
  for (let i = 0; i < 512; i++) {
    const k = t + i - Math.round(from * 44100);
    if (k < 0 || k >= n) continue;
    pcm[2 * k] = Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767)));
    pcm[2 * k + 1] = Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767)));
  }
}
const h = new DataView(new ArrayBuffer(44)), w = (o: number, t: string) => [...t].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
w(0, 'RIFF'); h.setUint32(4, 36 + pcm.byteLength, true); w(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 2, true);
h.setUint32(24, 44100, true); h.setUint32(28, 44100 * 4, true); h.setUint16(32, 4, true); h.setUint16(34, 16, true); w(36, 'data'); h.setUint32(40, pcm.byteLength, true);
await Bun.write(process.argv[6], new Blob([h.buffer, pcm.buffer]));
