# Square AKAO driver effects (FF7, Parasite Eve)

The parser (`src/formats/akao*.ts`) is a port of VGMTrans. Its legato comes from our own disassembly of `SCUS_941.63` (FF7, AKAO version 1) and `SLUS_006.62` (Parasite Eve, version 2). Both executables load at 0x80010000.
The two drivers share the code below. Version 2 moved the channel fields; the handlers are otherwise the same.

| | FF7 | Parasite Eve |
| --- | --- | --- |
| Event table (0xA0–0xFF) | 0x80049aa8 | 0x8009cb70 |
| Event lengths for the lookahead | 0x80049948 | 0x8009b85c |

## Legato

Three channel bits: legato (CC sets the field to 1), full length (D0 sets it to 4; version 2's D0 does nothing), and "the last note was legato".
- A note keys on unless the last bit is set. After each note or tie, that bit takes the legato bit. So CC slurs the notes after the next one.
- Before a note, the driver looks ahead to the next note, tie or rest. A rest, CB, CD, D1 or DB on the way clears legato and full length. So CD ends the slur at the note before it.
- A note stops 2 ticks short unless the next event is a tie, or a note while legato or full length is on.
- DA (portamento) also turns legato on. No song on FF7 disc 1 or Parasite Eve disc 1 uses it, so the player doesn't play the glide.
