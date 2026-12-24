# Williams WESS (.WMD + .LCD)

Williams Entertainment Sound System, as used by PSX Doom, Mortal Kombat 3 and Robotron X. Worked out
from the Essential PlayStation demo discs #2 (MK3), #3 (PSX Doom) and #7 (Robotron X). Code:
`packages/formats/src/wess.ts`, `packages/scan/src/finders/wess.ts`.

## .WMD module ("SPSX")

All values little-endian.

| Offset | Size | Field                                                 |
| ------ | ---- | ----------------------------------------------------- |
| 0x00   | 4    | "SPSX"                                                |
| 0x04   | 4    | version, 1                                            |
| 0x08   | 2    | sequence count                                        |
| 0x0a   | 1    | patch groups, 1 (the SPU driver)                      |
| 0x0b   | 5    | work-area counts (0x1a 0x19 2 2 2 in all three games) |
| 0x10   | 4    | group load flags (15)                                 |
| 0x14   | 2    | driver id 1, voice limit 24                           |
| 0x18   | 2+2  | patch count, patch size (4)                           |
| 0x1c   | 2+2  | key-map count, key-map size (16)                      |
| 0x20   | 2+2  | sample count, sample-entry size (12)                  |
| 0x24   | 2+2  | drum-map count, drum-map size                         |
| 0x28   | 4    | extra data size                                       |

Then the tables in that order, then the sequences.

- **Patch** (4): u8 key-map count, u8 (0 in Doom, 0x70 in Robotron), u16 first key map.
- **Key map** (16): priority, reverb (ignored by the driver: the track sets it), volume, pan, root key, fine tune, key min, key max,
  bend range down, bend range up, u16 sample id, u16 ADSR1, u16 ADSR2.
- **Sample** (12): u32 SPU address, u32 size in bytes, u32 0.

## Sequences

u16 track count, u16 (unused?), then per track a 24-byte header:

| Offset | Field                                                                              |
| ------ | ---------------------------------------------------------------------------------- |
| 0      | driver id, voice limit, priority, lock channel, sound class, reverb (nonzero = on) |
| 6      | u16 initial patch                                                                  |
| 8      | u16 initial pitch                                                                  |
| 10     | volume, pan, location-stack size, mute groups                                      |
| 14     | u16 ticks per quarter (192 in Doom)                                                |
| 16     | u16 tempo in BPM                                                                   |
| 18     | u16 label count                                                                    |
| 20     | u32 data size                                                                      |

Then u32 labels (byte offsets into the track data), then the data: a MIDI varlen delta, an opcode, its
arguments. A label points at an opcode, so after a jump the next event has no delta. Argument
lengths (opcode: bytes) were confirmed by every track of the three games parsing to its exact size:

| Op   | Args | Meaning (as used)                                                        |
| ---- | ---- | ------------------------------------------------------------------------ |
| 0x07 | 2    | patch change (u16)                                                       |
| 0x09 | 2    | pitch bend, s16 −8192..8191 over the key map's bend range                |
| 0x0c | 1    | volume                                                                   |
| 0x0d | 1    | pan                                                                      |
| 0x0e | 1    | sustain pedal                                                            |
| 0x0f | 1    | reverb on/off: CC91 127 if nonzero, else 0                               |
| 0x10 | 1    | chorus level (CC93)                                                      |
| 0x11 | 2    | note on: key, velocity                                                   |
| 0x12 | 1    | note off: key                                                            |
| 0x20 | 2    | jump to label (u16): every Doom music track loops to a 0x23 at its start |
| 0x22 | 0    | track end                                                                |
| 0x23 | 0    | no-op (loop target)                                                      |

Lengths of the opcodes no game uses (0x08, 0x0a, 0x0b, 0x13–0x1f, 0x21) are guesses.

## .LCD sample files

u16 count and count × u16 sample ids in a 2 KiB header, then those samples' SPU-ADPCM data in order,
each the size the module's sample table gives. A file only fits the module whose sizes add up to its
length exactly. The game loads several at once: Doom loads `DOOMSFX.LCD`, the map's `MAPnn.LCD`
and the level's `MUSLEVnn.LCD`. The scanner merges every fitting .LCD in the module's game folder
into one bank, drops tones whose sample is missing and lists only the sequences it can play.

## What plays

- PSX Doom demo: seqs 90–109 are the music, but the disc only has `MUSLEV14.LCD` (sample 0x71), so
  only seq 103 plays; plus 59 sound effects.
- MK3 and Robotron X: sound effects only (one note per sequence). MK3's music is CD audio (the
  `MUSIC/…/*.RAW` files are ISO entries of 5 s units).

## Unverified

Volume law (played linearly), what the fine-tune byte means (played as a VAB tone's fine tune), the
game's reverb mode and depth, and track tempo changes.
