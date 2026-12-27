# EXST streams (Hungry Ghosts, PS2)

Worked out from the Japanese disc: the data and the executable, `SCPS_150.46`. File offset = address - 0xFF800. The game has no sequenced music; it is streamed SPU-ADPCM in `STREAM/STREAM.DAT`. See [Sequences](#sequences).
`bun scripts/re/hungry-ghosts/streams.ts DISC [OUT_DIR ID...]` lists the streams and writes WAV files.

## Headers

`DATA/PACK.DAT` starts with 273 folders of 2048 bytes. In a folder, the u32 at 4 is the number of entries. Entries start at 0x40: [offset in the file u32][size u32][type u32][0 u32].

The headers are the entry of type 0xC in the second folder: file offset 0x29B700, 0x21A20 bytes, 1148 headers of 120 bytes. Header 0 is blank.

| Offset | Contents                                                  |
| ------ | --------------------------------------------------------- |
| 0      | `EXST`                                                    |
| 6      | Channels u16: 2 or 4                                      |
| 8      | Sample rate u32: mostly 26460 for voice, 35280 for music  |
| 0xC    | 1 if it loops                                             |
| 0x10   | Loop start, in sectors                                    |
| 0x14   | End, in sectors; 1 more than the size if it does not loop |
| 0x18   | Level of 8 channels on the left, u32 each, usually 0x1FFF |
| 0x38   | The same on the right                                     |
| 0x58   | A flag for each channel, set only for the first of four   |

## Table

The executable has a row for each stream at file offset 0x282460, in the same order: [start sector u32][start byte u32][size u32][volume f32, always 1][type u32]. The code at 0x1561F0 reads both with one number.

A sector of 2048 bytes holds each channel in turn: 0x400 bytes each for stereo, 0x200 for four channels. The step is set at 0x2A7CC0, and the likeness of the two sides confirms it.

## What the streams are

The type is the game's. The names are ours, from how the streams are made, and nobody has checked them against the game.

| Listed as                | Streams                  | Why                                                                  |
| ------------------------ | ------------------------ | -------------------------------------------------------------------- |
| Music                    | 1071, 1072, 1074 to 1092 | Type 1, loops                                                        |
| Music                    | 1056                     | Type 0, plays once, 501 s; its spectrogram shows music throughout    |
| Scenes that end in music | 1057 to 1070             | Type 0, each with its own start, then a loop of exactly 1318 sectors |
| Short pieces             | 1073, 1093 to 1113       | Type 1, play once, 7 to 18 s                                         |
| Ambience                 | 1114 to 1147             | 60 s loops with levels of their own; type 2 has four channels        |
| Voice                    | 1 to 1055                | Type 0, play once. Some are scenes with music in them                |

## Subtitles

PACK.DAT entries of type 0x4B, 0x97 and 0x1FB are tables of subtitle scripts: [count u32][data offset u32][script offset u32 each]. A script is u32 commands up to a 0: the low 4 bits are the command, the rest its value.

| Command | Meaning                                                              |
| ------- | -------------------------------------------------------------------- |
| 7       | The stream to play: a u32 at this offset in the data                 |
| 1       | Text at this offset in the data: [width in pixels u32][Shift-JIS, 0] |
| 2       | New line                                                             |
| 5       | Clear                                                                |
| 6       | Wait, in 1/240 s                                                     |
| 3, 11   | Not needed for the lines; 3 looks like a colour (unverified)         |

- 441 of the 1055 voice streams are named: 40, 41, 80, 195, 196, 446, 539, 581 to 616, 627, 629, 630 and 633 to 1027. Three of them have no lines.
- The wait unit is measured: over the 441, stream length less total waits is 5.9 s at the median, and files end in about 6 s of silence. The waits fall on the pauses in the speech.
- Areas repeat the scripts, and 8 streams differ in wording or timing between them. The scanner keeps the one with most lines.
- Other tables of this shape hold menus, items, books and thoughts, and name no stream. No text was found for the other 614 voice streams.

## Sequences

- No `SSsq`, `SCEISequ`, `IECSsreV`, `IECSuqeS` or `MThd` is in the executable, PACK.DAT or DUMMY.DAT. The one `SSsq` in STREAM.DAT is at an odd offset inside audio.
- PACK.DAT has 110 `SShd` banks. All have 0xFFFFFFFF as the program table offset, which marks a sound-effect bank in [the Sony driver](sony-sss-driver.md).
- The executable has debug text for a "Bgm Play Module". That is the library's, and is no sign of music data.

## Playback

- A loop plays twice, then fades for 8 s. The decoder's state runs on across the loop, as on the hardware.
- 0x1FFF is played as full level. It is half of the SPU2's maximum, so streams are 6 dB louder than the raw register value.
- The game moves the levels of four-channel ambience with a position (0x157C00). The player uses the levels for position 0: 20, 100, 100 and 30%. One of them (1138) clips for a moment.

## To check by ear

These move to [ear-checks.md](ear-checks.md) when its open changes are merged.

- Music 4 (stream 1074): clean stereo at the right pitch, and no click where the loop joins, about 2:10 in.
- Music 1, Scene 1 and Short piece 4: the names fit.
- Ambience 25 (stream 1138): the balance of the four channels against the game, and the loop join at 1:04.

## Unverified

- Four-channel headers end at sector 1769, but the streams have 1772. The player loops at 1772, twice the stereo streams' 886.
- The flags at 0x58 may be reverb. They are 0 in every stereo stream and 1 for the first channel of the 15 four-channel ones (1133 to 1147), so at most those play too dry. Voices have reverb in the recording, by ear and by level: after the last word, nearly all of the 1031 at 26460 Hz fall in a straight line in dB, at a median 2.4 s for 60 dB.
- The code was not checked for reverb that it sets without the header.
