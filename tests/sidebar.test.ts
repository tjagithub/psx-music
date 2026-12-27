import {describe, expect, test} from "bun:test";
import type {BankEntry, SongEntry, SourceEntry, TrackEntry} from "../src/library/library";
import {bootSerial} from "@psx/scan/system-cnf";
import {buildTree, effectsIn, songsIn} from "../src/library/library-tree";

let id = 1;
const src = (
  name: string,
  kind = "BIN disc image, 9 files",
  tags?: Record<string, string>,
): SourceEntry => ({
  name,
  kind,
  tags,
  counts: [0, 0, 0],
  tracks: 0,
  xa: 0,
  voice: 0,
});
const song = (origin: string, file: string, sec = 60, bankId = 1) =>
  ({
    id: id++,
    origin,
    file,
    shelf: origin,
    timeline: {duration: sec},
    bankId,
    manual: false,
  }) as unknown as SongEntry;
const xa = (origin: string, folder: string) =>
  ({
    id: id++,
    origin,
    folder,
    shelf: origin,
    xa: {},
  }) as unknown as TrackEntry;
const cd = (origin: string) => ({id: id++, origin, shelf: origin}) as unknown as TrackEntry;
const bank = (origin: string, file: string) =>
  ({id: id++, origin, file, shelf: origin}) as unknown as BankEntry;
const lib = (p: {
  sources: SourceEntry[];
  songs?: SongEntry[];
  tracks?: TrackEntry[];
  banks?: BankEntry[];
}) => ({songs: [], tracks: [], banks: [], vags: [], ...p});
const all = {match: () => true, showShort: false, filtering: false};

describe("sidebar tree", () => {
  test("groups a disc by top folder, then by file; CD audio and banks stay apart", () => {
    const songs = [
      song("a.bin", "MINI/A.SND"),
      song("a.bin", "FIELD/B.DAT"),
      song("a.bin", "FIELD/B.DAT"),
      song("a.bin", "FIELD/SUB/C.DAT"),
      song("a.bin", "ROOT.DAT"),
    ];
    const {discs} = buildTree(
      lib({
        sources: [src("a.bin")],
        songs,
        tracks: [xa("a.bin", "MOVIE/X.MOV"), cd("a.bin")],
        banks: [bank("a.bin", "INSTR.ALL")],
      }),
      all,
    );
    const d = discs[0];
    expect(d.root.files.map((f) => f.title)).toEqual(["ROOT.DAT"]);
    expect(
      d.dirs.map((x) => [
        x.name,
        x.songs,
        x.streams,
        x.files.map((f) => [f.title, f.leaves.length]),
      ]),
    ).toEqual([
      ["MINI", 1, 0, [["A.SND", 1]]],
      [
        "FIELD",
        3,
        0,
        [
          ["B.DAT", 2],
          ["SUB/C.DAT", 1],
        ],
      ],
    ]);
    expect(d.cutscenes.map((f) => f.title)).toEqual(["MOVIE/X.MOV"]);
    expect([d.cd.length, d.banks.map((f) => f.title)]).toEqual([1, ["INSTR.ALL"]]);
    expect(songsIn(discs)).toEqual([songs[4], songs[0], songs[1], songs[2], songs[3]]);
  });

  test("voice clips and cutscene audio get their own lists", () => {
    const vox = (folder: string) =>
      ({...xa("a.bin", folder), xa: undefined, vox: {}}) as unknown as TrackEntry;
    const {discs} = buildTree(
      lib({
        sources: [src("a.bin")],
        tracks: [vox("MGS/VOX.DAT"), vox("MGS/DEMO.DAT"), xa("a.bin", "MGS/ZMOVIE.STR")],
      }),
      all,
    );
    const [d] = discs;
    expect([d.voice.map((f) => f.title), d.cutscenes.map((f) => f.title)]).toEqual([
      ["MGS/VOX.DAT"],
      ["MGS/DEMO.DAT", "MGS/ZMOVIE.STR"],
    ]);
  });

  test("sound effects get their own list and are never hidden as short", () => {
    const fx = {
      ...song("a.bin", "MGS/STAGE.DIR", 0.5),
      format: "MGS effect",
    } as SongEntry;
    const s = {
      ...song("a.bin", "MGS/STAGE.DIR"),
      format: "MGS song",
    } as SongEntry;
    const {discs, short} = buildTree(lib({sources: [src("a.bin")], songs: [fx, s]}), all);
    expect(effectsIn(discs)).toEqual([fx]);
    expect([short, songsIn(discs), discs[0].effects.map((f) => f.leaves.length)]).toEqual([
      0,
      [s],
      [1],
    ]);
  });

  test("an effect shared by two stages is stepped to under each of them", () => {
    const fx = (uses: {stage: string; slot: number}[]) =>
      ({...song("a.bin", "MGS/STAGE.DIR", 1), format: "MGS effect", uses}) as SongEntry;
    const a = fx([
      {stage: "s1", slot: 128},
      {stage: "s2", slot: 128},
    ]);
    const b = fx([{stage: "s2", slot: 160}]);
    const {discs} = buildTree(lib({sources: [src("a.bin")], songs: [a, b]}), all);
    expect(effectsIn(discs)).toEqual([a, a, b]);
  });

  test("hides songs under 10 s unless asked for, and counts them", () => {
    const l = lib({
      sources: [src("a.bin")],
      songs: [
        song("a.bin", "S/1.SET", 0.5),
        song("a.bin", "S/1.SET", 9.9),
        song("a.bin", "M/2.SEQ", 10),
      ],
    });
    const hidden = buildTree(l, all);
    expect([hidden.short, songsIn(hidden.discs).length]).toEqual([2, 1]);
    expect(songsIn(buildTree(l, {...all, showShort: true}).discs).length).toBe(3);
  });

  test("loose files share one heading; PSF rips go under their game", () => {
    const l = lib({
      sources: [
        src("A.SEQ", "SEQ file"),
        src("B.VAB", "VAB file"),
        src("01.minipsf", "PSF (uses x.psflib)", {game: "Some Game"}),
      ],
      songs: [song("A.SEQ", "A.SEQ"), song("01.minipsf", "01.minipsf")],
      banks: [bank("B.VAB", "B.VAB"), bank("01.minipsf", "01.minipsf")],
    });
    expect(
      buildTree(l, all).discs.map((d) => [d.name, d.root.files.length, d.banks.length]),
    ).toEqual([
      ["Loose files", 1, 1],
      ["Some Game", 1, 1],
    ]);
  });

  test("a filter leaves out discs where nothing matches", () => {
    const l = lib({
      sources: [src("a.bin"), src("b.bin")],
      songs: [song("a.bin", "X/1")],
    });
    expect(buildTree(l, all).discs.length).toBe(2);
    expect(buildTree(l, {...all, filtering: true}).discs.map((d) => d.name)).toEqual(["a.bin"]);
  });
});

describe("SYSTEM.CNF", () => {
  test("reads the boot serial and the region its prefix names", () => {
    expect(bootSerial("BOOT = cdrom:\\SCUS_944.23;1\r\nTCB = 4\r\n")).toEqual({
      serial: "SCUS-94423",
      region: "USA",
    });
    expect(bootSerial("BOOT=cdrom:\\SCED_011.48")).toEqual({
      serial: "SCED-01148",
      region: "Europe",
    });
    expect(bootSerial("BOOT = cdrom:\\GAME\\SLPM_861.23;1")).toEqual({
      serial: "SLPM-86123",
      region: "Japan",
    });
    expect(bootSerial("BOOT = cdrom:\\XXQX_123.45;1")).toEqual({
      serial: "XXQX-12345",
    });
    expect(bootSerial("BOOT = cdrom:\\PSX.EXE;1")).toBeNull();
  });
});
