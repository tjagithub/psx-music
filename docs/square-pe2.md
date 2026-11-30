# Square hMPK + MIDI (Parasite Eve 2)

Parasite Eve 2 stores each song as an "hMPK" instrument bank followed by a Standard MIDI File with a few driver extensions.
There is no public reference, so this comes from the game data and a disassembly of `SLES_025.58` (the European executable, text at 0x80010000).
All of disc 1's music is in `STAGE0.CDF`: 69 blocks, each one on a 2048-byte boundary. STAGE1–3 hold sound effects ("hSPK"/"hONE"), which the player doesn't read yet.

## Block

| Offset | Field                                           |
| ------ | ----------------------------------------------- |
| 0x00   | "hMPK"                                          |
| 0x04   | song id                                         |
| 0x05   | 0xf0                                            |
| 0x07   | program count                                   |
| 0x0e   | u16 MIDI file size                              |
| 0x10   | u32 sample body size                            |
| 0x14   | 4 bytes per program: tone count, ?, volume, pan |
| …      | 20 bytes per tone, in program order             |

The MIDI file starts at the first 2048-byte boundary after the tone table (always 0x800). The samples start at the next 2048-byte boundary after the MIDI file.

Tone (20 bytes):

- 0: flags (bit 0 = reverb, a guess)
- 1: pan
- 3: volume
- 4: root note
- 5: fine tune in 1/128 semitone, added to the pitch
- 8, 9: key range
- 10, 11: bend range down and up (0 = default)
- 12, 14: ADSR1 and ADSR2
- 16: u32 sample offset

The root and fine tune were checked by measuring the pitch of the decoded samples. Tones with the same key range layer, usually as stereo pairs panned 0 and 127.

Songs 11, 48 and 50 carry only the start of their sample body; the game reuses the samples of a bank with the same tone table (songs 20, 23 and 22). The scanner pairs those songs with the twin bank.

## MIDI extensions

The file is type 1 at 480 ticks per quarter. Status bytes 0xf0–0xff are dispatched through a table at 0x800140b4 (handler 0x800537dc):

| Status      | Meaning                                                                               |
| ----------- | ------------------------------------------------------------------------------------- |
| 0x80 nn     | note-off **without** a velocity byte                                                  |
| 0xf5 hh ll  | call: push the address after the event (up to 9 deep), continue at that address + s16 |
| 0xf6        | return                                                                                |
| 0xf0 … 0xf7 | sysex, skipped                                                                        |
| 0xf7        | skipped                                                                               |
| 0xff        | meta: 0x2f ends the track, 0x51 is tempo (also stored as 60 000 000 / tempo)          |
| other 0xfx  | stops the track                                                                       |

Runs of 0xf5 call the same pattern several times. The subroutines usually sit after the track's end-of-track event.

Events play on the MIDI channel in their status byte, not on one channel per track. In disc 1, 30 songs put several note tracks on one channel; only the first sets the program, volume and pan, which the others share. 97 tracks carry no notes, only controllers (pan sweeps, volume, pitch bend) for another track's channel. BGM 17's track 8, for example, sweeps channel 5's pan every beat.

NRPN (CC99/98, data in CC6):

- 99=20 starts a loop, and the CC6 that follows is the count (127 = forever). 99=30 ends the loop.
- 16/15 = reverb mode (always 4, Studio Large); 16/16 = reverb depth (16–127). The player assumes the register value is depth << 8, as in Ape Escape's driver.

## Open questions

- The volume and velocity law. The player uses linear volumes like Ape Escape's driver, because the NRPN numbers match.
- Tone byte 0 bit 0, and tone bytes 2, 6, 7. Program header byte 1.
- Header bytes 8–13.
