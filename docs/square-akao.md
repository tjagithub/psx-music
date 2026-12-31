# Square AKAO driver effects (FF7, Parasite Eve)

The parser (`packages/formats/src/akao*.ts`) is a port of VGMTrans. Its effect events (LFOs, pitch slides and legato) come from our own disassembly of `SCUS_941.63` (FF7, AKAO version 1) and `SLUS_006.62` (Parasite Eve, version 2). Both executables load at 0x80010000.
The two drivers share the code below. Version 2 moved the channel fields; the handlers are otherwise the same.

|                                 | FF7        | Parasite Eve |
| ------------------------------- | ---------- | ------------ |
| Event table (0xA0–0xFF)         | 0x80049aa8 | 0x8009cb70   |
| Wave table (16 pointers)        | 0x8004a5cc | 0x8009c080   |
| Event lengths for the lookahead | 0x80049948 | 0x8009b85c   |

## Timing

The driver tick runs at 4233600 / 0x43D1 Hz (FF7, about 243.9 Hz) or 4233600 / 0x44E8 Hz (Parasite Eve, 240 Hz). Each tick first steps the LFOs of every channel. Then it adds the tempo to a 16-bit accumulator, and a song tick runs on each overflow. LFO delays and depth slides count song ticks.

## LFOs

| Event        | Arguments         | Meaning                                                                                   |
| ------------ | ----------------- | ----------------------------------------------------------------------------------------- |
| B4 / B8      | delay, rate, wave | vibrato / tremolo on (rate 0 = 256)                                                       |
| BC           | rate, wave        | auto-pan on (no delay)                                                                    |
| B5 / B9 / BD | depth             | stored as byte << 8, << 8, << 7                                                           |
| B6 / BA / BE |                   | off (the output returns to 0)                                                             |
| DD / DE / DF | length, depth     | depth slide over length song ticks (0 = 256); step = (target − depth) / length, truncated |
| CB           |                   | all three off, and legato off                                                             |

An LFO waits `delay` song ticks after each note. It then reads one wave point every `rate` driver ticks; the first point comes on the first tick. Every note restarts the LFOs, slurred notes too; ties don't.

Vibrato works on the pitch register P of the note: d = (depth >> 8) & 0x7f, amp = d·P / 128 when bit 15 of the depth is set, else d·(P·15/256) / 128. The offset is (amp · wave) >> 16, doubled when positive. At depth 127 a rise is about a semitone (an octave with bit 15).
Tremolo adds (volume · (depth >> 8) / 128 · wave) >> 15 to the volume. Auto-pan adds ((depth >> 8) · wave) >> 15 to the pan. The pan tables (L 32640 − 256·i, R 128 + 256·i) hold 128 entries, so the player clamps the pan to 0–127.

Waves 0–11 come in pairs: the first of each pair leads with three cycles at 1/4, 2/4 and 3/4 height (truncated), then loops the full cycle.

- 0/1: square ±32767
- 2/3: 32767, 0
- 4/5: −32767, 0
- 6/7: a 40-point sine with its fourth point missing (39 points)
- 8/9: triangle of 16 points in steps of 32767/4
- 10/11: a 20-point sine
- 12: noise (the player uses its own)
- 13/15: the triangle again; 14: the triangle with the fade-in
  The driver's sines are rough (up to 54 off a true sine); the player computes its own.

## Legato

Three channel bits: legato (CC sets the field to 1), full length (D0 sets it to 4; version 2's D0 does nothing), and "the last note was legato".

- A note keys on unless the last bit is set. After each note or tie, that bit takes the legato bit. So CC slurs the notes after the next one.
- Before a note, the driver looks ahead to the next note, tie or rest. A rest, CB, CD, D1 or DB on the way clears legato and full length. So CD ends the slur at the note before it.
- A note stops 2 ticks short unless the next event is a tie, or a note while legato or full length is on.
- DA (portamento) also turns legato on. No song on FF7 disc 1 or Parasite Eve disc 1 uses it, so the player doesn't play the glide.

## Pitch slide

A4 `len key` (FF7 handler 0x8003252c, Parasite Eve 0x8008fc28) stores a length (0 = 256) and a signed key, and waits.

- The next note or tie starts it; a rest leaves it waiting. The note handler sends ties (0x84–0x8E) into the key-on code just past the key on (0x8003161c).
- At that point the driver adds the key to the channel's note and computes that note's pitch like any other (table, detune, octave), as 16.16.
- Step = (target − sounding pitch) / len, added to an offset each song tick. A note starts the offset at 0; a tie keeps it, so slides over ties add up.
- The glide is linear in pitch-register units. It ends at the target and holds there until the next note.
- FF7 disc 1 has it in 14 songs (keys −24 to +65, lengths 2–256); Parasite Eve disc 1 in 2. ASERI2.SND Song 71 bends four held notes down 2 semitones at 1:15.

## Reverb

FC 02 `depth` (u16) sets the reverb depth register; the type is in the song header. FF7 Song 2 and Parasite Eve Song 41 change the depth while they play.

## Songs and sample sets (Parasite Eve)

A song does not name its sample set, but its room does. Both discs hold the same `PE.IMG`: a shared set (articulations from 0) and 56 music sets (from 32).

- A room starts on a sector. The u32 at +4 points to its sound header, whose u32 at +0x30 is the song list: offset from the room start (low 22 bits) and count (top 10).
- A list entry has 12 bytes: size and flags (low 24 bits are the song's size), offset of the song from the room start (low 24 bits), u16 set slot, u16 song number (the game's own, not the id in the AKAO header).
- The slots' starts are a u16 table at 0x80093180 in `SLUS_006.62`, in sectors after the shared set at sector 0x8B0 (the u32 just before it). Slot 0 is the shared set, slots 8–48 are Banks 1–41 and 55–69 are Banks 42–56. An empty slot starts where the next one does. The loader is 0x8006CDA4.
- All 528 songs in rooms have an entry, and a song has the same slot in every room. 49 of the 51 songs use exactly the articulations their set has; the other two use fewer.
- No room uses Banks 2, 44, 48, 50 and 56. One more song sits outside the rooms: a 1997-12-25 build with id 5. It is an early Song 35 (same phrases, same drum kit), so it gets Song 35's set and shows as "Song 35 (1997-12-25 build)".
- The articulations after a set's last one are copies of it, so the parser drops them.
- Banks 15 and 20 hold the same sample bytes, but their articulations differ (root pitches and loops), so they are two banks.

## Not checked

- Version 2's LFO tick: its handlers match FF7's, so the player assumes the same step maths.
- F3 (FF7) sets a channel mode in which the first argument of B4/B8 is a depth instead of a delay. No FF7 song uses it.
- D8 (fine tune) takes effect at the next note in the driver; the player bends at once.
- Slides past pitch 0x3FFF: the driver masks the register (the pitch wraps low); the player clamps. FF7's +65 key slides reach it.
