import {
  BEND,
  CC,
  END,
  LOOP_END,
  LOOP_START,
  NOTE_OFF,
  NOTE_ON,
  PROGRAM,
  type Sequence,
  TEMPO,
} from "@psx/formats/seq";
import {SeqCursor} from "@psx/formats/cursor";
import type {Bank} from "../player/types";

export interface MidiOptions {
  title?: string;
  /** Passes through an endless loop before the fade, as in the player (default 1). */
  loops?: number;
  /** Fade after the last pass, written as channel volume steps (default 0: stop at the loop end). */
  fadeSec?: number;
  /** Sets each channel's pitch-bend range from its program's first tone. */
  bank?: Bank | null;
}

type Ev = {tick: number; n: number; bytes: number[]};
const MAX_SEC = 3600;
/**
 * Controllers the driver formats use for NRPN/RPN data; dropped so they cannot clash with the
 * bend-range RPN.
 */
const PARAM_CCS = new Set([6, 38, 98, 99, 100, 101]);

function vlq(n: number): number[] {
  const out = [n & 0x7f];
  while ((n >>>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}
const meta = (type: number, data: number[]): number[] => [0xff, type, ...vlq(data.length), ...data];
const text = (s: string): number[] => [...new TextEncoder().encode(s)];
const tempoMeta = (us: number): number[] =>
  meta(0x51, [(us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff]);

/** Linear driver volumes (amplitude ∝ value) to General MIDI's square law (amplitude ∝ value²). */
const toGm = (v: number, linear: boolean): number =>
  linear ? Math.round(127 * Math.sqrt(Math.max(0, Math.min(127, v)) / 127)) : v;

/**
 * Standard MIDI File (format 1): a tempo track, then one track per channel. Endless loops play
 * "loops" times like the player; the first pass gets loopStart/loopEnd markers.
 */
export function seqToMidi(seq: Sequence, o: MidiOptions = {}): Uint8Array {
  const loops = Math.max(1, o.loops ?? 1);
  const fadeSec = Math.max(0, o.fadeSec ?? 0);
  const linear = !!seq.linear;
  const tracks = new Map<number, Ev[]>();
  let n = 0;
  const put = (key: number, tick: number, bytes: number[]) => {
    let t = tracks.get(key);
    if (!t) tracks.set(key, (t = []));
    t.push({tick, n: n++, bytes});
  };
  put(-1, 0, tempoMeta(seq.tempo));
  if (o.title) put(-1, 0, meta(0x03, text(o.title)));

  const cur = new SeqCursor(seq);
  const vol = new Map<number, number>();
  const bendRange = new Map<number, number>();
  const sounding = new Map<number, Set<number>>();
  let tick = 0;
  let sec = 0;
  let tempo = seq.tempo;
  let fadeAt = -1;
  let nextStep = 0;
  let marks = 0;
  const fade = () => (fadeAt < 0 || fadeSec <= 0 ? 1 : Math.max(0, 1 - (sec - fadeAt) / fadeSec));
  const volume = (ch: number) => [
    0xb0 | (ch & 15),
    7,
    Math.round(toGm(vol.get(ch) ?? 127, linear) * Math.sqrt(fade())),
  ];
  for (let e = cur.event, guard = 0; e && guard < 4_000_000; e = cur.event, guard++) {
    tick += e.delta;
    sec += (e.delta * tempo) / 1e6 / seq.resolution;
    if (e.kind === END || sec > MAX_SEC || (fadeAt >= 0 && sec >= fadeAt + fadeSec)) break;
    if (fadeAt >= 0 && sec >= nextStep) {
      for (const ch of tracks.keys()) if (ch >= 0) put(ch, tick, volume(ch));
      nextStep = sec + 0.1;
    }
    const c = e.ch & 15;
    switch (e.kind) {
      case NOTE_ON: {
        put(e.ch, tick, [0x90 | c, e.a, Math.max(1, toGm(e.b, linear))]);
        let s = sounding.get(e.ch);
        if (!s) sounding.set(e.ch, (s = new Set()));
        s.add(e.a);
        break;
      }
      case NOTE_OFF:
        put(e.ch, tick, [0x80 | c, e.a, 0]);
        sounding.get(e.ch)?.delete(e.a);
        break;
      case CC:
        if (e.a === 7) {
          vol.set(e.ch, e.b);
          put(e.ch, tick, volume(e.ch));
        } else if (e.a === 11) put(e.ch, tick, [0xb0 | c, 11, toGm(e.b, linear)]);
        else if (!PARAM_CCS.has(e.a)) put(e.ch, tick, [0xb0 | c, e.a, e.b]);
        break;
      case PROGRAM: {
        put(e.ch, tick, [0xc0 | c, e.a & 0x7f]);
        const range = o.bank?.programs[e.a]?.tones[0]?.pbmax;
        if (range !== undefined && range !== bendRange.get(e.ch)) {
          bendRange.set(e.ch, range);
          for (const [k, v] of [
            [101, 0],
            [100, 0],
            [6, Math.min(127, range)],
            [38, 0],
            [101, 127],
            [100, 127],
          ])
            put(e.ch, tick, [0xb0 | c, k, v]);
        }
        break;
      }
      case BEND: {
        const v = Math.max(0, Math.min(16383, e.a + 8192));
        put(e.ch, tick, [0xe0 | c, v & 0x7f, v >> 7]);
        break;
      }
      case TEMPO:
        tempo = e.a;
        put(-1, tick, tempoMeta(e.a));
        break;
      case LOOP_START:
        if (!(marks & 1)) put(-1, tick, meta(0x06, text("loopStart")));
        marks |= 1;
        break;
      case LOOP_END:
        if (!(marks & 2)) put(-1, tick, meta(0x06, text("loopEnd")));
        marks |= 2;
        break;
    }
    const before = cur.passes;
    cur.next();
    if (cur.infinite && cur.passes > before && cur.passes >= loops && fadeAt < 0)
      nextStep = fadeAt = sec;
  }
  for (const [ch, notes] of sounding)
    for (const k of notes) put(ch, tick, [0x80 | (ch & 15), k, 0]);
  return writeSmf(tracks, tick, seq.resolution);
}

function writeSmf(tracks: Map<number, Ev[]>, end: number, resolution: number): Uint8Array {
  const chunks: number[][] = [];
  for (const key of [...tracks.keys()].sort((a, b) => a - b)) {
    const evs = tracks.get(key)!.sort((a, b) => a.tick - b.tick || a.n - b.n);
    const out: number[] = [];
    if (key >= 0)
      out.push(
        0,
        ...meta(0x03, text("Channel " + (key + 1))),
        ...(key > 15 ? [0, ...meta(0x21, [key >> 4])] : []),
      );
    let at = 0;
    for (const e of evs) {
      out.push(...vlq(e.tick - at), ...e.bytes);
      at = e.tick;
    }
    out.push(...vlq(Math.max(0, end - at)), ...meta(0x2f, []));
    chunks.push(out);
  }
  const mid = new Uint8Array(14 + chunks.reduce((s, c) => s + 8 + c.length, 0));
  const v = new DataView(mid.buffer);
  mid.set([0x4d, 0x54, 0x68, 0x64]);
  v.setUint32(4, 6);
  v.setUint16(8, 1);
  v.setUint16(10, chunks.length);
  v.setUint16(12, Math.min(0x7fff, resolution));
  let p = 14;
  for (const c of chunks) {
    mid.set([0x4d, 0x54, 0x72, 0x6b], p);
    v.setUint32(p + 4, c.length);
    mid.set(c, p + 8);
    p += 8 + c.length;
  }
  return mid;
}
