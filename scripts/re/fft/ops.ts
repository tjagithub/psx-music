// Counts each smds opcode by song, with first argument bytes, and lists the instruments' ADSR mode bytes.
// Usage: bun ops.ts IMAGE [HEX-OP...]
import {listIso} from "@psx/disc/iso9660";
import {ARGS} from "@psx/formats/fft-track";
import {openDisc} from "@psx/scan/sources";

const disc = await openDisc(Bun.file(process.argv[2]));
if (!disc) throw new Error("not a disc image");
const show = new Set(process.argv.slice(3));
const files = await listIso((o, n) => disc.src.read(o, n));
const more: Record<number, number> = {0x80: 1, 0x81: 1, 0x94: 1, 0x98: 1, 0xa0: 1, 0xac: 1};
for (const op of [0xc2, 0xc4, 0xc5, 0xc9, 0xca, 0xe0, 0xe1, 0xe8]) more[op] = 1;
for (const op of [0xe2, 0xea]) more[op] = 2;
const songs = new Map<string, Set<string>>();
const total = new Map<string, number>();
for (const f of files) {
  if (!/SOUND\/.*\.(SMD|SED|WD)$/i.test(f.path)) continue;
  const d = await disc.src.read(f.lba * 2048, f.size);
  const u16 = (o: number): number => d[o] | (d[o + 1] << 8);
  if (d[0] === 0x64) {
    const n = u16(0x1c) + 1;
    const modes = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const key = [13, 14, 15].map((k) => d[0x30 + i * 16 + k]).join("/");
      modes.set(key, (modes.get(key) ?? 0) + 1);
    }
    console.log(
      f.path,
      "attack/sustain/release modes",
      [...modes].map((m) => m.join(" x")).join(", "),
    );
    continue;
  }
  if (!/SMD$/i.test(f.path)) continue;
  const end = u16(8);
  if (show.has("head")) console.log(f.path, Buffer.from(d.subarray(4, 0x22)).toString("hex"));
  for (let t = 0; t < d[0x14]; t++) {
    let p = u16(0x22 + t * 2);
    while (p < end) {
      const at = p;
      const op = d[p++];
      if (op < 0x80) {
        if (d[p++] % 19 === 0) p++;
        continue;
      }
      const key = op.toString(16);
      p += more[op] ?? ARGS[op] ?? 0;
      songs.set(key, (songs.get(key) ?? new Set()).add(f.path));
      total.set(key, (total.get(key) ?? 0) + 1);
      if (show.has(key))
        console.log(
          f.path.replace(/.*\//, ""),
          "track",
          t,
          Buffer.from(d.subarray(at, p + 6)).toString("hex"),
        );
      if (op === 0x90) break;
    }
  }
}
for (const [op, n] of [...total].sort()) console.log(op, "songs", songs.get(op)?.size, "times", n);
