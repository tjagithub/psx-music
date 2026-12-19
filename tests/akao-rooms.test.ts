import {describe, expect, test} from "bun:test";
import {roomSet, roomSets, setSlots} from "@psx/scan/finders/akao-rooms";
import {memorySource} from "@psx/scan/sources";

const SHARED = 0x8b0;
const bytes = (...parts: [value: number, size: number][]): Uint8Array =>
  Uint8Array.from(
    parts.flatMap(([v, n]) => Array.from({length: n}, (_, i) => (v >>> (8 * i)) & 255)),
  );

/** Slots 0 (shared), 1 and 2 (empty), 3, 4 (empty) and 5. */
const program = bytes(
  [0x12345678, 4],
  [SHARED, 4],
  ...[0, 0x16, 0x16, 0x16, 0x25, 0x25, 0x2e, 0].map((v): [number, number] => [v, 2]),
);
const sets = [SHARED + 0x16, SHARED + 0x25];
/** A song list: a song of another size, then the song at 0x200 in its room with set slot 5. */
const list = bytes(
  [0x100, 4],
  [0x100, 4],
  [3, 2],
  [9, 2],
  [0x20000040, 4],
  [0x200, 4],
  [5, 2],
  [7, 2],
);

describe("Parasite Eve rooms", () => {
  test("set table: slot to set, past the empty slots", () => {
    expect([...setSlots(program, SHARED, sets)]).toEqual([
      [3, 0],
      [5, 1],
    ]);
    expect(setSlots(program, SHARED, [SHARED + 0x17]).size).toBe(0);
    expect(setSlots(program, SHARED + 1, sets).size).toBe(0);
  });

  test("song list: the entry with the song's size and a room that starts on a sector", () => {
    const slots = setSlots(program, SHARED, sets);
    expect(roomSet(list, {inner: 0x1a00, size: 0x40}, slots)).toBe(1);
    expect(roomSet(list, {inner: 0x1a04, size: 0x40}, slots)).toBeUndefined();
    expect(roomSet(list, {inner: 0x1a00, size: 0x44}, slots)).toBeUndefined();
  });

  test("a disc: songs get their room's set, and none without the game program", async () => {
    const disc = new Uint8Array(0x4000);
    disc.set(program, 0);
    disc.set(list, 0x2a60);
    const src = memorySource(disc);
    const songs = [
      {id: 5, offset: 0x2000, inner: 0x1004, size: 0x40},
      {id: 5, offset: 0x2a00, inner: 0x1a00, size: 0x40},
      {id: 6, offset: 0x3000, inner: 0x2000, size: 0x40},
    ];
    const exe = [{path: "SLUS_006.62", offset: 0, size: program.length}];
    expect([...(await roomSets(src, exe, SHARED, sets, songs))]).toEqual([[5, 1]]);
    expect((await roomSets(src, [], SHARED, sets, songs)).size).toBe(0);
  });
});
