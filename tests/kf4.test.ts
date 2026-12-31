import {describe, expect, test} from "bun:test";
import {BEND, CC, END, LOOP_END, LOOP_START, NOTE_OFF, NOTE_ON, PROGRAM} from "@psx/formats/seq";
import {parseSq} from "@psx/formats/sony-sq";
import {readExst} from "@psx/scan/exst-scan";
import {scanFile} from "@psx/scan/files";
import {Library} from "../src/library/library";
import {decodeExst} from "../src/scan/exst-decode";
import {encodeAdpcm, makeDisc, sine} from "./fixtures";
import {bank, half, join, padded, text, words} from "./hd-bank";

/** A track of two notes; the top bit of an event's last byte stands for a delta time of 0. */
const track = (note: number) =>
  [
    [0, 0xff, 0x51, 3, 0x0b, 0x71, 0xb0],
    [0, 0xb0, 7, 100 | 0x80, 0xc0, 0 | 0x80, 0xe0, 0, 0x50],
    [0, 0x90, note, 90 | 0x80, note + 1, 80],
    [0x83, 0x60, 0x80, note | 0x80, note + 1],
    [0, 0xff, 0x2f, 0],
  ].flat();
function song(note: number): Uint8Array {
  const events = track(note);
  const midi = join(words(6), half(480), events);
  const chunk = join(text("IECSidiM"), words(20 + midi.length, 0, 20), midi);
  const size = 0x30 + chunk.length;
  const head = join(text("IECSsreV"), words(16, 0x20000), text("IECSuqeS"));
  return join(padded(join(head, words(32, size, 0xffffffff, 0x30)), 0x30), chunk);
}

const UNIT = 2048;
/** An archive like KF4.DAT: a row for each file, then the files. */
function archive(files: Record<string, Uint8Array>): Uint8Array {
  const names = Object.keys(files);
  let at = Math.ceil(((names.length + 1) * 64) / UNIT) * UNIT;
  const rows = [join(words(0, names.length), new Uint8Array(56))];
  for (const n of names) {
    const {length} = files[n];
    const room = Math.ceil(length / UNIT) * UNIT;
    rows.push(join(padded(join(text(n), [0]), 0x34), words(length, room, at)));
    at += room;
  }
  return join(padded(join(...rows), UNIT), ...names.map((n) => padded(files[n], UNIT)));
}

const HEADER = 0x40;
const bodies = [50, 80].map((period) => encodeAdpcm(sine(28 * 100, period)));
/** A bank as its two files. */
const split = (body: Uint8Array) => {
  const whole = bank(0, body);
  const size = whole.length - body.length;
  return {head: whole.subarray(0, size), body};
};
const reverb = (mode: number, depth: number) =>
  join(words(mode), half(400), half(400), words(0), half(depth), half(depth));

/** A stream of 0x20 bytes a channel in turn: the left side counts up, the right one is silent. */
const ads = () => {
  const left = Int16Array.from({length: 32}, (_, i) => i * 100);
  const bytes = new Uint8Array(left.buffer);
  const [a, b, none] = [bytes.subarray(0, 32), bytes.subarray(32), new Uint8Array(32)];
  const info = words(24, 1, 48000, 2, 32, 0xffffffff, 0xffffffff);
  return join(text("SShd"), info, text("SSbd"), words(128), a, none, b, none);
};

/** The bank of a silent song: its program at volume 0. */
const silent = ({head, body}: ReturnType<typeof split>) => {
  const quiet = head.slice();
  const {getUint32} = DataView.prototype;
  const at = (o: number) => getUint32.call(new DataView(quiet.buffer), o, true);
  const programs = at(0x24);
  quiet[programs + at(programs + 16) + 6] = 0;
  return {head: quiet, body};
};

const disc = () => {
  const [one, two] = bodies.map(split);
  const none = silent(one);
  const dat = archive({
    "snd/bgm000.bd": one.body,
    "snd/bgm000.hd": one.head,
    "snd/bgm000.sq": song(60),
    "snd/bgm001.bd": two.body,
    "snd/bgm001.hd": two.head,
    "snd/bgm001.sq": song(50),
    "snd/bgm002.bd": none.body,
    "snd/bgm002.hd": none.head,
    "snd/bgm002.sq": song(60),
    "snd/rev_para.dat": join(reverb(5, 0x1770), reverb(6, 0x2328)),
  });
  const raw = makeDisc({"KF4.DAT": dat, "TITLE.ADS": ads()});
  const iso = new Uint8Array((raw.length / 2352) * 2048);
  for (let s = 0; s * 2352 < raw.length; s++)
    iso.set(raw.subarray(s * 2352 + 24, s * 2352 + 24 + 2048), s * 2048);
  const f = new File([iso], "game.iso");
  return scanFile(f, [f], () => {});
};

describe("King's Field IV", () => {
  test("a sequence gives its events, and loops as a whole", () => {
    const seq = parseSq(song(60))!;
    expect(seq).toMatchObject({resolution: 480, tempo: 750000, linear: true});
    const at = seq.events.map((e) => [e.kind, e.delta, e.a, e.b]).filter(([kind]) => kind !== 5);
    expect(at).toEqual([
      [LOOP_START, 0, 0, 20],
      [CC, 0, 7, 100],
      [PROGRAM, 0, 0, 0],
      [BEND, 0, 2048, 0],
      [NOTE_ON, 0, 60, 90],
      [NOTE_ON, 0, 61, 80],
      [NOTE_OFF, 480, 60, 0],
      [NOTE_OFF, 0, 61, 0],
      [LOOP_END, 0, 0, 30],
      [END, 0, 0, 0],
    ]);
  });

  test("other files and a cut one are not sequences", () => {
    expect(parseSq(bank(0, bodies[0]))).toBeNull();
    expect(parseSq(song(60).subarray(0, HEADER + 0x20))).toBeNull();
  });

  test("songs, banks and reverbs go together by name, without the silent one", async () => {
    const r = await disc();
    expect(r.banks.map((b) => [b.entry, b.fit, b.vb.length])).toEqual([
      ["bgm000", 1, bodies[0].length],
      ["bgm001", 1, bodies[1].length],
    ]);
    expect(r.seqs.map((s) => s.seq.reverb)).toEqual([
      {type: 5, depth: 0x1770},
      {type: 6, depth: 0x2328},
    ]);
    const lib = new Library();
    lib.add("game.iso", r.kind, r);
    expect(lib.songs.map((s) => [s.short, lib.bank(s.bankId)?.short])).toEqual([
      ["Song 0", "bgm000"],
      ["Song 1", "bgm001"],
    ]);
  });

  test("an .ADS file is a stream of 16-bit samples", async () => {
    const {tracks} = await disc();
    expect(tracks).toHaveLength(1);
    expect(tracks![0]).toMatchObject({name: "TITLE", rate: 48000, badge: "PCM"});
    const pcm = new Int16Array(decodeExst(await readExst(tracks![0])).buffer);
    expect(pcm.length / 2 / 48000).toBeCloseTo(tracks![0].duration, 9);
    expect(pcm.filter((_, i) => i % 2 === 0)).toEqual(
      Int16Array.from({length: 32}, (_, i) => i * 100),
    );
    expect(pcm.filter((_, i) => i % 2 === 1).every((v) => v === 0)).toBe(true);
  });
});
