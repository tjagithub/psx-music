// Square's Parasite Eve 2 music: "hMPK" banks, each followed by its song as a Standard MIDI File
// with driver extensions. Worked out from the game data; no public reference.
import {u16, u32} from "@psx/disc/bytes";
import type {DriverBank} from "./fft";
import {MidiTrack, type MpkSongInfo} from "./mpk-track";
import {settleDepth} from "./reverb-depth";
import {NOTE_ON, type Sequence} from "./seq";
import {flatten} from "./tracks";
import {makeTone, type Program, sampleSpans, type Tone} from "./vab";

/** An hMPK block: the bank, plus where its MIDI file and sample body sit (offsets from the block). */
export interface MpkBlock {
  bank: DriverBank;
  songId: number;
  midiOff: number;
  midiSize: number;
  bodyOff: number;
  /** Highest sample end the tones need; past bodySize, the samples live in another bank. */
  needs: number;
  /** End of the tone table (offset from the block). */
  toneEnd: number;
}

/** The 20-byte tone at t; its vag holds the sample offset until the samples are numbered. */
function mpkTone(d: Uint8Array, t: number, addr: number, prog: number): Tone {
  return makeTone({
    vag: addr,
    min: d[t + 8],
    max: d[t + 9],
    center: d[t + 4],
    shift: d[t + 5],
    vol: d[t + 3] & 0x7f,
    pan: d[t + 1] & 0x7f,
    pbmin: d[t + 10] || 2,
    pbmax: d[t + 11] || 2,
    adsr1: u16(d, t + 12),
    adsr2: u16(d, t + 14),
    mode: d[t] & 1 ? 4 : 0,
    prog,
  });
}

/** Reads the np programs and their tones from tbl; null when a tone is implausible. */
function mpkPrograms(d: Uint8Array, o: number, np: number, tbl: number) {
  const programs: (Program | null)[] = Array.from({length: 256}, () => null);
  const addrs = new Map<number, number>();
  let t = tbl;
  let needs = 0;
  for (let p = 0; p < np; p++) {
    const h = o + 20 + 4 * p;
    const list = [];
    for (let k = 0; k < d[h]; k++, t += 20) {
      const addr = u32(d, t + 16);
      if (d[t + 8] > d[t + 9] || d[t + 4] > 0x9f || addr > 0x80000) return null;
      if (!addrs.has(addr)) addrs.set(addr, 0);
      needs = Math.max(needs, addr + 16);
      list.push(mpkTone(d, t, addr, p));
    }
    programs[p] = {
      index: p,
      mvol: d[h + 2] & 0x7f,
      prior: 0,
      mode: 0,
      mpan: d[h + 3] & 0x7f,
      tones: list,
    };
  }
  return {programs, addrs, needs};
}

/**
 * Concise-ignore: undocumented format, the layout notes are the reference. Header: "hMPK", song id,
 * 0xf0, 0, program count, 3 u16 ?, u16 MIDI size, u32 sample body size, then 4 bytes per program
 * (tone count, ?, volume, pan) and 20 bytes per tone: flags (bit 0 reverb?), pan, 0, volume, root,
 * fine (1/128 semitone), 0, 0, min key, max key, bend down, bend up, ADSR1, ADSR2, u32 sample
 * offset. The MIDI file starts at the next 2048-byte boundary, the samples at the one after it.
 */
export function parseMpk(d: Uint8Array, o: number): MpkBlock | null {
  if (o + 0x14 > d.length || u32(d, o) !== 0x4b504d68) return null;
  const np = d[o + 7];
  const midiSize = u16(d, o + 14);
  const body = u32(d, o + 16);
  const tones = [...Array(np)].reduce((n: number, _, k) => n + d[o + 20 + 4 * k], 0);
  const tbl = o + 20 + 4 * np;
  const tblEnd = tbl + 20 * tones;
  if (np === 0 || tblEnd > d.length || body === 0 || body > 0x80000) return null;
  const midiOff = (tblEnd - o + 2047) & ~2047;
  const read = mpkPrograms(d, o, np, tbl);
  if (!read) return null;
  const {programs, addrs, needs} = read;
  const starts = [...addrs.keys()].sort((a, b) => a - b);
  starts.forEach((a, i) => addrs.set(a, i + 1));
  for (const p of programs) for (const x of p?.tones ?? []) x.vag = addrs.get(x.vag) ?? 0;
  return {
    bank: {
      format: "Square hMPK",
      tag: d[o + 4],
      programs,
      vagOffsets: [0, ...starts],
      vagSizes: [0, ...sampleSpans(starts, Math.max(body, needs))],
      headerSize: midiOff,
      bodySize: body,
    },
    songId: d[o + 4],
    midiOff,
    midiSize,
    bodyOff: midiOff + ((midiSize + 2047) & ~2047),
    needs,
    toneEnd: tblEnd - o,
  };
}

const be32 = (d: Uint8Array, p: number) =>
  ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0;

/** Parses the type 1 MIDI file at o; each event plays on the MIDI channel in its status byte. */
export function parseMpkMidi(d: Uint8Array, o: number, end = d.length): Sequence | null {
  if (o + 14 > end || be32(d, o) !== 0x4d546864 || be32(d, o + 4) !== 6) return null;
  const n = (d[o + 10] << 8) | d[o + 11];
  const ppq = (d[o + 12] << 8) | d[o + 13];
  if (!n || n > 32 || !ppq || ppq & 0x8000) return null;
  const spans: [number, number][] = [];
  let p = o + 14;
  for (let k = 0; k < n; k++) {
    if (p + 8 > end || be32(d, p) !== 0x4d54726b) return null;
    const len = be32(d, p + 4);
    if (p + 8 + len > end) return null;
    spans.push([p + 8, p + 8 + len]);
    p += 8 + len;
  }
  const info: MpkSongInfo = {mode: -1, depth: 0};
  const seq = flatten(
    () => spans.map(([a, b]) => new MidiTrack(d, a, b, info)),
    ppq,
    500000,
    p - o,
  );
  if (!seq.events.some((e) => e.kind === NOTE_ON)) return null;
  const depth = settleDepth(seq.events) ?? info.depth << 8;
  return {
    ...seq,
    gain: 0.3,
    reverb: info.mode < 0 ? undefined : {type: info.mode, depth},
  };
}
