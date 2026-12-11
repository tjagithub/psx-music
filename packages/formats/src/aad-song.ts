// The songs of an AAD bank: what its conductor plays for each state of the game.
import type {AadBank} from "./aad";
import {AAD_PPQN} from "./aad-out";
import {AadSim} from "./aad-sim";
import {NOTE_ON, type Sequence, TEMPO} from "./seq";

/** Variables the game sets: 0 is the mood, the others are switches. */
const STATES: [name: string, vars: Record<number, number>][] = [
  ["Normal", {0: 0}],
  ["Suspense", {0: 1}],
  ["Puzzle", {0: 2}],
  ["Danger", {0: 3}],
  ["Combat", {0: 4}],
  ["Swimming", {0: 0, 1: 1}],
  ["Outdoors", {0: 0, 2: 1}],
  ["Extra music", {0: 0, 3: 1}],
  ["Clan battle", {0: 0, 124: 1}],
  ["Glyph room", {0: 0, 125: 1}],
  ["Forge", {0: 0, 126: 1}],
];

export interface AadSong {
  name: string;
  seq: Sequence;
}

/** Plays the bank once for each game state; states that sound the same give one song. */
export function aadSongs(b: AadBank): AadSong[] {
  const songs: AadSong[] = [];
  const seen = new Set<string>();
  let reads: Set<number> | null = null;
  for (const [name, vars] of STATES) {
    // A variable that the plain song never looks at cannot change it.
    if (reads && !Object.keys(vars).some((v) => vars[+v] && reads?.has(+v))) continue;
    const sim = new AadSim(b, vars);
    const {end, loop} = sim.run();
    reads ??= sim.reads;
    const events = sim.out.finish(end, loop);
    const key = events.map((e) => [e.delta, e.kind, e.ch, e.a, e.b].join()).join(";");
    if (seen.has(key) || !events.some((e) => e.kind === NOTE_ON)) continue;
    seen.add(key);
    const tempo = events.find((e) => e.kind === TEMPO)?.a ?? b.seqs[0].tempo;
    songs.push({
      name,
      seq: {
        resolution: AAD_PPQN,
        tempo,
        beats: 4,
        events,
        byteLength: 0,
        latched: true,
        reverb: {type: 3, depth: 10000},
      },
    });
  }
  return songs;
}
