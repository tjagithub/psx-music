import {u32} from "./bytes";

/** A file inside an Oddworld LVL archive: its name and byte range from the archive start. */
export interface LvlEntry {
  name: string;
  offset: number;
  size: number;
}

/**
 * Reads the "Indx" table that opens an Oddworld LVL archive: 0x18-byte entries of name, sector,
 * sector count, size.
 */
export function parseLvlIndex(d: Uint8Array, fileSize: number): LvlEntry[] | null {
  if (d.length < 0x20 || String.fromCharCode(d[8], d[9], d[10], d[11]) !== "Indx") return null;
  const n = u32(d, 0x10);
  if (!n || 0x20 + n * 0x18 > d.length) return null;
  const out: LvlEntry[] = [];
  for (let i = 0; i < n; i++) {
    const e = 0x20 + i * 0x18;
    let name = "";
    for (let k = 0; k < 12 && d[e + k]; k++) name += String.fromCharCode(d[e + k]);
    const offset = u32(d, e + 12) * 2048;
    const size = u32(d, e + 20);
    if (!/^[!-~]+$/.test(name) || offset + size > fileSize) return null;
    out.push({name, offset, size});
  }
  return out;
}

/** The entry holding byte `inner` of the archive, if any. */
export const entryAt = (list: LvlEntry[], inner: number): LvlEntry | undefined =>
  list.find((e) => inner >= e.offset && inner < e.offset + e.size);
