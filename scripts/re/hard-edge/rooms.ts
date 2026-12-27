// Lists the code in Hard Edge's RM_PACK.BIN that reads each room bank's samples.
// usage: bun scripts/re/hard-edge/rooms.ts IMAGE
import {listIso} from "@psx/disc/iso9660";
import {vhSize, parseVh} from "@psx/formats/vab";
import {packReads} from "@psx/scan/finders/hard-edge";
import {openDisc} from "@psx/scan/sources";

const path = process.argv[2];
if (!path) throw new Error("usage: rooms.ts IMAGE");
const disc = await openDisc(new File([Bun.file(path)], path.replace(/^.*\//, "")));
if (!disc) throw new Error("not a disc image");
const files = await listIso((o, n) => disc.src.read(o, n));
const f = files.find((x) => /(^|\/)RM_PACK\.BIN/i.test(x.path));
if (!f) throw new Error("no RM_PACK.BIN");
const d = await disc.src.read(f.lba * 2048, f.size);
const reads = packReads(d);
const hex = (n: number): string => "0x" + n.toString(16);
const view = Buffer.from(d.buffer, d.byteOffset, d.length);
for (let at = view.indexOf("pBAV"); at >= 0; at = view.indexOf("pBAV", at + 4)) {
  const h = parseVh(d.subarray(at, at + vhSize(view.readUInt16LE(at + 18))), 0);
  if (!h) continue;
  const sites = (reads.get(h.bodySize) ?? []).map(
    (r) => hex(r.sector) + " (code " + hex(r.at) + ")",
  );
  console.log(hex(at), "body", hex(h.bodySize), "sectors", sites.join(", ") || "none");
}
