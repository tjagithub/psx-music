# Crystal Dynamics AAD (Soul Reaver)

The sound system of Legacy of Kain: Soul Reaver ("aadlib"). Worked out from `SLES_013.01` and the MIT
`soul-re` decompilation. Code: `packages/formats/src/aad*.ts`, `packages/scan/src/finders/aad.ts`.

## Where the music is

`BIGFILE.DAT` starts with u16 directory count, u16 0, then 8 bytes a directory: u16 unit, u16 file
count, u32 offset. A directory is u32 file count, then 16 bytes a file: u32 name hash, u32 length,
u32 position, u32 checksum. The first directory holds all 27 music banks.

The name hash takes the path from its end to its start, without the extension and without `\`. Each
character counts as its upper case − 0x1A (`v`), `n` counts up from 0: `sum += v`, `xor ^= v * n`. Result:
`n << 27 | sum << 15 | xor << 3 | extension` (drm, crm, tim, smp, snd, smf, snf from 0).

Music files are `\kain2\music\XXma\XXma.snd` and `.smp`: `ma` plays in the material plane, `sp` in the
spectral one. Different codes can have one hash. The codes that the level files use settle all but
0x3F2000 and 0x41E000 (`ro` or `sn`). 0x133800 and 0x387000 match no known name. These four show their
position instead. Several banks are copies: `plsp`, `uwsp`, `wcsp` and 0x41E000 play on `mlsp`'s samples.

## Bank ("DNSa", .snd)

u32 fields: tag, header size (0x28), version (0x106), then the counts of programs, tones, waves,
sequences and labels, then reverb mode and depth. The driver ignores those two: the executable
always returns mode 3 and depth 10000. The tables follow in that order:

- **Program** (8): u16 tone count, u16 first tone, volume, pan (unused), 2 unused.
- **Tone** (16): priority, unused, volume, pan, centre note, fine (s8, 1/128 semitone), key min, key max,
  mode, bend range, u16 ADSR1, u16 ADSR2, u16 wave.
- **Wave** (4): offset in the sample data.
- **Sequence** (4): offset from the end of the label table.
- **Label** (4): offset from the start of the track that jumps.

The samples ("PMSa", .smp) are u32 tag, u32 size, ADPCM data, at the next 2048-byte boundary.

## Sequence ("QSMa")

u32 tag, u32 microseconds a quarter, u16 ticks a quarter (480), u16 version, u16 track count, 2
unused, u32 track offsets. Tracks are MIDI (varlen delta, running status) plus commands:
`FF cmd length data`. Sequence 0 of a bank is the conductor. It puts sequences in three music slots and
starts, mutes, transposes and redirects them while it reads variables that the game sets:

| Variable | Meaning                                                         |
| -------- | --------------------------------------------------------------- |
| 0        | mood: 0 none, 1 suspense, 2 problem solving, 3 danger, 4 combat |
| 1, 2, 3  | swimming, outdoors, extra music                                 |
| 119, 120 | boss loaded, problem solved                                     |
| 124–126  | clan battle, glyph room, forge                                  |

A note off is a note on with velocity 0: the driver does nothing with status `8n`, and no bank has it.

The commands are the tables in `aad-cmd.ts`. Commands 41 to 43 make a parameter of the next command
name a variable. Volume and pan changes wait for the next note, unless a live command (10, 11, 0E)
or a sustained channel (49) sends them to the notes that sound.

## How it plays here

The scanner runs each bank once for each game state and lists the states that sound different as
songs. A switch that the plain song never reads is skipped. The player does not change the mood while
a song plays.

The loop comes from what can be heard, not from the driver's state: muted tracks and settings from
before the first note would hide the repeat. `aad-loop.ts` finds each channel's own period in a run
of 640 seconds and takes the shortest length that the most channels fit. The loop starts where all of
those repeat, so a part that enters late makes a lead-in. In some songs one or more channels have
a length of their own. Those jump at the loop, which the game never does.

Volume factors (velocity, tone, channel, program, slot) are squared. Pan applies twice, channel
then tone, and the second can undo the first: above 64 the left side is the right side ×
((128 − pan)² − 1) / 4096, below 63 the right side is the left side × ((pan + 1)² + 1) / 4096.

## Unverified

What the game's own volume option starts at, the jump of the odd channels at the loop, and
songs for switches combined with a mood other than 0 (they are not listed).
