# Metal Gear Solid stream audio (PAL)

Worked out from the PAL discs (`SLES_013.70` on disc 1) with the scripts in `scripts/re/mgs`. The game code was not read.

## Movies: `MGS/ZMOVIE.STR`

- Sector 0 is a table: a u32 count (4 on each disc), then a u32 id and a u32 sector offset in the file for each movie.
- A movie starts with a 0x0160/0x0001 header sector (the last movie of disc 2 has none), then STR video frames (0x0160/0x8001) with an XA sector every 8 sectors.
- All movies use file 1, channel 1, and no sector has the end-of-file flag. The scan ends a stream where the video frames count from 1 again (`packages/scan/src/xa-scan.ts`).

## Voice and cutscene audio: `MGS/VOX.DAT` and `MGS/DEMO.DAT`

`VOX.DAT` holds the codec calls; `DEMO.DAT` holds the in-engine cutscenes. Both are Form 1 data sectors that hold a chunk stream, not XA.
A chunk is [type u8][size u24 LE]; the size includes the 4-byte header. A clip starts on a sector boundary and ends with chunk F0. Zeros fill the rest of its last sector.

| Type | Size    | Contents                                                                                                         |
| ---- | ------- | ---------------------------------------------------------------------------------------------------------------- |
| 10   | 8       | Marker; its u32 names the chunks after it: 1 audio, 3 subtitles, 5 animation                                     |
| 02   | 20      | Audio header: total audio bytes (u32 BE), 0x3FFF (u16 BE, volume?), SPU pitch (u16 BE), channels (u8), 1 (u8)    |
| 04   | 8       | Unknown (u32 1), before the subtitles                                                                            |
| 03   | varies  | Subtitles with timing (not decoded)                                                                              |
| 05   | 416–580 | `DEMO.DAT` only: one per animation frame, numbered; about 5.5 per audio chunk                                    |
| 01   | 8196    | 8192 bytes of SPU-ADPCM (the last chunk of a clip is shorter). Stereo clips put 4096 bytes left, then 4096 right |
| F0   | 4       | End of the clip                                                                                                  |

- Pitch 0x0800 is 22050 Hz, 0x0C00 is 33075 Hz, 0x1000 is 44100 Hz. Every ADPCM block has flag 2 (repeat) and none has the end flag.
- Disc 1: `VOX.DAT` has 1107 clips (3.8 hours): 1072 mono at 22050 Hz, 32 stereo at 33075 Hz, and 3 others. 753 are shorter than 10 s.
- Disc 1: `DEMO.DAT` has 79 clips (1.4 hours): 76 stereo and 3 mono, all at 33075 Hz.
- Checks: at 22050 Hz the first call has a median voice pitch of 118 Hz. At 33075 Hz the first cutscene's audio chunks keep time with 25 animation frames a second (PAL). Both were confirmed by ear.

## Not done

- The player does not list these clips yet. Open question: keep the XA list's 10 s minimum for the calls (about 350 of 1107)?
- The subtitle layout, disc 2's counts and the NTSC releases were not checked.
