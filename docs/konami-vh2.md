# Konami KCET sound (Vandal Hearts 2)

Vandal Hearts 2 keeps its music and sound effects in `SD_BULK.BIN`. This page records the layout and the driver rules the parser (`packages/formats/src/kdt.ts`) follows. The event rules start from VGMTrans `KonamiPS1Seq` (zlib). The details below come from the game's driver in `SLES_024.69`.

## Files

- `0x000000..0x100fff`: 85 `SDSQ` blocks on 2048-byte boundaries.
- From `0x101000`: `SD0n` containers, each with a standard VAB at +0x20. `SD00` (13 programs, program 5 = drums) is the music bank. `SD01` and the `SD02` banks hold sound-effect samples.

## SDSQ block

| Offset | Content                                                                                                        |
| ------ | -------------------------------------------------------------------------------------------------------------- |
| 0x00   | `SDSQ`, u32 16, u32 size (only the low 16 bits), u32 song id                                                   |
| 0x10   | `KCET`, u32 size of the rest (use this one)                                                                    |
| 0x18   | `TSDB`, u32 size, u32 entry count                                                                              |
| 0x24   | entries: `KDT2`, u32 size, u32 index (from 1), u32 0, then a KDT1. The next entry starts at entry + 16 + size. |

Music blocks hold 1 to 5 entries (the main song plus short variants). Sound-effect blocks hold up to 49.

## KDT1

The header is `KDT1`, u32 size, u32 timebase (480), u32 track count, then one u16 size per track. The track data follows in order.

An event is [varlen delta] status [param]. When a param byte has bit 7 set, the next event has no delta.

| Status      | Meaning                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------- |
| < 0x80      | Note: key = status, param = velocity. Velocity 0 releases that key.                         |
| 0xca / 0xcb | Release the last key played on the track. No param; after 0xcb the next event has no delta. |
| 0xc6        | Channel = param & 15. Tracks can share a channel.                                           |
| 0xc7        | Tempo step = param * 2 + 2, for every track (driver 0x800ebf30). See "Timing".              |
| 0xc8        | Pitch bend, MSB only.                                                                       |
| 0xc9        | Program.                                                                                    |
| 0xff        | End of track.                                                                               |
| other       | MIDI controller (status & 0x7f) with param as its value.                                    |

The track reader is at 0x800ebe60. Controllers go through 0x800eb8bc to the table at 0x8009ae84.

## Controllers

- NRPN 99=20 starts a loop. The next data entry (CC6) is the count, and 127 means forever. NRPN 99=30 jumps back.
- Loops are song-wide (driver 0x800ec704). The marks on one track set a song flag. After the start tick every track saves its place, and after the end tick every track jumps back, even a track that has already ended.

## Timing

- The game drives the sequencer from root counter 2 at sysclock/8 with target 0x1ca0 (0x800e182c), so 577.73 updates per second.
- Each update adds the tempo step (104 at load) to an 8-bit counter. Each carry is one tick.
- The driver rescales deltas to 120 ticks per quarter (0x800ec118): a timebase of 480 divides them by 4.
- So the tempo is 1.128 × step BPM. Song 7 (step 164) plays at 185 BPM, and its loop is 98.6 s.
- NRPN 99=16 with 98=16 sets the reverb depth (register = value << 8). The game sets reverb mode 5 (hall) at sound init (0x800e7678).
- NRPN 99=16 with 98 < 14, and 99=0, edit tone parameters (ADSR, volume, pan) of the channel's program. The sound effects use these. The player ignores them.
- CC91 is the reverb send: 0 = the tone's reverb flag, 1 = off, 2 = on (0x800e9bb4).
- CC20-23 and CC25-28 probably set two LFOs per channel (depth, rate, delay, fade-in). The player does not play them yet.

## Open

- The volume law is a guess (linear), as for Parasite Eve 2.
- The player does not handle the LFO controllers or the tone-edit NRPNs.
