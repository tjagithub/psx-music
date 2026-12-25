import {describe, expect, test} from "bun:test";
import {parseCodec} from "@psx/formats/mgs2-codec";
import {scanFile} from "@psx/scan/files";

const u16 = (x: number) => [x & 255, (x >> 8) & 255];
const u24 = (x: number) => [...u16(x), (x >> 16) & 255];
const u32 = (x: number) => [...u24(x), x >>> 24];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const pad = (d: number[], n: number) => [...d, ...Array((n - (d.length % n)) % n).fill(0)];

const OTACON = 0x4ab569;
const SNAKE = 0x28dce6;
const RAIDEN = 0x9b1527;
const command = (name: number, rest: number[]) => [
  0x60,
  ...u16(rest.length + 6),
  ...u24(name),
  ...rest,
  0,
];
const talk = (who: number, line: number) =>
  command(0x3b91eb, [
    10,
    0,
    6,
    ...u24(who),
    6,
    ...u24(0x678078),
    0x50,
    0x6d,
    5,
    0,
    14,
    ...u16(line),
    0,
  ]);
const block = (d: number[]) => [0x80, ...u32(d.length + 5), ...d, 0];
const voice = (clip: number, said: number[]) =>
  block(command(0x01e658, [0, 0, 10, ...u24(clip), 0x20, ...block(said)]));

/** One script: procedures by name, then its lines. */
function script(procs: [number, number[]][], lines: string[]): number[] {
  let at = 0;
  const table = procs.flatMap(([name, d]) => [...u32(name), ...u32((at += d.length) - d.length)]);
  const code = [
    ...u32(0x3bfa45e1),
    ...u32(0),
    ...table,
    ...u32(0),
    ...u32(0),
    ...procs.flatMap((p) => p[1]),
  ];
  const texts = lines.map((l) => [...ascii(l), 0]);
  let to = 0;
  const offsets = texts.flatMap((t) => u32(((to += t.length) - t.length) | 0x80000000));
  const body = [...u32(16), ...u32(16 + offsets.length), ...u32(0), ...offsets, ...texts.flat()];
  return pad([...pad(code, 4), ...u32(body.length + 4), ...body], 16);
}

const EN = 1 << 24;
const FR = 2 << 24;
const codec = [
  ...script(
    [
      [EN | 7, voice(1, [...talk(OTACON, 0), ...talk(SNAKE, 1)])],
      [FR | 7, voice(1, talk(OTACON, 2))],
      [EN | 10, voice(2, talk(OTACON, 1))],
      [EN | 8, voice(3, talk(RAIDEN, 1))],
    ],
    ["Snake, wait!\x80|Stop!", "What?", "Attends !"],
  ),
  ...script([[EN | 9, voice(1, talk(OTACON, 0))]], ["..."]),
];

const chunk = (type: number, d: number[]) => [
  ...u32(type),
  ...u32(pad(d, 16).length + 16),
  ...u32(0),
  ...u32(0),
  ...pad(d, 16),
];
const clip = (...texts: string[]) => {
  const lines = texts.flatMap((text, i) => {
    const line = pad([...ascii(text), 0], 4);
    return [
      ...u32(300 + i * 600),
      ...u32(600 + i * 600),
      ...u32(0),
      ...u32(line.length + 16),
      ...line,
    ];
  });
  return pad(
    [
      ...chunk(0x10, []),
      ...chunk(1, [0, 0, 0, 32, 0, 0x7f, 0xac, 0x44, 1, 0, 0, 0]),
      ...chunk(1, Array(32).fill(0)),
      ...(texts.length > 0 ? chunk(0x10004, [...u32(lines.length), ...lines]) : []),
      ...chunk(0xf0, []),
    ],
    2048,
  );
};
const vox = new File(
  [new Uint8Array([...clip("Guard!"), ...clip("eng", ""), ...clip("eng"), ...clip("]")])],
  "VOX.DAT",
);
const dat = new File([new Uint8Array(codec)], "CODEC.DAT");

describe("Metal Gear Solid 2 codec scripts", () => {
  test("a clip gets its speakers and lines per language, the fullest version winning", () => {
    const said = parseCodec(new Uint8Array(codec));
    expect(said.get(1)).toEqual({
      English: [
        {who: "Otacon", text: "Snake, wait! Stop!"},
        {who: "Snake", text: "What?"},
      ],
      French: [{who: "Otacon", text: "Attends !"}],
    });
    expect([...said.keys()]).toEqual([1, 2, 3]);
    expect(parseCodec(new Uint8Array(4096)).size).toBe(0);
    expect(parseCodec(new Uint8Array(codec).subarray(0, 90)).size).toBe(0);
  });

  test("clips are grouped by who is on the call, the rest last", async () => {
    const {tracks} = await scanFile(vox, [vox, dat], () => {});
    expect(tracks!.map((t) => [t.part!.set, t.name, !!t.untimed])).toEqual([
      ["Otacon", "Otacon: Snake, wait! Stop!", true],
      ["Otacon", "Otacon: What?", false],
      ["Other calls", "Raiden: What?", false],
      ["Not in a codec call", "Guard!", false],
    ]);
    expect(tracks![1].cues).toEqual([{at: 1, dur: 1, text: "Otacon: What?"}]);
    expect(Object.keys(tracks![0].langs!)).toEqual(["English", "French"]);
  });

  test("without CODEC.DAT the clips stay in disc order, and placeholders are not names", async () => {
    const {tracks} = await scanFile(vox, [vox], () => {});
    expect(tracks!.map((t) => t.name)).toEqual(["Guard!", "Clip 2", "Clip 3", "Clip 4"]);
    expect(tracks![0].part).toBeUndefined();
  });

  test("CODEC.DAT alone asks for VOX.DAT", async () => {
    const r = await scanFile(dat, [dat], () => {});
    expect([r.kind, r.warning]).toEqual([
      "Metal Gear Solid 2 codec scripts",
      "open it together with VOX.DAT to group the voice clips",
    ]);
  });
});
