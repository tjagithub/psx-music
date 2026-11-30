import {ascii, u32be} from "@psx/disc/bytes";

/** Standalone "VAGp" sample: 48-byte big-endian header followed by SPU-ADPCM data. */
export interface VagFile {
  name: string;
  rate: number;
  dataSize: number;
}

export function parseVagHeader(d: Uint8Array, o = 0): VagFile | null {
  if (ascii(d, o, 4) !== "VAGp" || o + 48 > d.length) return null;
  const dataSize = u32be(d, o + 12);
  const rate = u32be(d, o + 16);
  if (dataSize < 16 || dataSize > 0x400000 || rate < 2000 || rate > 96000) return null;
  return {name: ascii(d, o + 32, 16).trim(), rate, dataSize};
}
