// Square AKAO PlayStation event tables (versions 1 and 2) and the state a song's tracks share.
// Ported from VGMTrans (zlib license, (c) The VGMTrans Team), src/main/formats/Akao.
export const DELTA = [192, 96, 48, 24, 12, 6, 3, 32, 16, 8, 4];
/** Argument bytes of events the player doesn't act on (vibrato, tremolo, pan LFO, noise, portamento...). */
export const SKIP: Record<number, number> = {
  0xa4: 2, 0xac: 1, 0xb4: 3, 0xb5: 1, 0xb6: 0, 0xb7: 1, 0xb8: 3, 0xb9: 1, 0xba: 0, 0xbb: 1, 0xbc: 2, 0xbd: 1, 0xbe: 0, 0xbf: 1,
  0xc4: 0, 0xc5: 0, 0xc6: 0, 0xc7: 0, 0xcb: 0, 0xce: 1, 0xcf: 1, 0xd2: 1, 0xd3: 1, 0xd4: 0, 0xd5: 0, 0xd6: 0, 0xd7: 0, 0xda: 1, 0xdb: 0,
  0xdd: 2, 0xde: 2, 0xdf: 2, 0xe0: 0,
};
export const SUB_SKIP: Record<number, number> = { 0x02: 2, 0x03: 3, 0x0c: 2, 0x0d: 0, 0x0e: 1, 0x0f: 2, 0x10: 1, 0x11: 0, 0x15: 2, 0x16: 2 };
/** Envelope opcodes → sequencer ADSR fields (1 AR, 2 DR, 3 SL, 4 SR, 5 RR). */
export const ADSR_OPS: Record<number, number> = { 0xad: 1, 0xae: 2, 0xaf: 3, 0xb1: 4, 0xb2: 5 };
/** Level opcodes → controllers: volume, expression, pan. */
export const LEVEL: Record<number, number> = { 0xa3: 7, 0xa8: 11, 0xaa: 10 };
/** Version 1 events that are version 2's 0xFC sub-events. */
export const V1_SUB: Record<number, number> = {
  0xe8: 0x00, 0xe9: 0x01, 0xea: 0x02, 0xeb: 0x03, 0xec: 0x04, 0xed: 0x05, 0xee: 0x06, 0xef: 0x07, 0xf0: 0x08, 0xf1: 0x09, 0xf2: 0x0a, 0xfd: 0x15, 0xfe: 0x16,
};
/** Version 1 events the player skips: overlay voice off and balance. */
export const V1_SKIP: Record<number, number> = { 0xf3: 0, 0xf5: 0, 0xf6: 1, 0xf7: 2 };

/** Song-defined instruments get program numbers past the 256 articulations. */
export const SPLIT_BASE = 256;
export const DRUM_BASE = 384;

/** State the tracks of one song share. */
export interface Shared {
  splits: Map<number, number>;
  drums: Map<number, number>;
  unknown: Set<string>;
  depth: number;
  arts: Set<number>;
  v1: boolean;
  /** Microseconds per quarter note times the raw tempo value. */
  tempoUnit: number;
}
