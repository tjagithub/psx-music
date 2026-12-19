import {describe, expect, test} from "bun:test";
import {bankSongs, noteShare, padSections, songNotes} from "../src/library/bank-board";
import type {BankEntry, SongEntry} from "../src/library/library";

let ids = 0;
const bank = (file: string, short: string, p: Partial<BankEntry> = {}) =>
  ({
    id: ++ids,
    origin: "a.bin",
    file,
    short,
    label: file + " · " + short,
    name: file,
    programs: [],
    vagOffsets: [],
    vagSizes: [],
    ...p,
  }) as BankEntry;
const song = (notes: [prog: number, note: number][], instruments?: object) =>
  ({
    timeline: {notes: notes.map(([prog, note]) => ({prog, note}))},
    seq: {instruments},
  }) as unknown as SongEntry;
const programs = (p: Record<number, [min: number, max: number][]>) =>
  Array.from({length: 4}, (_, i) =>
    p[i] ? {tones: p[i].map(([min, max]) => ({min, max}))} : null,
  ) as BankEntry["programs"];
const sony = {family: "sony"};
const view = (s: ReturnType<typeof padSections>) =>
  s.map((x) => [x.title, ...x.groups.map((g) => [g.title, ...g.pads.map((p) => p.name)])]);

describe("bank board", () => {
  const banks = [
    bank("GAME.EXE", "Bank 1", sony),
    bank("SOUND/A.WVD", "Bank 1", sony),
    bank("SOUND/A.WVD", "Bank 2", sony),
    bank("SOUND/B.VH", "B.VH", sony),
    bank("SOUND/C.LVL", "MINES.VH", sony),
    bank("SOUND/D.DAT", "Bank 1", {family: "akao"}),
  ];

  test("groups the banks a song can use by folder, then by file", () => {
    expect(view(padSections(sony, banks))).toEqual([
      ["", ["GAME.EXE", "1"]],
      ["SOUND/", ["A.WVD", "1", "2"], ["B.VH", "1"], ["C.LVL", "MINES.VH"]],
    ]);
  });

  test("filters by name and tells discs apart when there are two", () => {
    expect(view(padSections(sony, banks, " mines "))).toEqual([["SOUND/", ["C.LVL", "MINES.VH"]]]);
    const two = [banks[1], bank("SOUND/A.WVD", "Bank 1", {...sony, origin: "b.bin"})];
    expect(view(padSections(sony, two))).toEqual([
      ["a.bin › SOUND/", ["A.WVD", "1"]],
      ["b.bin › SOUND/", ["A.WVD", "1"]],
    ]);
  });

  test("names the songs that pick a bank, copies once", () => {
    const pick = (autoId: number, short: string, set?: string) => ({
      autoId,
      short,
      part: set ? {set, name: short} : undefined,
    });
    const songs = [
      pick(1, "combat", "Song 3"),
      pick(1, "normal", "Song 3"),
      pick(1, "A.SEQ"),
      pick(-1, "x"),
    ];
    expect([...bankSongs(songs)]).toEqual([[1, ["A.SEQ", "Song 3"]]]);
  });

  test("counts the notes a bank has a tone for, however often each is played", () => {
    const notes = songNotes(
      song([
        [0, 60],
        [0, 60],
        [0, 64],
        [1, 40],
      ]),
    );
    expect(noteShare(notes, programs({0: [[0, 127]], 1: [[0, 127]]}))).toBe(1);
    expect(noteShare(notes, programs({0: [[0, 63]], 1: [[0, 127]]}))).toBe(0.75);
    expect(noteShare(notes, programs({}))).toBe(0);
    expect(noteShare([], programs({}))).toBe(1);
  });

  test("follows a song's own instruments to the bank program they copy", () => {
    const notes = songNotes(song([[9, 60]], {9: [{min: 0, max: 127, prog: 2}]}));
    expect(noteShare(notes, programs({2: [[0, 10]]}))).toBe(1);
    expect(noteShare(notes, programs({0: [[0, 127]]}))).toBe(0);
  });
});
