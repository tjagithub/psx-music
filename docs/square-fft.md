# Final Fantasy Tactics (smds and dwds)

Final Fantasy Tactics keeps its songs in `SOUND/MUSIC_*.SMD` ("smds") and their instruments in `SOUND/WAVESET.WD` ("dwds"). The parser began as a port of VGMTrans. The rest comes from a disassembly of the driver in `SCUS_942.21` (text at 0x80010000), checked against the 100 songs of the USA disc.

- Opcode table: 0x80028b0c, one handler for each opcode from 0x80
- Parser: `packages/formats/src/fft.ts`, `fft-track.ts` and `fft-mod.ts`. LFOs: `src/player/fft-lfo.ts`
- Probes: `scripts/re/fft/` (`extract.ts`, `tables.ts`, `ops.ts`, `check.ts`)

## Song header

| Offset | Field                                                     |
| ------ | --------------------------------------------------------- |
| 0x08   | u16 size                                                  |
| 0x14   | track count                                               |
| 0x16   | u16 sample set id                                         |
| 0x18   | u16, copied to the sequence; no reader found, so not used |
| 0x1a   | libspu reverb mode (4 in every song)                      |
| 0x1b   | reverb depth, the high byte of the register               |
| 0x1e   | u16 title, then u16 end of title and u16 track offsets    |

## One tick

There are 48 ticks to a quarter note. Each tick runs, in this order: volume and pan slides, events and notes, LFOs, then the register write. LFOs therefore follow the tempo.

Each track owns one voice, so a new note cuts the old one. The driver keys a note off one tick before its length ends, unless a tie (0x81) follows. If another note follows directly, it first sets the release rate to 6.

## Instruments

Each dwds entry has 16 bytes: u32 start, u16 loop offset, s16 tune in 1/256 semitone, attack, decay, sustain and release rates, sustain level, then the attack, sustain and release modes. Modes are libspu's numbers: 1 and 5 rise, 3 and 7 fall, and 5 and 7 are exponential. Most instruments have a linear sustain fall (3), and 70 have a linear release.

An instrument change (0xac) reloads the whole envelope.

## Opcodes

| Opcode     | Arguments            | Effect                                                         |
| ---------- | -------------------- | -------------------------------------------------------------- |
| 97         | beats, note          | time signature; makes no sound                                 |
| ba, bb     |                      | reverb on, off; a track starts with it off                     |
| c0         |                      | reload the instrument's envelope                               |
| c2–c6      | value                | attack, decay, sustain, release rate, sustain level            |
| c7         | decay, sustain level | both                                                           |
| c8–ca      | mode                 | attack, sustain, release mode                                  |
| d0, d1, d2 | signed               | detune: set in 1/8 semitone, move by 1/8, move by 1/32         |
| d8         | period, depth, delay | vibrato                                                        |
| d7         | n                    | fade the vibrato in over n + 1 ticks (VGMTrans calls it depth) |
| da, db     |                      | vibrato on, off                                                |
| e4, e3     | as d8, d7            | tremolo and its fade-in                                        |
| e6, e7     |                      | tremolo on, off                                                |

- **Vibrato** is a triangle around the note. Its peak is depth² / 4 in 1/256 semitone, so depth 7 is about 5 cents. A quarter of the cycle takes one period.
- **Tremolo** goes from the set volume down by the depth and back, each way in one period.
- Both restart at each key on. The delay is in ticks.

## Volume and pan

Volume and velocity multiply linearly. Tremolo adds to the volume before that. At centre each side gets 0.71; a side reaches 1 when hard over, and the other falls to 0 on a straight line.

## Checked against the running game

Two DuckStation save states of `MUSIC_58` (about 0:14 and 0:44), taken from a test disc with that song in place of others, agree with the player on all 18 voices: pitch within 1, envelope registers, envelope phase, level within 1% of full scale, and pan. The reverb is mode 4 at depth 0x5000 on every song voice. Its work area is as loud as ours to within 1 dB, but the two waveforms do not line up exactly; the cause is not known.

## Open

- 0x9c (3 arguments, 5 times in one song) is skipped. It calls 0x80012664, perhaps a sound effect.
- Seven instruments have loop offset 0 in the table but a loop flag at byte 48. The player follows the flag.
- The song volume that the game asks for is unknown. In two save states of `MUSIC_58` every voice was at 0.969 of ours (-0.27 dB).
- By ear, `MUSIC_58` sounds the same as the game, and `MUSIC_67` and `MUSIC_07` sound right.
