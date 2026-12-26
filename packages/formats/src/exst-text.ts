// Subtitle scripts of Hungry Ghosts (PS2), which name the stream they go with. Layout: docs/sony-exst.md.
import {u32} from "@psx/disc/bytes";

/** Waits count in these a second. */
const TICKS = 240;
const [TEXT, NEW_LINE, CLEAR, WAIT, STREAM] = [1, 2, 5, 6, 7];

export interface VoiceText {
  stream: number;
  cues: {at: number; dur: number; text: string}[];
}

/** Zero-terminated Shift-JIS text; its first word, the width in pixels, is skipped. */
function textAt(d: Uint8Array, p: number, sjis: TextDecoder): string {
  const end = d.indexOf(0, p + 4);
  return sjis.decode(d.subarray(p + 4, end < 0 ? d.length : end));
}

/** One script's lines: a wait shows what was written since the last clear. */
function scriptAt(d: Uint8Array, from: number, data: number, sjis: TextDecoder): VoiceText {
  const out: VoiceText = {stream: 0, cues: []};
  let page = "";
  let ticks = 0;
  for (let p = from; p < data; p += 4) {
    const word = u32(d, p);
    if (!word) break;
    const op = word & 15;
    const value = word >>> 4;
    if (op === STREAM && data + value + 4 <= d.length) out.stream = u32(d, data + value);
    else if (op === TEXT) page += textAt(d, data + value, sjis);
    else if (op === NEW_LINE) page += "\n";
    else if (op === CLEAR) page = "";
    else if (op === WAIT) {
      const text = page.trim();
      if (text) out.cues.push({at: ticks / TICKS, dur: value / TICKS, text});
      ticks += value;
    }
  }
  return out;
}

/** The scripts of a table that name a stream; none if d is something else. */
export function voiceTexts(d: Uint8Array): VoiceText[] {
  if (d.length < 12) return [];
  const count = u32(d, 0);
  const data = u32(d, 4);
  const head = 8 + count * 4;
  if (!count || data > d.length || head > data || u32(d, 8) !== head) return [];
  const sjis = new TextDecoder("shift_jis");
  return Array.from({length: count}, (_, i) => u32(d, 8 + i * 4))
    .filter((from) => from >= head && from % 4 === 0)
    .map((from) => scriptAt(d, from, data, sjis))
    .filter((s) => s.stream > 0);
}
