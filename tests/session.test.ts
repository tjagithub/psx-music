import {expect, test} from "bun:test";
import type {SongEntry, TrackEntry} from "../src/library/library";
import {Session} from "../src/ui/session";

const song = (reverb?: {type: number; depth: number}) => ({id: 1, seq: {reverb}}) as SongEntry;
const game = song({type: 5, depth: 6000});
const plain = song();
const first = {reverbType: 3, reverbDepth: 0x3000};

test("a song's own reverb never becomes the user's", () => {
  const s = new Session();
  s.setOptions(s.reverbFor(game));
  s.show({song: game, bank: null});
  s.pickOptions({reverbDepth: 9000});
  expect(s.reverbFor(game)).toEqual({reverbType: 5, reverbDepth: 6000});
  s.show({track: {id: 2} as TrackEntry});
  s.pickOptions({master: 0.5});
  expect(s.reverbFor(plain)).toEqual(first);
});

test("a reverb picked for a song without its own stays for the next one", () => {
  const s = new Session();
  s.show({song: plain, bank: null});
  s.pickOptions({reverbDepth: 9000});
  expect(s.reverbFor(plain)).toEqual({...first, reverbDepth: 9000});
});
