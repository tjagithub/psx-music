import {describe, expect, test} from "bun:test";
import {listIso} from "@psx/disc/iso9660";
import {type MgsWaves, parseSw} from "@psx/formats/mgs-sound";
import {mgs2Entry, parseMgs2Sw} from "@psx/formats/mgs2-bank";
import {parseMgs2Songs} from "@psx/formats/mgs2-song";
import * as S from "@psx/formats/seq";
import {areaOf, isBlank} from "@psx/scan/finders/mgs2";
import {alertName, menuStage, partOf, placeOf, songNames, songTitle} from "@psx/scan/mgs2-names";
import type {SongEntry} from "../src/library/library";
import {siblings, stageGroups} from "../src/library/stage-groups";
import {dvdImage} from "./dvd-fixture";

const {ADSR, CC, GLIDE, NOTE_ON, PROGRAM} = S;
const le = (n: number) => [...new Uint8Array(new Uint32Array([n]).buffer)];
const be = (n: number) => le(n).reverse();
const zeros = (n: number) => Array.from({length: n}, () => 0);
/** An event as the file has it: velocity, gate, step, note; or c, b, a, command. */
const ev = (note: number, step = 0, gate = 0, vel = 0) => [vel, gate, step, note];
const note = (n: number) => ev(n, 48, 50, 100);

/** A block with one song of these tracks. */
function song(...tracks: number[][][]): S.Sequence {
  const data = tracks.map((t) => [...t, ev(0xff)].flat());
  let at = 8 + tracks.length * 4;
  const table = data.map((t) => (at += t.length) - t.length);
  const d = new Uint8Array([...le(1), ...le(8), ...table.flatMap(le), ...data.flat()]);
  return parseMgs2Songs(d)!.songs[0]!;
}
/** Music: more instruments than ambience has. */
const band = song(Array.from({length: 13}, (_, i) => [ev(0xd2, i + 1), note(60)]).flat());
const of = (seq: S.Sequence, ...kinds: number[]) =>
  seq.events.filter((e) => kinds.includes(e.kind)).map((e) => [e.kind, e.a, e.b]);

describe("Metal Gear Solid 2 songs", () => {
  test("a track starts at its F8 level, and one at level 0 is left out", () => {
    const quiet = [ev(0xf8, 0), ev(0xd2, 7), note(60)];
    const seq = song([ev(0xf8, 128), ev(0xd2, 5), note(60)], quiet);
    expect(of(seq, CC).filter(([, cc]) => cc === 11)).toEqual([[CC, 11, 64]]);
    expect(of(seq, PROGRAM).map((e) => e[1])).toEqual([5]);
  });

  test("the player runs 200 times a second", () => {
    expect(song([ev(0xd0, 128), note(60)]).tempo).toBeCloseTo((48 * 1e6) / 100, 0);
  });

  test("drum notes play the instruments from 200", () => {
    const seq = song([ev(0x4a, 48, 50, 100)]);
    expect(of(seq, PROGRAM)[0][1]).toBe(0x202);
    expect(of(seq, NOTE_ON)[0][1]).toBe(0x24);
  });

  test("E6 starts each note at the last one's pitch and slides the whole way", () => {
    const seq = song([note(40), ev(0xe6, 64), note(52), ev(0xe6, 0), note(60)]);
    expect(of(seq, NOTE_ON).map((e) => e[1])).toEqual([40, 40, 60]);
    const glides = of(seq, GLIDE).map((e) => e[1]);
    expect(glides.reduce((sum, g) => sum + g, 0)).toBeCloseTo(12, 5);
    expect(glides[1]).toBeLessThan(glides[0]);
  });

  test("DC plays the instrument from a later place in its sample", () => {
    const seq = song([ev(0xd2, 5), ev(0xdc, 1, 2), note(60)]);
    expect(seq.instruments).toEqual({0x300: [{prog: 5, skip: 0x1020, min: 0, max: 127}]});
    expect(of(seq, PROGRAM).at(-1)![1]).toBe(0x300);
  });

  test("F1 sets the curve of each envelope part", () => {
    const seq = song([ev(0xd2, 5), ev(0xf1, 1, 0, 1), note(60)]);
    expect(of(seq, ADSR).slice(1, 4)).toEqual([
      [ADSR, S.ATTACK_MODE, 5],
      [ADSR, S.SUSTAIN_MODE, 3],
      [ADSR, S.RELEASE_MODE, 7],
    ]);
  });

  test("DA 255 ends a track that would wait for the game", () => {
    expect(of(song([note(60), ev(0xda, 255, 48), note(62)]), NOTE_ON)).toHaveLength(1);
  });

  test("other data is no song block", () => {
    expect(parseMgs2Songs(new Uint8Array(64))).toBeNull();
    expect(parseMgs2Songs(new Uint8Array(64).fill(1))).toBeNull();
  });
});

describe("Metal Gear Solid 2 banks", () => {
  const sw = (first: number, ...offsets: number[]) =>
    new Uint8Array([
      ...be(first * 16),
      ...be(offsets.length * 16),
      ...zeros(8),
      ...offsets.flatMap((o) => [...le(0x40000 + o), ...zeros(12)]),
      ...be(0x40000),
      ...be(64),
      ...zeros(72),
    ]);

  test("the common bank's drums start where the sample address goes down", () => {
    const w = parseMgs2Sw(sw(0, 0, 32, 16, 48))!;
    expect(w.drums).toEqual({from: 2, first: 0x200});
    expect(mgs2Entry(w, 1)?.offset).toBe(32);
    expect(mgs2Entry(w, 2)).toBeUndefined();
    expect(mgs2Entry(w, 0x201)?.offset).toBe(48);
    expect(parseMgs2Sw(sw(128, 0, 32, 16))!.drums).toBeUndefined();
  });

  test("the SPU2 plays samples from 48000 Hz", () => {
    const root = (w: MgsWaves | null) => w!.entries[0].center - w!.entries[0].shift / 128;
    const semitones = 12 * Math.log2(48000 / 44100);
    expect(root(parseSw(sw(0, 0))) - root(parseMgs2Sw(sw(0, 0)))).toBeCloseTo(semitones, 1);
  });
});

describe("Metal Gear Solid 2 stages", () => {
  test("the stage's name says whose instruments play, else the songs do", () => {
    const playing = (...progs: number[]) => [song(progs.flatMap((p) => [ev(0xd2, p), note(60)]))];
    expect(areaOf("w04c", [])).toBe("tanker");
    expect(areaOf("a12a", [])).toBe("plant");
    expect(areaOf("vs01a", playing(38, 40))).toBe("tanker");
    expect(areaOf("vs01a", playing(6, 140))).toBe("plant");
    expect(areaOf("vs01a", playing(1, 140))).toBe("other");
  });

  test("songs have a pattern's name where a stage has the patterns", () => {
    const [s, t] = [song([note(60)]), song([note(62)])];
    const names = ["Detect", "Alert", "Evasion", "Caution", "Stage music", "Song 6"];
    expect(songNames([s, t, s, s, band, s])).toEqual(names);
    expect(songNames([null, null, null, null, band])[4]).toBe("Stage music");
    expect(songNames([s])).toEqual(["Song 1"]);
    // late Arsenal Gear: Detect is Alert, and Caution is the stage's song
    const numbers = ["Song 1", "Song 2", "Song 3", "Song 4", "Song 5"];
    expect(songNames([s, s, t, t, t])).toEqual(numbers);
    expect(alertName("w42a", [s, s, t, t, t])).toBe("Arsenal Gear alert");
    expect(alertName("w12a", [s, t, s, s, t])).toBe("Plant alert");
  });

  test("a song of few instruments is ambience, unless it is Caution with more on top", () => {
    const [s, t, wind] = [60, 62, 64].map((n) => song([note(n)]));
    const more = song([note(60)], [note(72)]);
    expect(songNames([t, s, s, s, wind, band, wind, band]).slice(4)).toEqual([
      "Ambience",
      "Stage music",
      "Ambience 2",
      "Stage music 2",
    ]);
    expect(songNames([t, s, s, s, more])[4]).toBe("Stage music");
  });

  test("a song has its soundtrack title in every stage that plays it", () => {
    const [w11a, w18a] = ["w11a", "w18a"].map((stage) => ({stage, slot: 5}));
    expect(songTitle([w11a, w18a])).toBe("Sediment Pool");
    expect(songTitle([w18a])).toBeUndefined();
    expect(songTitle([{stage: "w00b", slot: 1}])).toBe("Confronting Olga");
    expect(songTitle([{stage: "w20a (2)", slot: 5}])).toBe("Countdown to Disaster");
    expect(songTitle([{stage: "w11a", slot: 6}])).toBeUndefined();
    expect(songTitle([{stage: "Tanker alert", slot: 3}])).toBe("Tanker Incident ~Evasion~");
  });

  test("a song with a title is not ambience, however few its instruments", () => {
    const [s, t, few] = [60, 62, 64].map((n) => song([note(n)]));
    expect(songNames([t, s, s, s, few, few], "w03a").slice(4)).toEqual(["Stage music", "Ambience"]);
  });

  test("a stage's name says which part of the game it is in", () => {
    const parts = ["n_title", "w04c", "w11a", "a01a", "vs01a", "tales", "ta01a", "tvs03a", "d00t"];
    expect(parts.map(partOf).join()).toBe(
      "Title,Tanker,Plant,VR Missions,VR Missions,Snake Tales,Snake Tales,Snake Tales,Other",
    );
  });

  test("a song is left out when most of its instruments have blank samples", () => {
    const instrument = {center: 60, shift: 0, adsr1: 0, adsr2: 0, vol: 127, pan: 64};
    const body = new Uint8Array(32);
    body[2] = body[17] = 1;
    // 128 has sound, 129 is blank
    const entries = [0, 16].map((offset) => ({...instrument, offset}));
    const waves = {first: 128, entries, body} as unknown as MgsWaves;
    const using = (...progs: number[]) => song(progs.flatMap((p) => [ev(0xd2, p), note(60)]));
    expect(isBlank(using(129), {waves})).toBe(true);
    expect(isBlank(using(128, 129), {waves})).toBe(false);
    expect(isBlank(using(5, 38, 129), {waves})).toBe(false);
  });

  test("a stage of the story has its place, also for its second pack", () => {
    expect(["w01d", "w12b (2)", "w23a"].map(placeOf)).toEqual([
      "Deck-D, dining hall",
      "Strut A, pump room",
      "Connecting bridge F-A",
    ]);
    expect(["Tanker alert", "a01a", "tales", "vs01a"].map(placeOf).filter(Boolean)).toEqual([]);
  });

  test("stages listed together give each of their places once", () => {
    const uses = ["w12a", "w12b", "w12c"].map((stage) => ({stage, slot: 5, place: placeOf(stage)}));
    const songs = [{id: 1, uses}] as unknown as SongEntry[];
    expect(stageGroups(songs)[0].places).toEqual(["Strut A, roof", "Strut A, pump room"]);
    expect(siblings({...songs[0], uses: [{...uses[1], name: "Stage music"}]}, songs)?.place).toBe(
      "Strut A, pump room",
    );
  });

  test("the groups of one part of the game stay together, in the order of the songs", () => {
    const entry = (id: number, stage: string, part: string) =>
      ({id, uses: [{stage, slot: 5, part}]}) as unknown as SongEntry;
    const songs = [entry(1, "w01a", "Tanker"), entry(2, "a01a", "VR"), entry(3, "w00a", "Tanker")];
    expect(stageGroups(songs).map((g) => g.stages[0] + " " + g.part)).toEqual([
      "w00a Tanker",
      "w01a Tanker",
      "a01a VR",
    ]);
  });

  test("The Document's menu packs have the game's stages", () => {
    expect(menuStage("m_menu", 33, 14)).toBe("w11a");
    expect(menuStage("m_menu", 33, 0)).toBeUndefined();
    expect(menuStage("w11a", 33, 14)).toBeUndefined();
  });

  test("a stage's own song comes before the alert music it shares", () => {
    const entry = (id: number, ...uses: object[]) =>
      ({id, uses: uses.map((u) => ({slot: id, list: "l", ...u}))}) as unknown as SongEntry;
    const alert = entry(2, {stage: "Plant alert", name: "Alert"});
    const own = (id: number, stage: string) =>
      entry(id, {stage, name: "Stage music", with: "Plant alert"});
    const songs = [alert, own(5, "w11a"), own(6, "w12a")];
    const ids = (s: SongEntry, last?: string) => {
      const set = siblings(s, songs, last)!;
      return [set.stage, ...set.rows.map((r) => r.song.id)];
    };
    expect(ids(songs[2])).toEqual(["w12a", 6, 2]);
    expect(ids(alert, "w12a")).toEqual(["w12a", 6, 2]);
    expect(ids(alert)).toEqual(["Plant alert", 2]);
  });

  test("a song goes with the others of its stage, the last played one first", () => {
    const entry = (id: number, name: string, ...stages: string[]) =>
      ({
        id,
        file: "STAGE.DAT",
        uses: stages.map((stage) => ({stage, slot: id, name, list: "l"})),
      }) as unknown as SongEntry;
    const alert = entry(2, "Alert", "w11a", "w12a");
    const songs = [entry(5, "Stage music", "w12a"), alert, entry(1, "Detect", "w11a")];
    const names = (last?: string) => siblings(alert, songs, last)!.rows.map((r) => r.name);
    expect(names()).toEqual(["Detect", "Alert"]);
    expect(names("w12a")).toEqual(["Alert", "Stage music"]);
  });
});

test("a second DVD layer's files follow the first's", async () => {
  const one = dvdImage();
  const end = one.length / 2048;
  const two = one.slice();
  // the same volume again, with one name changed
  const at = Buffer.from(two).indexOf("NOISE.BIN");
  two.set(new TextEncoder().encode("OTHER"), at);
  const disc = new Uint8Array([...one, ...two.subarray(16 * 2048)]);
  new DataView(disc.buffer).setUint32(16 * 2048 + 80, end, true);
  const files = await listIso(async (o, n) => disc.subarray(o, o + n));
  const noise = files.find((f) => f.path === "SOUND/NOISE.BIN")!;
  expect(files).toHaveLength(5);
  expect(files.at(-1)).toEqual({
    path: "SOUND/OTHER.BIN",
    lba: noise.lba + end - 16,
    size: noise.size,
  });
});
