// Lists a disc's EXST streams, and writes the chosen ones as WAV files.
// Usage: bun scripts/re/hungry-ghosts/streams.ts DISC [OUT_DIR ID...]
import {readExst} from "@psx/scan/exst-scan";
import {scanFile} from "@psx/scan/files";
import {wavBlob} from "../../../src/audio/cd";
import {decodeExst} from "../../../src/scan/exst-decode";

const [path, out, ...ids] = Bun.argv.slice(2);
if (!path) throw new Error("Usage: streams.ts DISC [OUT_DIR ID...]");
const f = new File([Bun.file(path)], path.split("/").at(-1)!);
const r = await scanFile(f, [f], () => {});
const tracks = (r.tracks ?? []).filter((t) => t.exst);
console.error(r.kind, r.error ?? "", r.seqs.length + " songs", tracks.length + " streams");
if (!out)
  for (const {name, part, rate, duration, exst: s} of tracks)
    console.log(
      [
        s!.id,
        part?.set ?? "Voice",
        name,
        rate,
        s!.channels,
        s!.loop ?? "-",
        duration.toFixed(1),
      ].join("\t"),
    );
for (const t of tracks.filter((x) => ids.includes(String(x.exst!.id)))) {
  const pcm = decodeExst(await readExst(t));
  const v = new Int16Array(pcm.buffer);
  const peak = v.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  const clipped = v.reduce((n, x) => n + +(Math.abs(x) >= 32767), 0);
  console.log(t.name, "peak", peak, "clipped", clipped, "seconds", pcm.length / 4 / t.rate);
  await Bun.write(`${out}/${t.exst!.id}.wav`, wavBlob(new Blob([pcm]), t.rate));
}
