# Metal Gear Solid 2 voice and cutscenes (PS2, PAL)

Worked out from the data of the PAL disc (`SLES_503.83`, version 1.01), not from the game's code. The layout grew out of [Metal Gear Solid's](konami-mgs.md).

## `MGS2/VOX.DAT`

A chunk is [type u32 LE][size u32 LE][time u32 LE][0 u32], then its data; the size includes the 16-byte header. Times count 300 a second.
A clip starts on a 2048-byte sector and ends with chunk F0. Zeros fill the rest of its last sector.

| Type           | Contents                                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------- |
| 10             | Marker that names a stream which follows                                                              |
| 1, size 0x20   | Audio header, the first type 1 chunk (below)                                                          |
| 1              | SPU-ADPCM, 0x4000 bytes (the last chunk is shorter). Stereo swaps sides every 0x800 bytes, left first |
| 5              | Unknown, one every 6 ticks (50 a second) where checked; probably face animation                       |
| 10004 to 50004 | Subtitles: English, French, German, Italian, Spanish. A long clip has more of them later on           |
| 10006 to 50006 | Subtitles in the same layout. No clip has both 4 and 6; every codec clip has 6                        |
| F0             | End of the clip                                                                                       |

- Audio header, offsets from the chunk start: total audio bytes u32 BE at 16, 0x007F u16 BE at 20, sample rate u16 BE at 22, channels u8 at 24, codec u8 at 26 (0 here).
- The disc has 3411 clips, 9.0 hours, all at 44100 Hz: 3099 mono and 308 stereo, and 4 with no audio, which are not listed. Every clip's audio matches its header's total.
- The stereo layout was heard to be right on the clip at 0x7730800 (2026-12-24). In 238 stereo clips it is the size whose joins show no jump in level.

### Subtitles

After the chunk header: u32 length of the lines, then lines of [start u32][end u32][speaker u32][size u32] and NUL-terminated text, which can be empty. The speaker is the hash that `CODEC.DAT` uses. The size counts from the line's start. Lip data can follow the last line; its size field is 0.
The start and end times agree with the pauses in the clip at 0x7730800.

In the text, 80 7C breaks a line and 1F nn is an accented letter. The letters were read from words in the five languages (`ACCENTS` in `packages/formats/src/mgs2.ts`); 1F 6B is known from one word only.
80 23, 83 12, 83 13, 83 14 and 90 01 are marks whose meaning is unknown, and the player leaves them out.

In most codec clips the text is only a placeholder: "eng" in all five languages, sometimes mistyped ("english", "ng", "neg", "]"), and then empty lines. Their words are in `CODEC.DAT`; the times and speakers here are real.

## `MGS2/DEMO.DAT` and `MGS2/MOVIE.DAT`

The same chunks, audio header and subtitles as `VOX.DAT`. The subtitles have their words, and a speaker of 0 where checked.

_The Document of Metal Gear Solid 2_ (Program, Streaming System) says the same: one format since MGS1 for demos, voices and movies, split into files by use. It holds sound, MPEG2 video, compressed textures, polygon demo data, subtitle fonts and the codec's facial motion, and two streams can play at once. It gives 580 minutes of sound, 170 of demos and 60 of movies.

- `DEMO.DAT` has 147 clips: 57 are DPCM (codec 1), 75 are SPU-ADPCM (codec 0) and 15 have no audio. The audio lasts 2.65 hours. Type 2 chunks hold floats, probably animation and camera data.
- `MOVIE.DAT` has 139 clips: 111 are SPU-ADPCM, 0.8 hours, and 28 have no audio. Types E and F are the video.
- The rate field also takes the values 44056, 44111, 47952 and 48000. 44056 and 47952 are 44100 and 48000 slowed by 1000/1001, the ratio of NTSC video. Every clip's audio matches its header's total.

### DPCM (codec 1)

Stereo, one byte for each side in turn, left first. A byte adds a step to its side's level, which starts at 0:

- Bit 7 is the sign, bits 6 to 3 the mantissa m, bits 2 to 0 are 7 - e.
- The step is m when e is 0, else (m + 16) << (e - 1).

Levels are 12-bit; the player multiplies them by 16. This was worked out from the data. In all 57 clips the sums stay inside -2048 to 2047 without clipping, and in 55 both sides end on exactly 0 (the other two on 3, 6 and 0, 2). That the left side comes first was confirmed by ear: in the first clip a helicopter passes from right to left, as in the game (2026-12-24).

_The Document_ has no sound in its `DOCUMENT/DEMO.DAT`: none of the 135 clips has a type 1 chunk. Its sound is in `DOCUMENT/MOVIE.DAT`, `DOCUMENT/MOVIE2.DAT` and `MGS2/VOX.DAT`.

## `MGS2/CODEC.DAT`

463 scripts, each starting on 16 bytes with the same u32, 3BFA45E1 (as a Unix time, 20 November 2001). Then:

- u32, unknown.
- The procedures: [name u32][offset u32] pairs up to a zero pair. Offsets count from the end of the table. A name is a 24-bit hash under a language byte: 0 for shared code, then 1 to 5 in the order of the subtitle types. 4 and 5 are there for 80 clips only.
- The code. A procedure is 80, then a u32 length that counts itself and the block. All 195408 procedures end where the next one starts.
- The lines, from the next multiple of 4: [size u32][16 u32][text offset u32][end u32], then a u32 per line whose low 31 bits are its offset in the text.

A command is 60, a u16 length, the 24-bit hash of its name, its values, and 0. The hash is `h = rotl24(h, 5) + c`; "talk" gives 3B91EB, the subtitle command. Two commands matter here:

- 01E658, "vox", plays a clip: 0A and a u24, the clip's first sector in `VOX.DAT`. It holds the talk commands of that clip.
- 3B91EB, "talk": 06 and the hash of the speaker, and 0E with the u16 number of the line.

All 1673 clips played this way are real clip starts, and every line number is in range. The script has no times, but in 1671 of the 1673 clips it has as many lines as the clip, in every language, and the speakers agree in over 99 percent of them. So line n of the script goes with time n of the clip.

The speakers' names were read from the dialogue, and 13 of the 15 then matched the hash of a Japanese name in EUC-JP (`scripts/re/mgs2/names.ts`): スネーク is 28DCE6, 大佐 64B3F4, ピーター 1AEF2A (Stillman). The two that speak as Mr. X are オルガ (Olga, F642A0) and ミスターＸ (C7DCE3). 73ADED (Snake) and E65ABF (SEAL radio) are not matched.

Command 099515 lists 153 clips; what they are is unknown.

## `MGS2/STAGE.DAT`

XOR-encrypted, with a key that steps by `key = key * 0x02E90EDD + add` each u32. The scheme comes from [MGDecrypt](https://github.com/kellymoen/MGDecrypt); a probe confirmed it on this disc.

- The root table names 123 stages (`r_title`, `w00a`, `d001p01`). Each stage has a file table keyed by the hash of its name, the same hash as in `CODEC.DAT`.
- Entries 7E are zlib files with a key of their own. Six files from three stages were tried, and all inflate.
- 80 stages have a section 7F000010, not encrypted: the music. All 452 songs in them parse, and every track ends on FF. Grouping songs that share at least half their tracks gives 50 pieces; one is a one-note placeholder and five more have 2 to 5 notes, which leaves 44. Three have the levels FB, F9 and FA (`w00a`, `w11a` and `w42a` and their neighbours).

### Music: section 7F000010

Sector 0 lists the blocks by start sector: two wave banks, a block that is probably the effects, then the songs.

- Wave banks have the layout of MGS1's `.sw` ([konami-mgs.md](konami-mgs.md)). `r_title` has instruments 0 to 127, which the songs of the other two stages also use; the stage's own start at 128, and 256 to 343 are the same in `w00a` and `w11a`.
- Songs have the layout of MGS1's `.sm`, with 32 tracks (24 in the smaller songs) instead of 13. All tracks of all songs in the three stages end on FF.
- F8 to FC are new: [level, fade, x] for a track, before its first note. F8 is the level the song starts with. F9, FA, FB (and FC) are the levels for the game's other moods, with a fade time.
- Songs 0, 1 and 2 of `w00a` and `w11a` use the same notes and differ in F8. In `w11a` song 1 starts with the F9 levels and song 2 with the FA levels. Tracks at level 0 wait in an endless loop of rests.

_The Document of Metal Gear Solid 2_ (PAL, `DOCUMENT/STAGE.DAT`) has a music player with five patterns per piece, and its code names them. Offsets are in the second file of stage `m_menu`, which loads at 0x1F5D80. The table at 0x2968 holds the hashes of `sneaking`, `detect`, `alert`, `evasion` and `caution`, in the order of the player's states 0 to 4. Each state starts a song (0x5C7C8 to 0x5CC88); the codes count from 1, the songs here from 0:

- Sneaking: song 4 (code 01000005), then FF000101. It differs from piece to piece.
- Detect: song 0 (01000001), then FF000104, the FB levels.
- Alert: song 1 (01000002), then FF000102, the F9 levels.
- Evasion: song 2 (01000003), then FF000103, the FA levels.
- Caution: song 3 (01000004), with no level command. It is a separate piece, shared by all stages with the same alert music.

Songs 0 to 2 use the same notes and differ in F8, so each can start in its own pattern. The player also moves between the three without a new song, by sending only the level command. From Detect to Alert it plays effect 42 as well (0x5C998).

The code does not show which level each command selects; that is read from the songs. F8 equals FB in song 0, F9 in song 1 and FA in song 2, on every track with levels, in `w00a`, `w11a` and 18 of the menu's 33 sets (`scripts/re/mgs2/moods.ts`). Sets 26 and 27 agree too, but their F9 and FB are equal.

FC fades the FB group to 0 and raises one short track in `w00a`. The player sends no command for it, so its use is unknown. FF000101 is probably F8.

**Unverified**: the overall pitch and tempo (MGS1's are used, but the PS2 sound chip runs at 48000 Hz), the drum base, the reverb, and F1, DA, DB, E6 and FE, which are skipped.

### Scripts: GCL

_The Document of Metal Gear Solid 2_ describes the script language, GCL (Game Command Language), under Program, Script Language: six pictures in the second file of `pg_menu` (0x560D80 to 0x60D380). Its example:

```
chara DOOR Door1 \
      -kms std_door \
      -position 9325,0,-5050 \
      -rotate 0,2048,0

trap DoorA1_Area SNAKE \
      -mask ENTER \
      -exec {
            mesg DOOR DoorA1 open
      }
```

`chara` starts a program ("part") and names it, `trap` runs a block when someone enters or leaves an area, and `mesg` sends an order to a running part. The disc shows a yen sign for the backslash. The picture says Door1 and the text DoorA1.

`scripts/re/mgs2/gcl.ts` prints a compiled script as text. It reads all 339,793 blocks of the 442 stages on that disc that have a script (entry 06180720). The layout:

- A u32 stamp, then [name, offset] pairs of u32 to a zero pair. Then a text section and the procedures, each with its u32 size first, and then the main block. The offsets count from the start of the procedures.
- A command is 6x, a length, the hash of its word, the offset of its options, its values, and 0. A length under 13 is in the low half of the first byte; D has it in the next byte, E in the next two.
- An option is 5x and one letter, so `-mask` is stored as m and `-exec` as e. A block is 8x, a call to a procedure 7x.
- An expression is 3x, in reverse Polish order, and ends with A0. The operators follow the order of the first game; ==, != and = are confirmed by use.
- Values: 01 s16, 02 u8, 06 a hashed name, 07 a string with its length, 08 a hashed name of another kind (unverified), 09 a 32-bit number, 0A a clip, 0D and 0E text and lines (unverified), 1x a variable, 2x an array, 4x an argument (4F has its number in the next byte), and C0 up for -1 up.

Names are often Japanese, in EUC-JP: the trap's SNAKE is スネーク (28DCE6) and its ENTER is 入る (670D6B). A mask can also be いる (is inside), and ？ (0014C9) seems to take anything. The developers' `print` lines are still there, and hashing their words names 764 hashes, where chance gives about 3.

The Program pages of the same menu say how the game was made: the source is C with some inline assembler, kept in CVS and compiled on Linux, 2600 files and over 1.15 million lines. That fits the EUC-JP strings.

Music and sound in the scripts:

- `command` F2EEDC with `-c` and a sound code, or `mesg` to the part 9B5B7F, which is a サウンドマネージャー (sound manager, C88AFA). A few stages also have a ＢＧＭマネージャー (70A68A, part 4D5895).
- The `print` lines give the names of codes: 01000001 is SNG_PLAY_01, and FF000101 to FF000103 are SD_AUTO_FADER1 to SD_AUTO_FADER3. 01FFFFFD is printed as ＳＥ停止 (stop the effects).
- Under water, `w11b` sends 01FFFF20 and FADER2; above it, 01FFFF21 and FADER1.
- No script on that disc sends FF000104 (Detect), so that change probably comes from the program, not from GCL. The scripts send the others only at set places, such as the traps FADE_IN_1 to FADE_IN_3 in `w01e`.
- The name behind F2EEDC is unknown.

## In the player (`packages/scan/src/mgs2-voice.ts`)

Open `VOX.DAT` and `CODEC.DAT` together, straight from the disc. The scan reads all 1.2 GB, because long clips have subtitles far into the file.
Clips are grouped by who is on the call, leaving out Raiden and Snake unless they are alone. A contact heard in one clip only is under "Other calls". Clips no call plays come last. A call shows the script's words at the clip's times. The two clips whose line counts differ (sectors 118212 and 320504) show them without times.
With `VOX.DAT` alone, clips are in file order. So are `DEMO.DAT` and `MOVIE.DAT`, which are listed under Cutscenes; a clip is named by its first line. Clips with no audio are left out.

## Not done

- Pictures: the video in `MOVIE.DAT`, and the scenes of `DEMO.DAT`, which the game draws itself.
- Codec frequencies, and which part of the game a script belongs to, were not found in `CODEC.DAT`.
- 1734 clips are in no codec call: guards, spoken menus and others. Their scripts may be in `STAGE.DAT`.
- `STAGE.DAT`, and so the music, is not read by the player yet; a probe renders songs from it. `MODULES/MODULE.IPK` looks scrambled or packed too.
- PS2 disc images are not supported.
