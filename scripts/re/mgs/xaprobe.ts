import {listIso} from "../../../src/formats/iso9660";
import {openDisc} from "../../../src/scan/sources";
import {findXa} from "../../../src/scan/xa-scan";
// Lists a disc's files, what findXa finds, and a census of every Form 2 sector by file: bun xaprobe.ts DISC
const b = Bun.file(process.argv[2]);
const disc = (await openDisc(b))!;
const files = (await listIso((o, n) => disc.src.read(o, n))).sort((a, c) => a.lba - c.lba);
console.log("FILES");
for (const f of files) console.log(f.lba, Math.ceil(f.size / 2048), f.path);
const xa = await findXa(disc.raw!, files, b, "disc", false);
console.log("FOUND");
for (const t of xa)
  console.log(
    t.folder,
    t.name,
    t.xa?.fileNo,
    t.xa?.channel,
    t.xa?.from,
    t.xa?.to,
    t.duration.toFixed(1),
  );
console.log("CENSUS");
const RAW = 2352,
  total = b.size / RAW;
const owner = (lba: number) => {
  let lo = 0,
    hi = files.length - 1,
    r = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (files[m].lba <= lba) {
      r = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return r >= 0 && lba < files[r].lba + Math.ceil(files[r].size / 2048) ? files[r].path : "(none)";
};
const tally = new Map<string, {n: number; first: number; last: number; eof: number}>();
for (let s = 0; s < total; s += 4096) {
  const d = new Uint8Array(await b.slice(s * RAW, Math.min(total, s + 4096) * RAW).arrayBuffer());
  for (let o = 0; o < d.length; o += RAW) {
    if (d[o + 15] !== 2) continue;
    const sm = d[o + 18];
    const kind = sm & 0x04 ? "audio" : sm & 0x02 ? "video" : sm & 0x08 ? "data" : "other";
    if (kind === "data") continue;
    const lba = s + o / RAW;
    const key =
      owner(lba)
      + " "
      + kind
      + " f"
      + d[o + 16]
      + " c"
      + d[o + 17]
      + " sm"
      + sm.toString(16)
      + " ci"
      + d[o + 19].toString(16);
    const e = tally.get(key) ?? {n: 0, first: lba, last: lba, eof: 0};
    e.n++;
    e.last = lba;
    if (sm & 0x80) e.eof++;
    tally.set(key, e);
  }
}
for (const [k, e] of tally)
  console.log(k, "n=" + e.n, "lba " + e.first + "-" + e.last, "eof=" + e.eof);
