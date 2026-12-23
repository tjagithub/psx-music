import {expect, test} from "bun:test";
import {parseSeEffects} from "@psx/formats/mgs-song";
import {LFO, LFO_DEPTH, LFO_ON, LFO_RDM, LFO_SLIDE, LFO_VIB, NOTE_ON} from "@psx/formats/seq";
import {freshLfo, lfoEvent, lfoTick} from "../src/player/driver-lfo";
import {fineSemis, KONAMI, RANDOM, rdmWave, vibWave} from "../src/player/konami-lfo";

function effect(...events: number[][]): ReturnType<typeof parseSeEffects>[number] {
  const d = new Uint8Array(0x900);
  d.set([80, 1, 1, 0, 0, 0, 0, 0], 0);
  d.set([[0, 0, 192, 0xd2], ...events, [0x70, 99, 20, 40], [0, 0, 0, 0xff]].flat(), 0x800);
  return parseSeEffects(d)[0];
}

test("the vibrato wave steps the driver's table and swings both ways", () => {
  const w = vibWave(0x40);
  expect(w.pts.some((v) => v > 0xf0)).toBe(true);
  expect(w.pts.some((v) => v < -0xf0)).toBe(true);
  expect(w.pts.length).toBeLessThan(40000);
});

test("vibrato depth sets the swing in semitones", () => {
  const l = freshLfo();
  lfoEvent(l, 1, KONAMI + 0x40);
  lfoEvent(l, 4, 0x1000);
  l.value = 255;
  expect(fineSemis(l)).toBeCloseTo(((((0x1000 >> 7) & 0xfe) * 255) >> 8) / 256, 6);
  l.value = -255;
  expect(fineSemis(l)).toBeLessThan(0);
});

test("the random LFO adds only masked, positive offsets", () => {
  const w = rdmWave(0x80, 0x00ff);
  expect(Math.max(...w.pts)).toBeLessThanOrEqual(0xff);
  expect(Math.min(...w.pts)).toBeGreaterThanOrEqual(0);
  const l = freshLfo();
  lfoEvent(l, 1, RANDOM + (0xff << 8) + 0x80);
  let moved = 0;
  for (let i = 0; i < 400; i++) if (lfoTick(l)) moved++;
  expect(moved).toBeGreaterThan(0);
});

test("E1 and E2 arm the vibrato LFO before each note, E3 the random one", () => {
  const seq = effect([8, 0x40, 3, 0xe1], [0, 0, 4, 0xe2], [0x20, 0x01, 0x40, 0xe3])!;
  const kinds = seq.events.map((e) => (e.kind === LFO ? e.a : e.kind === NOTE_ON ? "note" : null));
  expect(kinds.indexOf((LFO_VIB << 3) | LFO_ON)).toBeGreaterThanOrEqual(0);
  expect(kinds).toContain((LFO_VIB << 3) | LFO_SLIDE);
  expect(kinds).toContain((LFO_RDM << 3) | LFO_ON);
  expect(kinds.indexOf("note")).toBeGreaterThan(kinds.indexOf((LFO_VIB << 3) | LFO_ON));
  expect(seq.driverHz).toBeGreaterThan(90);
});

test("without E2 the depth is set at once", () => {
  const seq = effect([8, 0x40, 3, 0xe1])!;
  const depth = seq.events.find((e) => e.kind === LFO && e.a === ((LFO_VIB << 3) | LFO_DEPTH));
  expect(depth?.b).toBe(8 << 8);
});
