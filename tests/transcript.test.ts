import {expect, test} from "bun:test";
import {END, NOTE_OFF, NOTE_ON, type Sequence, type SeqEvent, TEMPO} from "@psx/formats/seq";
import {gridOf, transcript} from "../src/export/transcript";

const ev = (delta: number, kind: number, a = 0, b = 0): SeqEvent => ({delta, kind, ch: 0, a, b});
const seq: Sequence = {
  resolution: 480,
  tempo: 500_000,
  beats: 0,
  byteLength: 0,
  // A pickup on beat 4, then a note on the downbeat.
  events: [
    ev(1440, NOTE_ON, 67, 90),
    ev(480, NOTE_OFF, 67),
    ev(0, NOTE_ON, 60, 100),
    ev(960, NOTE_OFF, 60),
    ev(0, END),
  ],
};

const rows = (text: string) =>
  text
    .split("\n")
    .filter((l) => /^\S+\s+\d+\.\d\d\s+[A-G]/.test(l))
    .map((l) => l.trim().split(/\s+/));

test("lists each channel's notes on the given bar grid", () => {
  const text = transcript(seq, {title: "Tune", first: 1920, bars: [1920], beat: 480});
  expect(text).toContain("CHANNEL 1  program 0  (2 notes)");
  expect(rows(text).slice(0, 2)).toEqual([
    ["0:4:000", "1.50", "G4", "480", "90"],
    ["1:1:000", "2.00", "C4", "960", "100"],
  ]);
});

test("follows bars of different lengths, the last one repeating", () => {
  const text = transcript(seq, {title: "Tune", first: 0, bars: [960, 1920], beat: 480});
  expect(
    rows(text)
      .slice(0, 2)
      .map((r) => r[0]),
  ).toEqual(["2:2:000", "2:3:000"]);
});

test("bars before the first are negative, and keys below 0 have names", () => {
  const events = [ev(0, NOTE_ON, -3, 9), ev(4800, NOTE_ON, 60, 9), ev(0, END)];
  const grid = {title: "Tune", first: 3000, bars: [960, 1920], beat: 480};
  expect(rows(transcript({...seq, events}, grid)).map((r) => [r[0], r[2]])).toEqual([
    ["-3:2:360", "A-2"],
    ["2:2:360", "C4"],
  ]);
});

test("numbers bars from the start of the song, keeping the downbeat's place", () => {
  const grid = gridOf("Tune", {beat: 480, perBar: 4, offset: 4320, note: 4, guessed: true});
  expect([grid.first, grid.bars]).toEqual([480, [1920]]);
});

test("marks a tempo only when it changes", () => {
  const events = [
    ev(0, TEMPO, 500_000),
    ev(480, TEMPO, 500_000),
    ev(480, TEMPO, 250_000),
    ev(0, END),
  ];
  const text = transcript({...seq, events}, {title: "Tune", first: 0, bars: [1920], beat: 480});
  expect(text.match(/:\d{3}  tempo /g)).toHaveLength(1);
});
