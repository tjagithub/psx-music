// Surveys PS2 discs: file tree by folder and type, sound modules, and known audio signatures in every file.
// Usage: bun scripts/tools/ps2-survey.ts IMAGE... [--mb N] (N: how much of each file to search, default 64)
import {ascii} from "@psx/disc/bytes";
import {type IsoFile, listIso} from "@psx/disc/iso9660";
import {openDisc, type Source} from "@psx/scan/sources";

/** Sony's PS2 chunks are stored little-endian, so their names read backwards. */
const SIGS = [
  "IECSsreV",
  "IECSdaeH",
  "IECSigaV",
  "IECSuqeS",
  "IECSidiM",
  "IECSpmaS",
  "SShd",
  "SSbd",
  "VAGp",
  "VAGi",
  "pBAV",
  "pQES",
  "SEQp",
  "AKAO",
  "EXST",
  "RIFF",
  "CRI",
  "KDT1",
  "Svag",
  "AFS",
];
const CHUNK = 8 << 20;

const magicOf = (d: Uint8Array): string => {
  const s = ascii(d, 0, 4);
  return /^[\x20-\x7E]{4}$/.test(s)
    ? JSON.stringify(s)
    : Buffer.from(d.subarray(0, 4)).toString("hex");
};

async function countSigs(src: Source, f: IsoFile, max: number): Promise<Map<string, number[]>> {
  const hits = new Map<string, number[]>();
  const end = Math.min(f.size, max);
  for (let at = 0; at < end; at += CHUNK) {
    // optilint-disable-next-line await-in-loop -- one chunk in memory at a time
    const b = Buffer.from(await src.read(f.lba * 2048 + at, Math.min(CHUNK + 7, end - at)));
    for (const sig of SIGS)
      for (let i = b.indexOf(sig); i >= 0 && i < CHUNK; i = b.indexOf(sig, i + 1))
        hits.set(sig, [...(hits.get(sig) ?? []), at + i]);
  }
  return hits;
}

/** Version strings that sound libraries leave in IOP modules and programs. */
async function versions(src: Source, f: IsoFile): Promise<string[]> {
  const s = Buffer.from(await src.read(f.lba * 2048, f.size)).toString("latin1");
  const text = s.match(/[\x20-\x7E]{6,}/g) ?? [];
  const re =
    /PsII\w*(snd|sd|syn|seq|hsyn|midi|adpcm|spu)\w*|modhsyn|modmidi|sdrdrv|libsd|ADXT|CRI ?(ADX|MW)/i;
  return [...new Set(text.filter((t) => re.test(t)))].slice(0, 8);
}

async function survey(path: string, max: number): Promise<void> {
  const disc = await openDisc(new File([Bun.file(path)], path.replace(/^.*\//, "")));
  if (!disc) return console.log(path + ": not a disc");
  const files = await listIso((o, n) => disc.src.read(o, n));
  console.log(`\n== ${path.replace(/^.*\//, "")}: ${files.length} files`);
  const groups = new Map<string, IsoFile[]>();
  for (const f of files) {
    const p = f.path.replace(/;\d+$/, "");
    const k = p.replace(/[^/]*$/, "") + "*." + (p.match(/\.([^./]+)$/)?.[1] ?? "-");
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  for (const [k, fs] of [...groups].slice(0, 60)) {
    const mb = (fs.reduce((s, f) => s + f.size, 0) / 1048576).toFixed(1);
    // optilint-disable-next-line await-in-loop -- in disc order
    const magic = magicOf(await disc.src.read(fs[0].lba * 2048, 16));
    const names = fs.slice(0, 6).map((f) => f.path.replace(/^.*\//, "").replace(/;\d+$/, ""));
    console.log(`  ${k} ${fs.length} files, ${mb} MB, ${magic}: ${names.join(" ")}`);
  }
  for (const f of files) {
    const program = /\.(IRX|IMG|ELF)(;1)?$|[A-Z]{4}_\d{3}\.\d\d/i.test(f.path) && f.size < 1 << 25;
    // optilint-disable-next-line await-in-loop -- in disc order
    const v = program ? await versions(disc.src, f) : [];
    if (v.length > 0) console.log(`  versions ${f.path}: ${v.join(" | ")}`);
  }
  for (const f of files) {
    // optilint-disable-next-line await-in-loop -- in disc order
    const hits = await countSigs(disc.src, f, max);
    const text = [...hits].map(
      ([s, at]) => `${s} x${at.length} @${at.slice(0, 3).map((x) => "0x" + x.toString(16))}`,
    );
    if (text.length > 0) console.log(`  ${f.path} (${f.size}): ${text.join("; ")}`);
  }
}

const args = process.argv.slice(2);
const mi = args.indexOf("--mb");
const max = (mi >= 0 ? Number(args.splice(mi, 2)[1]) : 64) * 1048576;
// optilint-disable-next-line await-in-loop -- one disc at a time
for (const a of args) await survey(a, max);
