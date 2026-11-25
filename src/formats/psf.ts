import { ascii, u32 } from './bytes';

/** PSF/MiniPSF (PlayStation) rip: zlib-compressed PS-X EXE plus an optional [TAG] block. */
export interface Psf {
  exe: Uint8Array;
  tags: Record<string, string>;
}

export async function inflate(z: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([z as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function parseTags(d: Uint8Array, o: number): Record<string, string> {
  const tags: Record<string, string> = {};
  if (ascii(d, o, 5) !== '[TAG]') return tags;
  const text = new TextDecoder().decode(d.subarray(o + 5));
  for (const line of text.split(/\r?\n/)) {
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const val = line.slice(eq + 1).trim();
    tags[key] = tags[key] ? tags[key] + '\n' + val : val;
  }
  return tags;
}

export async function unpackPsf(d: Uint8Array): Promise<Psf | null> {
  if (ascii(d, 0, 3) !== 'PSF' || d[3] !== 0x01 || d.length < 16) return null;
  const rsv = u32(d, 4);
  const plen = u32(d, 8);
  const start = 16 + rsv;
  if (start + plen > d.length) return null;
  const exe = plen ? await inflate(d.subarray(start, start + plen)) : new Uint8Array(0);
  return { exe, tags: parseTags(d, start + plen) };
}
