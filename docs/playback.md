# Playback accuracy

The player emulates the PlayStation's sound chip (SPU) and the software that drove it, instead of approximating them with generic MIDI.

## Sound chip

These rules follow the [psx-spx](https://psx-spx.consoledev.net/) hardware documentation:

- SPU-ADPCM decoding with the hardware loop flags (start, end and repeat, end and mute)
- 4-point Gaussian interpolation with the hardware table
- the ADSR envelope generator, ticked at 44.1 kHz
- the reverb unit at 22.05 kHz, with FIR resampling and the libspu presets
- the PS2's 48 kHz clock for Silent Hill 2 and King's Field IV, resampled to 44.1 kHz

XA-ADPCM is decoded bit-exactly (checked against ffmpeg) at its own 37.8 or 18.9 kHz.

## Sony's sequencer (libsnd)

- tones layered by key range, with root note and fine tune
- a pitch bend range per tone
- CC 7, 10, 11 and 64, and NRPN loop markers
- the squared volume curve
- allocation and stealing of 24 voices

## Game drivers

Games with their own driver get its rules, where they are known:

- up to 32 tracks, with the loops of each track merged into one
- envelope changes from the sequence, and reverb switches per track
- volume, pan and pitch slides
- LFOs at the driver's own tick rate

[Driver effect manifests](drivers.md) explains how each driver's effects are recorded as played, partial or missing. The Rack tab shows them for the current song. [Supported games](supported-games.md#games-and-sound-engines) links the notes on each driver.

## Reverb settings

A game's code sets the reverb type and depth, so the music files mostly don't have them. Where the setting was found in the executable or the sequence, the player uses it. A SEQ song can set both with NRPN 16/15 (type) and 16/16 (depth, 0-127); the player uses the first type for the whole song and follows the depth as it changes. Other songs start with Studio Medium at depth 0x3000.

## Checked by ear

[Ear checks](ear-checks.md) lists what only a comparison with the game can confirm, with the results so far.
