import { BEND, CC, LOOP_END, LOOP_START, NOTE_OFF, NOTE_ON, PROGRAM, type Sequence, TEMPO } from '../formats/seq';

/** Converts a SEQ to a Standard MIDI File (format 0); loop points become marker events. */
export function seqToMidi(seq: Sequence): Uint8Array {
  const t: number[] = [];
  const vlq = (n: number) => {
    const bytes = [n & 0x7f];
    while ((n >>= 7)) bytes.unshift((n & 0x7f) | 0x80);
    t.push(...bytes);
  };
  const meta = (type: number, data: number[]) => {
    t.push(0xff, type);
    vlq(data.length);
    t.push(...data);
  };
  const tempo = (us: number) => [(us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff];
  vlq(0);
  meta(0x51, tempo(seq.tempo));
  let pending = 0;
  for (const e of seq.events) {
    const delta = pending + e.delta;
    const emit = (bytes: number[]) => {
      vlq(delta);
      t.push(...bytes);
      pending = 0;
    };
    switch (e.kind) {
      case NOTE_ON:
        emit([0x90 | e.ch, e.a, e.b]);
        break;
      case NOTE_OFF:
        emit([0x80 | e.ch, e.a, 0]);
        break;
      case CC:
        emit([0xb0 | e.ch, e.a, e.b]);
        break;
      case PROGRAM:
        emit([0xc0 | e.ch, e.a]);
        break;
      case BEND: {
        const v = e.a + 8192;
        emit([0xe0 | e.ch, v & 0x7f, (v >> 7) & 0x7f]);
        break;
      }
      case TEMPO:
        vlq(delta);
        meta(0x51, tempo(e.a));
        pending = 0;
        break;
      case LOOP_START:
      case LOOP_END: {
        const text = e.kind === LOOP_START ? 'loopStart' : 'loopEnd';
        vlq(delta);
        meta(0x06, [...text].map((c) => c.charCodeAt(0)));
        pending = 0;
        break;
      }
      default:
        pending = delta;
    }
  }
  vlq(pending);
  meta(0x2f, []);
  const out = new Uint8Array(14 + 8 + t.length);
  const v = new DataView(out.buffer);
  out.set([0x4d, 0x54, 0x68, 0x64], 0);
  v.setUint32(4, 6);
  v.setUint16(8, 0);
  v.setUint16(10, 1);
  v.setUint16(12, seq.resolution);
  out.set([0x4d, 0x54, 0x72, 0x6b], 14);
  v.setUint32(18, t.length);
  out.set(t, 22);
  return out;
}
