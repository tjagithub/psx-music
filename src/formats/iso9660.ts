import { ascii, u32 } from './bytes';

export interface IsoFile {
  path: string;
  lba: number;
  size: number;
}

type Read = (off: number, len: number) => Promise<Uint8Array>;

/** Lists every file of an ISO9660 filesystem (logical 2048-byte sectors). */
export async function listIso(read: Read): Promise<IsoFile[]> {
  const pvd = await read(16 * 2048, 2048);
  if (pvd[0] !== 1 || ascii(pvd, 1, 5) !== 'CD001') return [];
  const files: IsoFile[] = [];
  const seen = new Set<number>();
  const walk = async (lba: number, size: number, prefix: string, depth: number): Promise<void> => {
    if (depth > 16 || seen.has(lba) || size > 1 << 22) return;
    seen.add(lba);
    const d = await read(lba * 2048, size);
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
      const name = raw.replace(/;\d+$/, '').replace(/\.$/, '');
      if (flags & 2) await walk(ext, fsize, prefix + name + '/', depth + 1);
      else files.push({ path: prefix + name, lba: ext, size: fsize });
    }
  };
  await walk(u32(pvd, 156 + 2), u32(pvd, 156 + 10), '', 0);
  return files;
}
