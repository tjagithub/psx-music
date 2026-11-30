// Parses every hMPK block + MIDI in a file with the app's parser and prints a summary. Usage: bun parse.ts FILE
import {parseMpk, parseMpkMidi} from "/Volumes/dock/projects/psx-music/src/formats/mpk";
const d = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer());
let bad = 0;
for (let i = 0; i + 16 < d.length; i += 2048) {
  if (d[i] !== 0x68 || d[i + 1] !== 0x4d) continue;
  const m = parseMpk(d, i);
  if (!m) {
    bad++;
    continue;
  }
  const s = parseMpkMidi(d, i + m.midiOff, i + m.midiOff + m.midiSize);
  const notes = s?.events.filter((e) => e.kind === 0).length;
  const loop = s?.events.some((e) => e.kind === 6);
  const secs = s ? s.events.reduce((t, e) => t + e.delta, 0) / s.resolution : 0;
  console.log(
    i.toString(16),
    "id",
    m.songId,
    "progs",
    m.bank.programs.filter(Boolean).length,
    "samples",
    m.bank.vagOffsets.length - 1,
    "body",
    m.bank.bodySize.toString(16),
    "needs",
    m.needs.toString(16),
    m.needs > m.bank.bodySize ? "BORROWS" : "",
    "| notes",
    notes,
    "loop",
    loop,
    "beats",
    secs.toFixed(0),
    "rev",
    JSON.stringify(s?.reverb),
  );
}
console.log("bad", bad);
