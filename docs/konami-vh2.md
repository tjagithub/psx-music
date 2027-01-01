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
- NRPN 99=16 with 98=16 sets the reverb depth (register = value << 8). The game sets reverb mode 5 (hall) and depth 0x28 at sound init (0x800e7678, 0x800e7690).
- Starting a sequence does not reset the depth, so one that sets none plays at the last one set. All the songs set theirs; 153 sound effects do not. The player gives those 0x28, but in the game they follow the current song (usually 50).
- NRPN 98=15 picks a libspu reverb mode. Silent Hill's songs all pick 1 (room). Vandal Hearts 2 only sends 80, which libspu doesn't have.
- NRPN 99=0..15 edits that tone of the channel's program, and 99=16 all of them (0x800e9f78). The field is 98: 1 mode, 2 lowest key, 3 highest key, 4 and 5 attack (linear, exponential), 6 decay, 7 sustain level, 8 and 9 sustain rate, 10 and 11 release, 12 sustain direction, 13 puts the envelope back. An edit lasts until CC119 puts every envelope of the bank back.
- CC91 is the reverb send: 0 = the tone's reverb flag, 1 = off, 2 = on (0x800e9bb4).
- CC118 is the bar length in sixteenths, and a bar starts there (0x800eabd0). 456 of the 479 stretches between two of them are a whole number of such bars. Values of 0x40 and up are a marker the game can poll. Neither makes a sound.
- A song starts at 16, so a lone CC118 of 16 says nothing: Silent Hill has it in all 40 songs, and song 5's loop is 46 bars of 3/4. The player then guesses, and takes 4/4 only when the loop needs it.
- The driver subtracts 0x21 from values of 0x21 to 0x3f. Song 61 has 44, and its notes repeat every 44 sixteenths, so the player takes the value as written.
- CC20-23 set the vibrato and CC25-28 the tremolo: delay (× 2), rate, depth, fade-in. See "LFOs".
- CC13 and CC14 set the speed and depth of a random pitch LFO.
- CC5 is the portamento time: a note slides from the channel's last key in time / 4 updates (0x800e87ac). NRPN 98=23 sets that key.
- CC126 is mono mode (0 = off): a channel stays on its voice, and a note over a held one gets no new key on.
- CC4 of 64 and up puts the bend back to the centre at each note. CC30 is the song volume.
- CC15 inverts the right side of a voice (0x800e8260), which sounds wide. The tremolo writes the sides without it.
- CC1 and CC2 are depth and rate of a triangle all the channel's notes share; CC3 of 64 and up swaps them. Silent Hill's songs send CC1 alone, which does nothing.
- CC12 of 64 and up squares the volume. Without it the volume is linear.

## LFOs

The LFOs update on every 11th sequencer update (0x800e1728), so 52.5 times per second whatever the tempo. A note copies its channel's settings at key on, and both waves start at 0. Each LFO update waits out the delay, then adds the rate to an 8-bit phase. The wave is a triangle: 128 at phase 64, -128 at phase 192.

- Vibrato (0x800e7e74): triangle × depth × 16 / 1024, in 1/128 semitone. Depth 12 peaks at 0.19 semitone.
- Tremolo (0x800e7c04): triangle × depth × 128 / 256, added to both sides of the voice volume (0..0x3fff).
- Fade-in: the depth grows in equal steps over that many updates.
- Random pitch (0x800e7fb4): the next signed byte of the table at 0x80088268, × CC14 / 4.

## Silent Hill

The `SILENT` archive holds bare KDT1 songs, without an SDSQ block. Each starts on a sector and is followed by its VAB. The sector padding after a song holds a stale copy of its start, which the scanner skips.

Most songs set every channel volume to 0, because the game fades its layers in and out itself. Those songs play with all channels at 110, the level the other songs use.

## Relatives

`scripts/re/shared-code.ts` compares the driver with other executables, addresses masked out.

- Silent Hill (trade demo, `SILENT`): 39% of the driver's instructions match in runs of 16 or more. It is the same driver in another build.
- Metal Gear Solid (`MGS/MGS1.EXE`): no run matches. The random table is the same, though: 256 bytes here and in Silent Hill, and its first 129 bytes in MGS. So the drivers share that data but no code.
- Vandal Hearts 1 uses Sony's SEQ player.

## Open

- CC16 (pan by key) and the reverb delay and feedback NRPNs (98=17 to 19) are not played. No song on the two discs uses them.
- The Silent Hill findings come from its songs and the trade demo's driver. The Europe disc's own driver code has not been read.
- By ear, Silent Hill's Room reverb (Song 4) and Vandal Hearts 2's vibrato (Song 14) sound right. Slides, mono mode and CC15 have not been checked on their own.
