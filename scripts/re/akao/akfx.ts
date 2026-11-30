import {scanFile} from "../../../src/scan/files";
import {Library} from "../../../src/library/library";
import {LFO, NOTE_ON, SLUR, TEMPO} from "../../../src/formats/seq";
// Per song: notes that play under vibrato/tremolo/auto-pan, how wide, and when it first sounds.
const f = Bun.file(process.argv[2]) as unknown as File;
Object.defineProperty(f, "name", {value: "disc.bin"});
const r = await scanFile(f, [f], () => {});
const lib = new Library();
lib.add(f.name, r.kind, r, undefined, r.tags);
const rows = [];
for (const s of lib.songs) {
  if (!s.seq.driverHz) continue;
  const st = new Map<number, {on: boolean[]; depth: number[]}>();
  const ch = (c: number) =>
    st.get(c) ?? (st.set(c, {on: [false, false, false], depth: [0, 0, 0]}), st.get(c)!);
  let t = 0,
    tempo = s.seq.tempo,
    notes = 0,
    slurs = 0;
  const fx = [0, 1, 2].map(() => ({notes: 0, first: -1, max: 0}));
  for (const e of s.seq.events) {
    t += (e.delta * tempo) / 1e6 / s.seq.resolution;
    if (e.kind === TEMPO) tempo = e.a;
    else if (e.kind === SLUR) slurs++;
    else if (e.kind === LFO) {
      const c = ch(e.ch),
        k = e.a >> 3,
        field = e.a & 7;
      if (field === 0) c.on[k] = false;
      if (field === 1) c.on[k] = true;
      if (field === 4) c.depth[k] = e.b;
      if (field === 5) c.depth[k] = Math.max(c.depth[k], e.b & 0xffff);
    } else if (e.kind === NOTE_ON) {
      notes++;
      const c = ch(e.ch);
      for (let k = 0; k < 3; k++)
        if (c.on[k] && c.depth[k]) {
          fx[k].notes++;
          if (fx[k].first < 0) fx[k].first = t;
          fx[k].max = Math.max(fx[k].max, c.depth[k]);
        }
    }
  }
  const vd = fx[0].max,
    d = (vd >> 8) & 0x7f,
    frac = (d / 128) * (vd & 0x8000 ? 1 : 15 / 256) * 0.5;
  rows.push({
    label: s.label,
    sec: Math.round(s.timeline.duration),
    notes,
    slurs,
    vib: fx[0].notes,
    vibUp: Math.round(1200 * Math.log2(1 + 2 * frac)),
    vibAt: fx[0].first,
    vibWide: !!(vd & 0x8000),
    trem: fx[1].notes,
    tremPct: Math.round(((fx[1].max >> 8) / 128) * 100),
    tremAt: fx[1].first,
    pan: fx[2].notes,
    panSteps: ((fx[2].max >> 8) * 32767) >> 15,
    panAt: fx[2].first,
  });
}
await Bun.write(process.argv[3], JSON.stringify(rows));
console.log(rows.length);
