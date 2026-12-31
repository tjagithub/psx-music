# Silent Hill 2 sound (Konami KCET, PS2)

Silent Hill 2 keeps its music, effects and streams in `IOP/SOUND/SOUND.DAT`. Its driver, `IOP/SOUND/SOUNDCD.IRX`, is the PS1 one of [Vandal Hearts 2 and Silent Hill](konami-vh2.md) moved to the PS2, with Sony's PS2 banks in place of the VAB. Offsets below are from the _Director's Cut_ (Europe, `SLES_511.56`); those of the driver are in its `.text`, at 0xA0 in the file.

## SOUND.DAT

Everything starts on a 2048-byte sector.

- 82 pairs of a bank and an `SdDt` block with what plays on it. Pairs 0 to 29 are effects, 30 to 81 one music song each.
- From 0x1AF8800: 122 streams.

Four banks are copies of another one, and the effect banks repeat each other's songs. The player lists each once: 78 banks, 52 songs (ids 50000 to 50022 and 50100 to 50128) and 15 effect sequences (ids below 50000).

### SdDt

| Offset | Content                          |
| ------ | -------------------------------- |
| 0x00   | `SdDt`, u32 8                    |
| 0x08   | `sdtr`, u32 size of the entries  |
| 0x10   | entries, each padded to 16 bytes |

An entry is [type, 4 letters] [size u32] [id u32] [0 u32], and the next one is at (size + 8), rounded up to 16. The driver walks them at 0x12E14.

| Type   | Content                                                              |
| ------ | -------------------------------------------------------------------- |
| `tmid` | +0x10 volume of the song (0x12DAC), +0x20 a KDT1 song                |
| `tvag` | An effect: +0x10 program, +0x11 key, +0x12 volume. It plays one note |

### Bank (HD and BD)

The names are those of VGMTrans `SonyPS2InstrSet` (zlib). The header starts with `IECSsreV`; the samples (BD) follow it.

| Offset | Content                                                     |
| ------ | ----------------------------------------------------------- |
| 0x1C   | u32 header size, u32 body size                              |
| 0x24   | u32 offsets of the programs, sample sets, samples, VAG info |

Each of those chunks has its highest index at +12 and u32 offsets from +16, from the start of the chunk; 0xFFFFFFFF is an empty entry.

- **Program**: +0 u32 offset of its splits, +4 their count, +5 their size (20), +6 volume, +7 pan, +8 transpose, +9 detune.
- **Split**: +0 u16 sample set, +2 lowest key, +4 highest key, +6 and +8 u16 bend range down and up (128 is a semitone), +16 volume, +17 pan, +18 transpose, +19 detune.
- **Sample set**: +0 velocity curve, +1 and +2 velocity range, +3 count, then u16 sample indexes. Stereo sounds have two samples, one for each side.
- **Sample**: +0 u16 VAG, +11 base note, +12 detune (1/128 semitone), +13 pan, +15 priority, +16 volume, +18 and +20 the two ADSR registers, +41 flags: 0x10 core 0, 0x20 core 1, 4 reverb.
- **VAG info**: +0 u32 offset in the body, +4 u16 sample rate, +6 loop.

### Streams

A sector starts with `Svag`, u32 size, u32 rate, u32 channels, u32 interleave. The SPU-ADPCM data starts in the next sector, and the next stream follows it. All 122 are stereo with 0x8000 bytes per channel in turn; the last round is split in two halves. They last 111 minutes. 121 are 44100 Hz and one is 32050 Hz.

No stream has loop flags, so each plays once here. Whether the game repeats some is unknown.

## The driver

What differs from the PS1 driver:

- It runs every 1950 µs, 512.82 times a second (0x79E). The LFOs run on every 11th update (0x8604).
- Command 71 sets the tempo step to param * 2 + 10, at most 255 (0x9C0C).
- Commands 76 and 77 set the step to param and to param + 128 (0x9CDC, 0x9D94). Nearly all songs use these.
- Music plays on SPU2 core 0 with reverb 4 (Studio C) at depth 0x2800, and effects on core 1 with reverb 2 (Studio A) at depth 0x1400 (0x158 to 0x1D8). Song 50002 picks its own: type 2, depth 0x3C00.

The rest of the PS1 rules hold: volume, pan, bend, envelopes and loops.

## In the player

Parsers: `packages/formats/src/sony-hd.ts` and `sddt.ts`, and the PS2 build in `kdt.ts`. Scanning: `packages/scan/src/finders/sh2.ts` and `svag-scan.ts`.

Not verified, or different:

- Songs that only have volume 0 get 110, as in Silent Hill: the game must set it, and its value was not looked up.
- If the game's program changes the reverb by area is unknown. The player uses what the driver sets at the start.
- Velocity curves of sample sets, and the LFO fields of programs, are not read.
- CC17, CC18 and CC31 do something in the driver (0x6620 for CC31) that the player leaves out.
- The disc has no titles. Songs have their id and streams their place in the file. `SLES_511.56` lists area files (`data/sound/snd_data/*.sdb`, from 0x2FAA30), but nothing found links them to banks.
- Envelopes and reverb run at the SPU2's 48000 Hz here too, but SoundFont exports and the envelope drawings use 44100 Hz (8.8% slow).
