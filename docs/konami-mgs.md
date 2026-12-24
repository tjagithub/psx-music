# Metal Gear Solid audio (PAL)

Worked out from the PAL discs (`SLES_013.70` on disc 1) with the scripts in `scripts/re/mgs`. The stream formats were read from the data alone; the music formats also use the
[mgs_reversing](https://github.com/FoxdieTeam/mgs_reversing) decompilation (`module/sound`) and psx-spx.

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
| 03   | varies  | Subtitles (below)                                                                                                |
| 06   | varies  | Second subtitle track, same layout as 03 (English on Integral); read when it comes before the audio              |
| 05   | 416–580 | `DEMO.DAT` only: one per animation frame, numbered; about 5.5 per audio chunk                                    |
| 01   | 8196    | 8192 bytes of SPU-ADPCM (the last chunk of a clip is shorter). Stereo clips put 4096 bytes left, then 4096 right |
| F0   | 4       | End of the clip                                                                                                  |

- Pitch 0x0800 is 22050 Hz, 0x0C00 is 33075 Hz, 0x1000 is 44100 Hz. Every ADPCM block has flag 2 (repeat) and none has the end flag.
- Disc 1: `VOX.DAT` has 1107 clips (3.8 hours): 1072 mono at 22050 Hz, 32 stereo at 33075 Hz, and 3 others. 753 are shorter than 10 s.
- Disc 1: `DEMO.DAT` has 79 clips (1.4 hours): 76 stereo and 3 mono, all at 33075 Hz.
- Checks: at 22050 Hz the first call has a median voice pitch of 118 Hz. At 33075 Hz the first cutscene's audio chunks keep time with 25 animation frames a second (PAL). Both were confirmed by ear.

### Subtitles (chunk 03)

After the chunk header: u32 window start, u32 window end (0x7FFFFFFF in the last chunk), u16 0x10, then a u16 offset (from after the header) to the subtitle entries. Lip-sync data fills the space before them.
A long clip has a further subtitle chunk after its audio begins (6 clips in disc 1's `VOX.DAT`, 9 in `DEMO.DAT`). The scan stops at the first audio chunk, so it does not read that one.
Each entry is [next u32][start u32][duration u32][0 u32] and NUL-terminated text, padded to 4 bytes. Next is the entry's size, or 0 on the last.
In the text, CR (0x0D) and 0x80 0x7C break a line. Bytes from 0x80 lead two-byte characters: 81/C1 nn hiragana (U+3040 + nn), 82/C2 nn katakana (U+30A0 + nn), C0 nn ASCII, B0/D0 nn are slot 168 + nn of the shared page (marks and brackets: D0 02 "、", 03 "。", 06 "ー", 0C "」", 17 "…"; B0 09 "（", 0B "「", 0D "『" open what D0 0A, 0C, 0E close). 90 01 is a blank glyph, a space. 80 nn is ASCII nn (digits, "#N" and "#T{…}" markup).
Kanji are 12x12 glyphs of 36 bytes (2 bits a pixel, 4 pixels a byte, high bits first). 90 nn to 95 nn index the shared page, the first `font.res` in `STAGE.DIR` (header `00 00 01 88 00 00 09 02`, glyphs from offset 0x902; slot = (lead - 0x90) * 255 + nn + 168). 9C nn index the glyphs after the subtitle chunk's header (offset u32 at +16; slot nn - 1). Names come from the hash table in `data/konami/kcej/metal-gear-solid/glyphs` (CC0): `bun scripts/tools/mgs-glyphs.ts IMAGE...` hashes each glyph the discs use and writes `public/mgs-glyphs.local.json`; without that file they show as 〓. The original Japanese disc's `font.res` header says glyph offset 0x8FF, not 0x902. Five in-game clips on disc 1 have Japanese lines, e.g. くらえ!! 1028 of disc 1's 1107 voice clips and 70 of its 79 cutscenes have lines; the rest have none.

## Codec calls: `MGS/RADIO.DAT`

Call scripts with their own copy of the subtitles. The scan finds a call by its header: frequency (u16 BE, 14085 = 140.85), 4 bytes, 0x80, the length of the rest (u16 BE).
The rest is commands: [0xFF][type][length u16 BE], the length counting from itself. Type 2 plays a voice clip: the u32 BE after its length is the clip's sector offset in `VOX.DAT`.
Types 1 (a subtitle line), 3 (a face animation) and others nest inside type 2 or stand alone. A block is 0x80, a u16 length counting from itself, commands, then 0x00.
Type 2 holds the clip offset and a block. Type 0x10 is an if: [0x30][length u8][expression], a block, then [0xFF][0x11][block] (else) or [0xFF][0x12][expression][block] (else-if) arms, then 0x00.
Type 0x30 picks at random: u16 total weight, then [0x31][weight u16][block] choices, then 0x00.
Type 4 saves a contact to the codec memory: [freq u16][name, NUL], e.g. 14152 "NASTASHA". The scan names frequencies from these.
Calls to a new contact open with an if block that plays the intro, then saves the contact. Every call repeats it; the scan lists the clips before the save once, as "first call".
A frequency that saves no contact takes the name of the contact whose intro it plays (142.52 plays Nastasha's).
Failing that, it takes the name of the frequency it shares the most clips with, hop by hop: disc 2's 140.12 shares six with Otacon, and 140.11 shares one with 140.12.

- Disc 1: 217 calls, 2708 voice commands; every one lands on a clip start. 764 clips belong to calls; the other 343 are in-game speech (guards, Meryl) and the opening Q&A.
- Calls voiced on the other disc point every line at offset 0, a blank 1 s clip: 29 calls on disc 1, 70 on disc 2. The scan leaves them out.
- The two discs' `RADIO.DAT` files differ only in those offsets. Disc 2: 147 calls with audio, 1975 clip entries, and 40 cutscenes in `DEMO.DAT`.

## Kaitai structs

`docs/formats/mgs_vox.ksy` and `mgs_radio.ksy` describe these layouts. `scripts/re/mgs/ksy-check.ts` compares them with the parser.

## In the player (`packages/scan/src/mgs-voice.ts`, `mgs-stages.ts`, `mgs-scenes.ts`)

Every clip is listed, however short. `RADIO.DAT` is found by name, as the game does (the executable lists `VOX.DAT`, `RADIO.DAT`, `STAGE.DIR` and `DEMO.DAT`); a folder without it falls back to a content test on files under 16 MB. A `VOX.DAT` clip takes the first of these that claims it:

1. Scene set: hand-made, static, per disc in `data/konami/kcej/metal-gear-solid/<region>/scenes.json` (`eu`, `jp`, `jp-integral`), found by boot serial. `clips` are exact sector pairs, `spans` hold whole runs (Game over, VR missions). A disc with no file has no scenes.
2. Briefing: unclaimed clips before the first clip any call plays (19 clips).
3. Frequency (named from the saved contacts), then call ("3 — <first line>").
4. Stage, then Misc.

Stage grouping: `STAGE.DIR` is a 4-byte header size, then 12-byte entries (name, 0, start sector) from offset 4, each stage a script that holds its area title (`- Tank hangar -`) and plays a clip as GCL ints `0a <start u32 BE> 0a <end u32 BE>` in `VOX.DAT` sectors. A clip takes its first stage's title (several stages: the titles become its call, over 3: Misc). Clips no stage plays are "Misc". The Japanese disc's titles are not ASCII, so its sets show stage ids.

Calls of one clip go under "misc"; often that clip is a whole conversation (140.85 · 1, the opening). A clip in several calls shows in each. Calls branch (one has 138 voice commands); the list follows script order and does not show which branch plays. Caller names are not stored with the calls.

## Music data: `MGS/STAGE.DIR`

A per-stage archive. A u32 gives the size of the folder list; each entry is [name, 8 bytes][sector u32]. A folder is [u16][sectors u16], then [id u16][family][type][size u32] entries up to family 0.
Data follows the table sector, each file padded to a sector. Family `c` files are packed together: their entries hold offsets, and the `c` 0xFF entry their total size.
Disc 1 has 94 folders and, without repeats, 50 wave banks (`sw`), 32 sequence files (`sm`) and 35 effect files (`se`).

### Wave banks (`.sw`)

[first instrument x16, u32 BE][table size u32 BE][8 zeros], then 16-byte instruments, then [SPU load address u32 BE][body size u32 BE][8 zeros] and the SPU-ADPCM body.
The common bank loads at instrument 0, stage banks at 128 or 192. An instrument is the driver's `WAVE_W`: SPU address (u32 LE), root note, fine tune, attack mode and rate, decay, sustain mode, rate and level, release mode and rate, pan, volume cut.
The stored rates are the SPU rates inverted. Note n plays at `freq_tbl[n + root]` (fine tune in 1/256 notes), so a sample plays at 44100 Hz at note 47.21 - root.

### Effects (`.se`)

A 0x800 table of 16-byte effects, then events of [velocity, gate, step, note]. Command D2 picks the instrument (the third byte), DF transposes, and notes from 0x48 are drums (instrument 0x4E + note - 0x48, played at 36). The decompilation has 0x4F, but `MGS1.EXE` on the European disc stores 0x4E, and a DuckStation save state shows note 80 playing instrument 86.
Each table entry is [priority, track count, kind (0 music-like, 1 effect), character, three u32 LE track offsets from 0x800]; the player lists effect 128 + n as "Effect N" next to the songs, on the same track engine. F6/F7 switch reverb on kind 0 effects only (the driver ignores them elsewhere); kind 1 follows a game flag (`se_rev_on`), taken as off. Pan and volume that the game sets per call are not applied.
The scan also reads which notes play each instrument, so the sample preview runs at the game's rate: `s07b` instruments 192 and up play at note 23, about 11 kHz.

### Songs (`.sm`)

[song count u32] and a u32 offset per song, each to 13 track offsets; a track is events of [velocity, gate, step, note] (`packages/formats/src/mgs-track.ts`).
The driver steps on an SPU interrupt every 448 samples, and tempo 256 would advance one step each time.
A note lasts `step` steps and keys off after `gate` percent of them; after a gate of 100 or more the next note slurs.
A track is one hardware voice, so a new note cuts the last. On a step's final tick, gate under 100, a release rate of 8 or slower becomes 7.
D5/D6 volume is 0-255.
The pan table gives 80 to each side at centre and 127 to one side at the end, so a panned note is up to 4 dB louder.
E1 vibrato (hold, cadence, depth), E2 depth rise, E3 random pitch (speed, mask) run as player LFOs (`src/player/konami-lfo.ts`) at the driver's 98 Hz update rate, adding 1/256 semitones; a note re-arms them. E5 sets a slide: each note starts that many semitones off and glides back after a hold. D0 tempo, D2-D4 instrument, D5/D6 volume, D7-D9 envelope (linear), DD/DE pan, DF transpose, E0 detune, E4 sweep, E7-EA counted loops, EB/EC song loop, ED/EE repeat bracket, F2 rest, F3 tie.
Songs use reverb "studio C" at depth 0x4000. Bar lines assume 48 steps per quarter note, which the files do not say.

The player lists one bank per set a stage loads (common plus its 128 and 192 banks), numbered as in the game, and each distinct song once, under the first stage that has it.

## Text-only calls: frequencies 140.07 and 140.66 (Integral)

- 128 calls in `RADIO.DAT` have subtitle commands (type 1) and no voice command (type 2): the staff commentary, in Japanese only. The text is in `packages/formats/src/mgs-radiotext.ts`.
- Calls start on sector boundaries. The 36-byte glyphs for a call follow its end, up to the next call, then zeros.
- `radioTexts` walks the commands in order, so it cannot read a 0xFF inside a payload as a command. Sizes: 1 and 3-8 are length u16 + 1, 2 is 7, 0x10/0x40/0x31/0x80 are 3, 0x11/0x12/0xFF/0x00 are 1, 0x30 is 8 (one byte length + 1 after 0x10, 0x12 or 0x40). The old byte scan lost 17 lines on SLPM-86111 and 52 on the EU disc.
- A command 01 is [0xFF][01][length u16][speaker u16][face u16][flag u16][text]. Speaker 0x6588 is Campbell's id; the commentary uses it for every line.
- Kanji 96 nn to 9B nn index the call's own glyphs: (lead - 0x96) * 255 + nn - 1. Leads 90 to 95 use the shared page as in the clips.
- No character stays unknown (〓) on SLPM-86111, Integral or the EU disc. The glyph table was checked by eye on contact sheets: all 572 glyphs that a CJK font matches worst were right (烏 in 大烏 and 鳥 in 高飛の鳥 read in context). 14 kanji hashed in a community decoder and the 90xx codes it names agree.
- The EU disc has no shared font page: 90, B0 and D0 marks come from the mark list in `mgs.ts` (the elevator hint reads "press the ○ Button"). A few Japanese debug lines in its RADIO.DAT decode through their own glyph blocks.
- Text commands: `80 23 80 4E` (#N) is a line break, `80 23 80 54 80 7B` (#T{) opens a term in braces: {蜂起、ホウキ} is a word and its furigana, {ほこり} a plain term. Cue text keeps the braces; `termParts` splits them, the sidebar renders `<ruby>`, and names and tooltips use `plainText` (蜂起（ホウキ）).

## Not done

- Skipped song command: portamento (E6, 49 uses in songs).
- Vibrato with a hold and a depth rise (E2) slides from the note start, not after the hold. The random LFO restarts its table every note; the driver keeps its place.
- A song pan without its hold flag should give way to the next instrument's pan; it does not.
- SF2 and MIDI export drop instruments above 127.
- Effects ignore the per-call volume and pan the game picks, and the `se_rev_on` flag for kind 1 reverb. Unchecked by ear.
- The NTSC releases were not checked.
