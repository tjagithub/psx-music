# King's Field IV sound (Sony modmidi and modhsyn, PS2)

King's Field IV (_King's Field: The Ancient City_) plays its music with Sony's own PS2 sequencer and synthesizer. Offsets below are from the USA disc (`SLUS_203.18`). Those of `MODHSYN.IRX` and `FSIOPSND.IRX` are in their `.text`.

## KF4.DAT

`DATA/KF4.DAT` holds nearly every file. It starts with a row of 0x40 bytes that has the file count at +4 (2001), then one row per file:

| Offset | Content                                |
| ------ | -------------------------------------- |
| 0x00   | Name, such as `snd/bgm000.hd`          |
| 0x34   | u32 size, u32 size with padding        |
| 0x3C   | u32 offset from the start of `KF4.DAT` |

Sounds are in `snd/`, as a `.hd` header and its `.bd` samples: 22 `bgm`, 5 `map`, 34 `mg`, 65 `sw`, `se_com` and `sfx_com`. Only the `bgm` sets have a song (`.sq`), and each plays with the bank of its own name.

- `bgm000` and `bgm001` are equal, so the player lists them once.
- `bgm018` is silence: it is `bgm015` with the volume of all seven programs at 0. The player leaves it out.

The layout of HD and BD is in [konami-sh2.md](konami-sh2.md#bank-hd-and-bd). In these banks the velocity curves and LFO flags are always 0, and the bend range is always 12 semitones.

## Songs (SQ)

| Offset | Content                                          |
| ------ | ------------------------------------------------ |
| 0x00   | `IECSsreV`, the version                          |
| 0x10   | `IECSuqeS`, with the u32 size of the file at +12 |
| 0x24   | u32 offset of the MIDI chunk                     |

The chunk is `IECSidiM`: u32 size at +8, highest song index at +12, and u32 song offsets from +16. A song is a u32 offset to its events (6), u16 ticks per beat (480 or 768), then the events.

Events are MIDI with running status and two changes:

- If the last data byte of an event has its top bit set, the next event has no delta time: it happens at once.
- A note off has a key but no velocity.

A song has no loop points. `FSIOPSND.IRX` starts it again from the beginning when it ends (0x28C).

## Volume, pan and pitch

From `MODHSYN.IRX`:

- Volume is linear. 0x3904 multiplies those of the program, split and sample by the velocity, and divides by 2^14. 0x44F0 multiplies by CC7 and expression, and divides by 2^14. 0x434C multiplies by the port volume, divides by 256, applies the pan and stops at 0x3FFF. At their highest these give 0.958 of 0x3FFF, which is the gain of the songs here.
- The port volume follows the music volume in the game's options (0x19F0F8 and 0x19C7D0 in the executable). It is 0xFF at the default.
- Pitch bend is the split's range times the bend, divided by 2^13, in 1/128 semitones (0x42F8).

Two save states confirm this, with songs 0 and 2 playing. For all 48 voices of SPU2 core 0, a note of the song has the same sample, pitch and envelope. The volumes differ by less than 0.2 dB, except for some notes far from the centre: up to 0.4 dB in song 0 and 0.6 dB in song 2, as the pan is rounded differently.

The master volume of core 0 is 0x3FFF, the highest, in both states. Song 7 goes over full scale here for 719 samples in its first two minutes, so it should in the game too; no recording of the game confirms this yet.

## Reverb

`snd/rev_para.dat` has 192 entries of 16 bytes: u32 reverb mode, then three pairs of u16. The pair at +12 is the depth for the left and right sides; it equals the effect volume of core 0 in both save states. The entry of a song is the one with its number.

Modes are Sony's: 5 is Hall, 6 Space Echo, 7 Echo, 8 Delay, 9 Half Echo (Pipe). The save states show Hall's registers for song 0 (mode 5) and Space Echo's for song 2 (mode 6). All 24 voices feed the reverb in both.

Envelopes and reverb run at the SPU2's 48000 Hz. The player does the same for these songs, then resamples to 44100 Hz.

## Title music

`TITLE.ADS` is a stream: `SShd`, u32 header size, u32 coding (1 is 16-bit PCM, 0x10 is SPU-ADPCM), u32 rate, u32 channels, u32 interleave, then `SSbd` and u32 size at 0x20, and the sound from 0x28. This one is PCM, 48000 Hz, stereo, 60 seconds.

## In the player

Parsers: `packages/formats/src/sony-sq.ts` and `sony-hd.ts`. Scanning: `packages/scan/src/finders/kf4.ts` and `ads-scan.ts`.

Not verified, or different:

- Songs 19 to 21 play on core 1. That they use reverb entries 19 to 21 is a guess.
- The meaning of the pair at +4 in `rev_para.dat` is unknown.
- Songs 9 and 13 have a few notes (1.2% and 4%) that their banks have no sample for. They stay silent here.
- Whether the title music repeats is unknown; it plays once here.
- The disc has no titles, and which area plays which song was not looked up.
- SoundFont exports and the envelope drawings still use the PS1's 44100 Hz, so their envelopes are 8.8% slow.
