// Parses each SShd bank in the unpacked EXEs (from unpack.ts) and looks for its sample body and songs.
// Usage: bun scripts/re/aconcagua/banks.ts DIR
import {readdir} from "node:fs/promises";
import {parseSShd} from "@psx/formats/sss";
import {vbFit} from "@psx/formats/vab";

const dir = process.argv[2];
const seen = new Map<string, string>();
for (const name of (await readdir(dir)).filter((n) => n.endsWith(".bin")).sort()) {
  const d = Buffer.from(await Bun.file(dir + "/" + name).arrayBuffer());
  for (let i = d.indexOf("SShd"); i >= 0; i = d.indexOf("SShd", i + 1)) {
    const at = i - 12;
    const around = d.subarray(Math.max(0, at), at + 48).toString("hex");
    const [head, body] = [d.readUInt32LE(at), d.readUInt32LE(at + 4)];
    const bank =
      head < d.length - at ? parseSShd(new Uint8Array(d.subarray(at, at + head)), 0) : null;
    if (!bank) {
      console.log(name, at.toString(16), "no bank", around);
      continue;
    }
    const key = Bun.hash(d.subarray(at, at + head))
      .toString(16)
      .slice(0, 8);
    const after = (at + head + 15) & ~15;
    const fit =
      after + body <= d.length
        ? vbFit(new Uint8Array(d.subarray(after, after + body)), 0, bank)
        : -1;
    console.log(
      name,
      at.toString(16),
      "head",
      head.toString(16),
      "body",
      body.toString(16),
      "programs",
      bank.programs.filter(Boolean).length,
      "samples",
      bank.vagSizes.length,
      "key",
      key,
      seen.get(key) ? "same as " + seen.get(key) : "new",
      "fit after head",
      fit.toFixed(2),
    );
    if (!seen.has(key)) seen.set(key, name);
  }
}
console.log(seen.size + " different banks");
