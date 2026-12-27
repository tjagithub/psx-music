import {ascii, u32} from "./bytes";

export interface IsoFile {
  path: string;
  lba: number;
  size: number;
}

type Read = (off: number, len: number) => Promise<Uint8Array>;

const VOLUME = 16;

/** The volume descriptor at a sector, or null. */
async function volumeAt(read: Read, sector: number): Promise<Uint8Array | null> {
  const d = await read(sector * 2048, 2048);
  return d[0] === 1 && ascii(d, 1, 5) === "CD001" ? d : null;
}

/** Lists the files of a volume whose sector numbers count from `base`. */
async function volumeFiles(read: Read, pvd: Uint8Array, base: number): Promise<IsoFile[]> {
  const files: IsoFile[] = [];
  const seen = new Set<number>();
  const walk = async (lba: number, size: number, prefix: string, depth: number): Promise<void> => {
    if (depth > 16 || seen.has(lba) || size > 1 << 22) return;
    seen.add(lba);
    const d = await read((base + lba) * 2048, size);
    let p = 0;
    while (p < d.length && files.length < 50000) {
      const len = d[p];
      if (len === 0) {
        p = (Math.floor(p / 2048) + 1) * 2048;
        continue;
      }
      const ext = u32(d, p + 2);
      const fsize = u32(d, p + 10);
      const flags = d[p + 25];
      const nlen = d[p + 32];
      const raw = ascii(d, p + 33, nlen);
      p += len;
      if (nlen === 1 && (d[p - len + 33] === 0 || d[p - len + 33] === 1)) continue;
      const name = raw.replace(/;\d+$/, "").replace(/\.$/, "");
      if (flags & 2) await walk(ext, fsize, prefix + name + "/", depth + 1);
      else files.push({path: prefix + name, lba: base + ext, size: fsize});
    }
  };
  await walk(u32(pvd, 156 + 2), u32(pvd, 156 + 10), "", 0);
  return files;
}

/**
 * Lists every file of an ISO9660 disc (2048-byte sectors), with a DVD's second layer after the
 * first.
 */
export async function listIso(read: Read): Promise<IsoFile[]> {
  const first = await volumeAt(read, VOLUME);
  if (!first) return [];
  const files = await volumeFiles(read, first, 0);
  // the second layer is a volume of its own, whose descriptor follows the first volume's last sector
  const end = u32(first, 80);
  const second = end > VOLUME ? await volumeAt(read, end).catch(() => null) : null;
  if (!second) return files;
  const paths = new Set(files.map((f) => f.path));
  const more = await volumeFiles(read, second, end - VOLUME).catch(() => []);
  return [...files, ...more.filter((f) => !paths.has(f.path))];
}
