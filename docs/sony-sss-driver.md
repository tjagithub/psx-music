# Sony SShd/SSsq sound driver (Ape Escape)

Ape Escape (SCUS-94423) uses a Sony first-party driver with "SShd" instrument banks and "SSsq" sequences.
There is no public reference, so everything here comes from the game data and from a disassembly of `SCUS_944.23`.
The addresses are for the USA executable (the text loads at 0x80010000). The driver code is in 0x8009b000–0x800a3000.

## Bank (SShd)

| Offset | Field                                                                                                                |
| ------ | -------------------------------------------------------------------------------------------------------------------- |
| 0x00   | u32 header size                                                                                                      |
| 0x04   | u32 sample body size                                                                                                 |
| 0x08   | u32 0                                                                                                                |
| 0x0c   | "SShd"                                                                                                               |
| 0x10   | u32 program table offset                                                                                             |
| 0x14   | u32 velocity table offset: 2 zero bytes, then 0..127 (linear)                                                        |
| 0x18   | u32 LFO table offset: u16 highest wave (7, so 8 waves), u16 offsets from the table, 64-byte waves with a 0x80 centre |

Where the sample body is depends on the game. Ape Escape lists it in the archive's block directory, or in a sibling file (minigames). Alundra 2 (TGS '99 Aki demo) puts it after the header, padded to 4 bytes: either bare, or behind a u32 copy of the body size.
Its sound-effect banks have 0xffffffff as the program table offset; we do not read them.

Alundra 2's PACK0.PAK has a directory of file offsets, with song, bank header and samples as consecutive entries. A header's entry can be padded, so the samples start at the next offset, not where the header ends.

Program table: u16 highest program, then u16 offsets from the table (0xffff = none).

Program (8 bytes, then 16-byte tones):

- byte 0: tones − 1. Bit 7 set means that all matching tones play (layered). When it is clear, only the first matching tone plays. Every overlapping program in the game has bit 7 set.
- byte 0 = 0xff: drum kit, with one tone per key from byte 6 to byte 7. Unused key slots are filled with 0xff.
- byte 1 volume, byte 2 pan, byte 4 bend range (used only with tone flag 0x10), byte 5 LFO wave (used only with tone flag 0x40). Neither flag occurs in the game data.

Tone: min, max, root, s8 fine (1/16 semitone), u16 sample address / 8, ADSR1, ADSR2, 0, volume, pan, bend range, LFO wave, flags.

- 0x80: reverb send.
- 0x20: vibrato. Byte 14 is then the wave index (0/1/2/4/7); otherwise byte 14 is 127.
- 0x10: take the bend range from program byte 4.
- 0x40: take the LFO wave from program byte 5.
- 0x01: unknown voice mode.

## Sequence (SSsq)

Preheader: u16 master (always 100), u16 ticks per quarter, u32 bpm, u32 0, "SSsq". Then 16 channel entries of 16 bytes: program, volume, pan, … (byte 12 = LFO rate 16), followed by MIDI events.
The delta time comes _after_ each event. `ff 51` carries a u16 bpm. Pitch bend has one data byte. Status 0xa0 (a kit-style note-on, note − program byte 6) is never used.
Loops use NRPN: CC99 = 20 with CC6 = loop count, then CC99 = 30 for the loop end.

## Playback rules from the driver code

- **Voice volume** = channel volume × program volume × velocity table[vel + 2] × tone volume >> 14, then × the pan table >> 7, then × the slot volume >> 12 (0x800a11fc). Every factor is linear.
- **Channel volume** at song open is master × entry volume >> 8 (0x800a1db0). CC7 and SetSongVolume (0x800a2428) use master × value >> 7. The song open at 0x800873d0 calls SetSongVolume right after it opens the song.
- **Pan:** tone pan + program pan − 64, then + channel pan − 64, clamped (0x800b3d90). The pan table at 0x800b4190 is 128 for indexes 0..14, then 120, 120, 112 … 0. The right side mirrors the left.
- **Pitch** (0x8009e594): index in 1/16 semitone into the table at 0x800b38d0. Bend offset = (bend − 64) × range >> 2.
- **Note-on:** status 0x90 goes to 0x8009c77c. Velocity 0 is a note-off, and a channel with CC7 = 0 starts no note.
- **CC table** at 0x800a68c0 (CC 1..99):
  - 1 modulation depth (0x8009ec48)
  - 2 LFO rate (0x8009ee28)
  - 6 NRPN data (0x8009fb08)
  - 7 volume (0x8009f218)
  - 10 pan
  - 64 damper (0x8009f8a8)
  - 65 portamento? (0x8009f060)
  - 96 (0x8009fa28)
  - 98/99 NRPN select

  CC11 isn't handled, and no song uses it.

- **NRPN data** (jump table 0x800a6a50):
  - 0 loop count
  - 4/5 AR
  - 6 DR
  - 7 SL
  - 8/9 SR
  - 10/11 RR
  - 12 damper
  - 15 reverb mode
  - 16 reverb depth
  - 17 feedback
  - 18/19 delay
- **Reverb:** SetReverbMode (0x800a2030) reads 33 halfwords per mode from 0x800b41d0. The table matches the psx-spx presets. SetReverbDepth (0x800a20f4) writes v << 8 to 0x1d84/0x1d86. The game sets mode 4 (Studio Large) at depth 10 (0x0a00) at 0x800860e4 and 0x80086d38. Alundra 2 (ALUN2/AL2.EXE, TGS '99 Aki) makes the same two calls with depth 48 (0x3000); a DuckStation save state confirms those registers. The scanner reads the call pair from the executable closest to the song.
- **Vibrato** (LFO tick 0x8009ce18, on VBlank at 60 Hz):
  - At note-on, vibrato is on if the tone has flag 0x20 and the channel's CC1 is not 0. Depth = CC1, rate = channel byte 12, phase = 0.
  - Each tick: phase += rate; if phase >= 240, phase = rate >> 1. Then w = wave[phase >> 2].
  - Offset = floor((floor(w × depth / 255) − ((depth + 1) >> 1)) / 4) / 16 semitones.
  - CC2 sets the rate to floor(240 / (60 − floor(v × 58 / 127))).
  - CC1 also turns vibrato on for every voice of the channel, without the flag check. A voice without the flag then keeps whatever wave it had before. The player applies CC1 to flagged tones only.

## How it was checked

- Root notes and the fine tune were checked against the measured pitch of the samples.
- Bend ranges (mostly 12 semitones, some 2) were checked against the harmony of the other channels.
- Volumes are linear. Sony's usual square law would bury the low-velocity parts.

## Songs and banks

Songs and banks are entries of archives such as `KKIIDDZZ.DAT`. A song embedded in level data takes the bank of the identical stand-alone song. Minigame banks find their samples in a sibling `*SND.BIN` file.

## Open questions

- Tone flag 0x01.
- Portamento (voice fields 0x44, 0x60–0x64), and CC65/CC96.
- Two banks have no songs. A few banks cover only 0.95–0.999 of their sample data.

Code: `packages/formats/src/sss.ts`, `packages/scan/src/finders/sss.ts`. The layout is also written as `docs/formats/sshd.ours.json`; compare it with the psx-spx copy by `bun scripts/tools/compare-spec.ts docs/formats/sshd.ours.json docs/formats/sshd.psx-spx.json`.
