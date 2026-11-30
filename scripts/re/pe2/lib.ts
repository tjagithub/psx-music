// Scans the PE2 image with the app, lists songs and their banks, and renders a few seconds of some songs for peak levels. Usage: bun lib.ts IMAGE [SONG...]
import {scanFile} from "/Volumes/dock/projects/psx-music/src/scan/files";
import {Library} from "/Volumes/dock/projects/psx-music/src/library/library";
import {Engine} from "/Volumes/dock/projects/psx-music/src/player/engine";
const r = await scanFile(new File([Bun.file(process.argv[2])], "pe2.bin"), [], () => {});
const lib = new Library();
lib.add("pe2.bin", r.kind, r);
const mp = lib.songs.filter((s) => s.family === "mpk");
console.log(
  "raw banks",
  r.banks.length,
  "raw seqs",
  r.seqs.length,
  "| lib songs",
  lib.songs.length,
  "mpk",
  mp.length,
  "banks",
  lib.banks.length,
  "fits<1",
  lib.banks
    .filter((b) => b.fit < 1)
    .map((b) => b.short + ":" + b.fit.toFixed(2))
    .join(" "),
);
const unpaired = mp
  .filter((s) => s.bankId < 0 || lib.bank(s.bankId)?.tag !== s.tag)
  .map((s) => s.label + "→" + (lib.bank(s.bankId)?.short ?? "none"));
console.log(
  "songs whose bank is not their tagged one:",
  unpaired.length,
  unpaired.slice(0, 10).join(", "),
);
console.log(
  mp
    .slice(0, 8)
    .map((s) => s.label + " [" + s.title + "] " + s.timeline.duration.toFixed(0) + "s")
    .join("\n"),
);
for (const n of process.argv.slice(3)) {
  const s = mp.find((x) => x.title === "BGM " + n)!;
  const e = new Engine();
  e.handle({t: "opts", reverbType: s.seq.reverb?.type, reverbDepth: s.seq.reverb?.depth});
  e.handle({t: "load", seq: s.seq, bank: lib.bank(s.bankId)!.bank});
  e.handle({t: "play"});
  const L = new Float32Array(4096),
    R = new Float32Array(4096);
  let peak = 0,
    sum = 0,
    cnt = 0,
    maxVoices = 0;
  for (let k = 0; k < (44100 * 40) / 4096; k++) {
    e.render(L, R, 0, 4096);
    for (let i = 0; i < 4096; i++) {
      const v = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      peak = Math.max(peak, v);
      sum += L[i] * L[i];
      cnt++;
    }
    maxVoices = Math.max(maxVoices, e.spu.voices.filter((v) => v.on).length);
  }
  console.log(
    "BGM",
    n,
    s.label,
    "peak",
    peak.toFixed(3),
    "rms",
    Math.sqrt(sum / cnt).toFixed(4),
    "max voices",
    maxVoices,
  );
}
