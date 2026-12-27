# Metal Gear Solid 2 voice, cutscenes and music (PS2)

Worked out from the data of the PAL disc (`SLES_503.83`, version 1.01), not from the game's code, except the sound driver (`iop_main.irx` of _Substance_, `SLUS_205.54`). The layout grew out of [Metal Gear Solid's](konami-mgs.md).

_Substance_ is a dual-layer DVD: the second layer is an ISO volume of its own, whose descriptor is at the sector given by the first volume's size. Its files count sectors from 16 before that. `listIso` reads both.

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

The entry's value is the size of the music, which ends the stage. It is one or more packs, each starting on a sector and ending at the sector after its last track. A pack's sector 0 has [start sector, file number] pairs: its own wave bank, a shared bank, the effects, the songs.

- Wave banks have the layout of MGS1's `.sw` ([konami-mgs.md](konami-mgs.md)). A stage's own instruments start at 128, and the shared bank's at 256; no song uses the shared ones.
- Instruments 0 to 127 come from a common bank, in packs whose songs are only stubs. The title, the Tanker and the Plant each have one. Stages `a0x` and `w0x` use the Tanker's, `a1x` to `a6x` and `w1x` to `w6x` the Plant's; this fits the instruments used in every stage of _Substance_ and _The Document_. For other stages the player goes by the instruments the songs use.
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

### Sound driver: `iop_main.irx`

Module 7 of `MODULES/MODULE.IPK`. Each module there is a 16-byte header (its size first) and the data, XORed as u32 with a key that starts at 7E8A6B4C and grows by A84E6B2E (`PLD.IRX`). Addresses below are in the module's text; the file offset is 0x90 more. The command table is at file offset 0x1A960, from command 80.

- The player runs 200 times a second: a 2500 us timer (0x820), and the thread calls it on every second wake (0xF840). A tick passes when the added tempo reaches 100 (0x3420).
- A pitch of 1000 is 48000 Hz, the SPU2's rate, and the tuning byte is unsigned (0xAE44, 0xBBE8).
- Notes from 48 are drums: instrument 200 + (note - 48) at note 24 (0x3C7C, 0xBE10). Instrument 200 is the first entry of a common bank whose sample address goes down (0x17F4), entry 128 of the Tanker's. Only Tanker stages play drum notes.
- The pan table is at 0x1AB84: 41 levels up to 3FFF, with 2FFF at centre. The volume is `(level * velocity + 80) >> 8` (0x57AC, 0xB444).
- F8 to FC hold eight level points in all. For F8 [level, fade, mode] in mode 1 (0x58C4), number k of the commands FF000101 to FF000108 picks point k, and the fade takes 0.05 s for each unit. Until then the F8 level applies.
- E6 [a] is portamento: each note starts at the last pitch, and each update goes a/256 of the way that is left (0x4A6C). It replaces E5, and E4 waits for it to be off (0x4F7C).
- DC [a, b] starts the instrument's sample `a * 1000 + b * 10` (hex) bytes in. F1 [attack, sustain, release] picks the envelope's curves.
- DA [a, b] waits for a signal from the game. Songs only use DA 255, 48. DB, E4 on its own, F0, F4, F5 and FE change nothing in a song.
- F6 and F7 turn a track's reverb on and off (0x7F70, 0x80F4). The reverb is libsd's mode 5, hall, at a volume of 2000 (0xF904).
- E1 to E3, the vibrato and random pitch, work as in MGS1 (0x7158, 0x7334, 0x73A4).

**Unverified**: that songs start without reverb; when the game uses which pack of a stage. By ear: the speed, the pitch and the drums.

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

The Tanker's rooms, from the `load` commands, floor heights and `print` lines of the scripts in _Substance_ (`MGS2/STAGE.DAT`, entry 06180720 of each stage):

| Stage  | Place                                    | Leads to                      |
| ------ | ---------------------------------------- | ----------------------------- |
| `w00a` | deck, at the start                       | `w01a`, `w01b`                |
| `w01a` | 1st floor                                | `w00a`, `w01f`                |
| `w01f` | 2nd floor to B1                          | `w01a`, `w01b`, `w02a`        |
| `w01b` | 2nd floor                                | `w00a`, `w01c`, `w01f`        |
| `w01c` | 3rd floor                                | `w01b`, `w01d`                |
| `w01d` | 4th floor, with the mess hall (四階食堂) | `w01c`, `w01e`                |
| `w01e` | wheelhouse (操舵室)                      | `w01d`, then `w00b` or `w00c` |

- `w01e` picks the deck outside by story progress (variable 060000, procedure 6AC610): below 25 it prints オルガ戦へ (to the Olga fight) and goes to `w00b` through `d05t`, else オルガ戦後 (after the Olga fight) and `w00c`. The other `w01` stages are places, not versions of one another: no `load` picks between them by progress.
- The names in the list (`PLACES` in `packages/scan/src/mgs2-names.ts`) follow this map, worded like the guards' radio calls in `VOX.DAT`: "Deck-A, crew's quarters", "the dining hall on Deck-D". "Olga fight", "Bridge", "Long corridor" (長廊下) and "Hold" (船倉) are our wording. Hold 3 is not numbered in the script.
- The Plant's `load` commands make a ring: `w12` to `w23` and back to `w12`, struts on the even numbers and connecting bridges on the odd ones. `w14a` has the lockers of 変電室 (transformer room), which the radio calls put in Strut B, so `w12` is Strut A and `w22` Strut F. `w18a` also leads to `w25a`, the way to Shell 2.
- `w24` is the Shell 1 Core: `w24c` names its B1 hall, and `w24d` has the parrot and the door to Arsenal Gear. `w25c` names struts K and L, `w28a` strut L (エマＬ脚). `w31c` has Emma's room, which the codec puts on B1 of the Shell 2 Core. `w32a` holds the Vamp sniping scenes and leads to `w20a`.
- **Unverified**: "Strut A, bottom" (`w11`), "Federal Hall" (`w61a`), "Arsenal Gear" for all of `w41` to `w51`, and the floors of `w24a`, `w31a` and `w31d`. The scripts do not name them.
- `w00b` starts song 0 itself (01000001), so that is the music of the Olga fight. `w01e` starts song 4 (01000005) on entry, except at progress 21.

## In the player (`packages/scan/src/mgs2-voice.ts`)

Open `VOX.DAT` and `CODEC.DAT` together, straight from the disc. The scan reads all 1.2 GB, because long clips have subtitles far into the file.
Clips are grouped by who is on the call, leaving out Raiden and Snake unless they are alone. A contact heard in one clip only is under "Other calls". Clips no call plays come last. A call shows the script's words at the clip's times. The two clips whose line counts differ (sectors 118212 and 320504) show them without times.
With `VOX.DAT` alone, clips are in file order. So are `DEMO.DAT` and `MOVIE.DAT`, which are listed under Cutscenes; a clip is named by its first line. Clips with no audio are left out.

Music comes from `STAGE.DAT` and `STAGE2.DAT` (`packages/scan/src/finders/mgs2.ts`), listed by stage. A song used by several stages is loaded once.

- Songs 0 to 3 are an alert set that many stages share, so each set is a group of its own: Tanker, Plant or Arsenal Gear. A stage lists its own songs only, and has buttons for them and for its alert set.
- The list has a heading per part of the game, by stage name: Tanker (`w00` to `w04`), Plant (`w11` and later), VR Missions (`vs`, `wp`, `sp`, `st`, `tr`, `a`) and Snake Tales (`tales`, `t`). The scripts of `mselect` and `tales` in `STAGE2.DAT` list the last two parts' stages.
- VR Missions and Snake Tales use the story's stages and music again. Only what is new is listed under them: for Snake Tales, the four songs of `tales`. Both menus list many `a` stages; their new songs are under VR Missions because only `mselect` lists `a02b`, `a24f`, `a24g` and `a41b`, which play one of them. **Unverified** for `a03a`, which both list.
- A stage's own songs, from song 4, are "Stage music" or "Ambience": wind, rain and other loops of the place. Both are our names; The Document calls song 4 Sneaking. Songs that repeat the alert set are not listed again.
- Soundtrack titles are in `TITLES` (`packages/scan/src/mgs2-names.ts`); no title is on either disc. All were given by ear, 2026-12-26. The soundtrack joins some songs in one track: Alert, Evasion and Caution of a set, and three songs of `n_title` (VR Hints). Those have the pattern's name or a number after the title; both are ours.
- `w01c` and `w01d` as Starboard sound right by ear. The two have the same notes for 45 seconds, and share the ticking pattern and most sounds with `w01b`, at another pitch and speed. The soundtrack's Starboard (259.07 s) is one pass of `w01b`, one of `w01d` and 11.14 s; no other set of the three fits.
- `w01a` and `w01f` are both Crew's Quarters by ear. They have the same length and the same first six tracks, and one pass of each plus 11.29 s is the soundtrack's 302 s. `w01a` was first named Dead Crew by ear, before `w01e` was.
- The titles of `w02a`, `w11a` and the four `tales` songs sound right by ear. They come from the track lengths of a fan edition of the soundtrack: two passes of the song plus 11.0 to 11.8 seconds. Dead Crew (171 s) does not fit `w01e` (89.38 s a pass) that way, so length does not find every title.
- Song 4 of `w03a` has one track that `w03b` lacks: track 16, instrument 146, the only one with an FE command, which lets the game change its volume. By ear it is the guard's headphones. **Unverified**: when the game plays it; the player always does.
- Song 5 of `w03b`'s second pack is left out. It has the same events as song 5 of `w00a` and `w00b`, but the corridor's bank has blank samples for three of its four instruments (149, 153, 162), and the fourth peaks at -52 dB. The player leaves out songs with most of their instruments blank; this is the only one on either disc.
- **Unverified**: which songs are ambience. Nothing in the data marks them; the player goes by 12 instruments or fewer. In _Substance_ these last 10 to 85 seconds, and all other songs from song 4 use 16 instruments or more. `w42a` and `w43a` have few instruments too, but contain their set's song 3, so they are music. A song with a title is never ambience.
- Tracks 16 and up of a stage's music can be effects of the place, such as the jet and helicopter of `w25a` (tracks 16 to 20). The Document has the same music in `w01e`, `w02a`, `w25a` and `w32a` without those tracks. `w25a` has no FE command, so its data sets the jet at the level that the player uses. **Unverified**: whether the game's code changes it.
- Late Arsenal Gear (`w42a` and its neighbours) has the same notes in songs 0 and 1. By ear, songs 0, 2 and 3 are Alert, Evasion and Caution.
- `w43a` song 4 is Arsenal's Guts: it has all 18 notes of its set's Caution, and 176 more. `w44a (2)` and `w46a` (Metal Gear RAY) share 640 of their 677 notes with `w61a` (Father & Son), at the same length. They are told apart by ear and by the stage; `w61a` also has the sound of a flag in the wind.
- The Document's sets are one stage, `m_menu`. They are listed under the stage of _Substance_ whose own song has the same notes on tracks 0 to 15 (`packages/scan/src/mgs2-names.ts`). Pack 9 is `w03a` with fewer notes: all 300 of them are in `w03a`, which has 382. Where several stages match, one was picked.

- Each pattern is a song of its own that starts at its F8 levels. The game's fades between patterns are not played.
- A track that waits for the game (DA) ends there.
- The gain of 0.6 is headroom, not the driver's. The loudest Tanker Alert music still reaches full scale at moments.
- The PS2's sound chip also runs envelopes and reverb at 48000 Hz; here they run at 44100 Hz, 8.8% slower.

## Not done

- Pictures: the video in `MOVIE.DAT`, and the scenes of `DEMO.DAT`, which the game draws itself.
- Codec frequencies, and which part of the game a script belongs to, were not found in `CODEC.DAT`.
- 1734 clips are in no codec call: guards, spoken menus and others. Their scripts may be in `STAGE.DAT`.
- The effects in the packs, and the voice clips in `VOX2.DAT`, `DEMO2.DAT` and `MOVIEVR.DAT` of _Substance_, were not checked.
