# User guide

## Open files

Drop files or whole folders on the page, or use _Open files…_ and _Open folder…_. Some files belong together, so open them at the same time:

- A `.bin` image and its `.cue`, or the CD audio is split at silences and its track lengths are approximate (marked ≈). Single-file and one-file-per-track sheets both work.
- MiniPSF rips and their `.psflib`.
- `.VH` and `.VB` files, which are paired automatically.

[Supported games and files](supported-games.md) lists every format.

## Find a song

The library names songs and banks by the file they sit in and their order there ("DATA01.DAT · Song 12", "Bank 14"). The tooltip has the raw offset. PSF rips use their title and game tags.

Identical songs (same events, same bank contents) and identical banks are merged into one entry. Its tooltip lists where the copies were.

CD audio and XA audio have their own lists and play with a stereo waveform view.

## Sound banks

A song needs a bank of instruments. The app picks one using, in this order:

1. the game's own bank number (Final Fantasy Tactics, Parasite Eve) or archive entry (Ape Escape)
2. the archive layout: most archives keep a bank directly before or after its songs
3. file names
4. how well the bank covers the song's programs and notes

To choose another, open the **Banks** tab or press the Bank button in the transport bar. Each bank the song can use is a pad, grouped by file:

- The pad names the songs that pick it.
- A bright pad plays every note of the playing song.
- A dot marks the automatic pick, and _Auto_ goes back to it.

A bank marked ⚠ has a low "fit": its samples are probably stored somewhere else, so it will sound wrong. Pick another bank, or open the file that holds the samples.

## Reverb

Most games set the reverb in their code, not in the music files. Where the app knows the game's setting, it uses it. Otherwise it starts with Studio Medium, and you can pick the type and depth in the transport bar.

## Views

- **Visualizer**: a piano roll colored by channel, with an overview strip (click to seek, scroll to zoom). Below it are the channel strips (16, or up to 32 for some games) with program, level, pan, live keys, mute and solo, and the 24 SPU voices with their channel, note, envelope phase and sample.
- **Rack**: the effects the song uses, and whether the sound chip or the game's driver makes them.
- **Instruments**: programs, tone layers (key ranges, root, envelope, reverb flag), sample waveforms with loop points, and a keyboard to play them.
- **Banks**: the sound banks the song can use.
- **Spectrogram**: the frequencies as they play.
- **Subtitles**: the lines of voice clips and cutscenes. Click one to seek.
- **Sections**: where each voice clip or stream sits in its file.

Rack, Subtitles and Sections are greyed out when what is playing has no such data.

## Export

The _⤓ Export_ menu saves WAV files at 44.1, 48 or 96 kHz, in 16-bit, 24-bit or 32-bit float.

| Export           | What you get                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| Song → WAV       | The song rendered by the same engine, without the muted channels                                          |
| Song → stems     | A zip with one WAV per channel, stereo or mono, as long as the mix and with its share of reverb           |
| Song → MIDI      | Format 1, one track per channel, loops and fade as in the player, first pass marked `loopStart`/`loopEnd` |
| Bank → SoundFont | An `.sf2` to play the MIDI with the real samples: program n is preset n in banks 0 and 128                |
| Album            | Every song the library lists as numbered, tagged WAVs with an `.m3u8` playlist, without the sound effects |
| Sample, CD track | WAV                                                                                                       |

To choose the songs of an album, type in the filter first. Albums download as zips of up to 2 GB each. The panel behind the header icon shows the progress, a Cancel button and a Save button for each part. In Chrome and Edge, _Album to_ can write into a folder instead.

## Shortcuts

| Key                      | Action                                    |
| ------------------------ | ----------------------------------------- |
| `Space`                  | Play or pause                             |
| `←` / `→`                | Seek 5 seconds                            |
| `N` / `P`                | Next or previous song                     |
| `Z`–`M` and `Q`–`P` rows | Play notes in the Instruments tab         |
| Media keys               | Play, pause, next, previous, from any app |

## Music packs

A `.spum` pack holds the songs and banks of one or more discs in one file, with each shared sample stored once. Make one with `bun scripts/tools/spum.ts OUT.spum IMAGE...` and open it like a disc.

Packs leave out CD audio, XA and voice clips. The app warns when a pack was made by older parsers and should be rebuilt, so keep the images.
