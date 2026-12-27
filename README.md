# PSX Music

A browser app that finds, plays and visualizes PlayStation (PS1) sequenced music. It runs on any OS with a modern browser. Everything stays local: files are read in the browser and never uploaded.

## What it plays

- **Disc images**: raw `.bin`/`.img` (2352-byte sectors, Mode 1/2), `.iso` (2048-byte sectors) and MAME `.chd` (v5 CD images from `chdman createcd`: LZMA, Deflate and FLAC hunks, decoded on demand by worker threads; parent CHDs and zstd are not supported). The ISO9660 file system is read, so songs and banks show their real file names. Separate `.VH`/`.VB` files are paired automatically.
- **CD audio**: Red Book tracks are listed under _CD audio_ and play with a stereo waveform view. For `.bin` images, drop the `.cue` with them (single-file and one-file-per-track sheets both work); the audio streams straight from the image. CHD audio tracks are decoded by the worker threads. _Export_ saves a track as WAV.
- **XA audio**: XA-ADPCM streams (`.XA`, `.STR` movies and any file holding Form 2 audio sectors) are listed under _XA audio_, one entry per channel and stream (movies packed into one file, as in Metal Gear Solid's `ZMOVIE.STR`, get one each), and decoded bit-exactly (checked against ffmpeg) at their own 37.8 or 18.9 kHz.
- **PSF / MiniPSF** rips: the program is decompressed and scanned for embedded SEQ/VAB data.
- **`.spum` packs**: the songs and banks of one or more discs in one file, each shared sample stored once. Make one with `bun scripts/tools/spum.ts OUT.spum IMAGE...` and open it like a disc. CD audio, XA and voice clips are left out. The app warns when a pack was made by older parsers and should be rebuilt, so keep the images.
- **Loose files**: `.seq`, `.sep`, `.vab`, `.vh` + `.vb`, `.vag`, or any raw dump. You can drop whole folders.

The app scans for these formats:

- Sony's standard sound library: **SEQ/SEP** (MIDI-like sequences), **VAB** (instrument banks with SPU-ADPCM samples) and **VAG** (single samples). A VB body padded to a sector boundary after its VH is found by checking where the sample end flags fall.
- **Final Fantasy Tactics** (Square): `smds` sequences and the `dwds`/`wds` sample set (`SOUND/WAVESET.WD` on the disc, or the `.psflib` next to the minipsf rips). Drop the psflib together with the minipsfs.
- **Sony `SShd`/`SSsq`** (Ape Escape and other first-party titles): instrument banks and sequences inside archive entries such as `KKIIDDZZ.DAT`. No public spec exists. The layout was worked out from the game data: root notes and the fine tune (1/16 semitone) were checked against the samples' measured pitch, and each instrument's bend range (mostly 12 semitones, some 2) against the harmony of the other channels. Volumes scale linearly: Sony's usual square law would bury the low-velocity parts. Songs embedded in level data take the bank of the identical stand-alone song; minigame banks find their samples in a sibling `*SND.BIN` file.
- **Parasite Eve 2** (Square): `hMPK` instrument banks, each followed by its song as a Standard MIDI File with driver extensions (subroutine calls and returns, note-offs without velocity), in `STAGE0.CDF`. Each song sets its own reverb. See [docs/square-pe2.md](docs/square-pe2.md).
- **Final Fantasy VII** and **Parasite Eve** (Square AKAO, versions 1 and 2): FF7's songs are LZS-packed in its field, world and minigame files and play on the `SOUND/INSTR.ALL` bank; Parasite Eve's are in `PE.IMG`. Vibrato, tremolo, auto-pan, pitch slides and legato follow the drivers. See [docs/square-akao.md](docs/square-akao.md).
- **Vandal Hearts 2** (Konami): `SDSQ` blocks of KDT1 sequences in `SD_BULK.BIN`, which play on the VABs in its `SD0n` containers. A block can hold several songs or sound effects. See [docs/konami-vh2.md](docs/konami-vh2.md).
- **Legacy of Kain: Soul Reaver** (Crystal Dynamics): sound banks in `BIGFILE.DAT`, whose music changes with the state of the game. Each bank lists one song for each state that sounds different (normal, suspense, combat, swimming and so on). See [docs/crystal-aad.md](docs/crystal-aad.md).
- **Metal Gear Solid** (Konami): voice and cutscene clips (`VOX.DAT`, `DEMO.DAT`) with subtitles, codec calls named from `RADIO.DAT`, and songs in `STAGE.DIR`. See [docs/konami-mgs.md](docs/konami-mgs.md).
- **Metal Gear Solid 2** (Konami, PS2): voice clips and the sound of cutscenes, with subtitles in up to five languages. Open the disc image (ISO or CHD), or `VOX.DAT` and `CODEC.DAT` together to group the voice by codec contact; `DEMO.DAT` and `MOVIE.DAT` are the cutscenes. See [docs/konami-mgs2.md](docs/konami-mgs2.md).
- **Hungry Ghosts** (Sony, PS2): the streamed music, ambience and voice in `STREAM.DAT`. Open the disc image (ISO or CHD). See [docs/sony-exst.md](docs/sony-exst.md).
- **Williams WESS** (Doom, Tekken demos): `.WMD` sequences with their `.LCD` samples. See [docs/williams-wess.md](docs/williams-wess.md).
- **Tombi!** (Whoopee Camp): `.WVD` banks, paired and given reverb from tables in `MAIN0.EXE`.
- **Silent Hill** (Konami): bare KDT1 songs in the `SILENT` archive, each sector-aligned and followed by its VAB. The sector padding after a song holds a stale copy of its start, which is skipped. Most songs set every channel volume to 0 because the game fades its layers in and out itself. Those songs play with all channels at 110, the level the other songs use.

Songs and banks are named by the file they sit in and their order there ("DATA01.DAT · Song 12", "Bank 14"), with the raw offset in the tooltip. PSF rips use their title and game tags. Each song is paired with a bank using, in this order: the game's own bank number (FFT, Parasite Eve) or archive entry (`SShd`/`SSsq`), the archive layout (most archives keep a bank directly before or after its songs), file names, and how well the bank covers the song's programs and notes. Identical songs (same events, same bank contents) and identical banks are merged into one entry, whose tooltip lists where the copies were. The library shows each song's bank. The Banks tab (or the Bank button in the transport bar) shows every bank the song can use as a pad, grouped by file: each pad names the songs that pick it, bright pads play every note of the playing song, a dot marks the automatic pick, and Auto goes back to it.

## Accuracy

Playback emulates the SPU instead of approximating it with generic MIDI:

- SPU-ADPCM decoding with hardware loop flags (start/end/repeat, end+mute)
- 4-point Gaussian interpolation with the hardware table
- The ADSR envelope generator, ticked at 44.1 kHz
- The reverb unit at 22.05 kHz with FIR resampling and the libspu presets (Room, Studio S/M/L, Hall, Echo, Space Echo, Delay…)
- libsnd-style sequencing: tone layering by key range, root note + fine tune, pitch-bend ranges per tone, CC 7/10/11/64, NRPN loop markers, the squared libsnd volume curve, 24-voice allocation and stealing
- Driver formats: up to 32 tracks, per-track loops merged into one loop, ADSR changes from the sequence, per-track reverb switches, volume and pan slides, AKAO pitch slides, and the AKAO LFOs at the driver's tick rate

See [docs/sony-sss-driver.md](docs/sony-sss-driver.md) for the SShd/SSsq format and driver notes, and [docs/square-pe2.md](docs/square-pe2.md) for Parasite Eve 2. The game code sets the reverb type and depth, so it isn't stored in the files. Pick them in the transport bar (the default is Studio Medium). For Sony SShd/SSsq songs (Ape Escape) the player uses the setting from the game's code: Studio Large at depth 0x0A00. SShd tones with the vibrato flag also get the driver's 60 Hz LFO, which CC1 controls.

## Visualizer

- Scrolling piano roll, colored by channel, with an overview strip (click to seek, scroll to zoom)
- Channel strips (16, or up to 32 for driver formats): program, level, pan, live keys, mute/solo
- 24 SPU voice oscilloscopes with channel, note, ADSR phase, sample number and envelope level
- **Instruments** tab: programs, tone layers (key ranges, root, ADSR, reverb flag), sample waveforms with loop points, ADSR curves, and a playable keyboard (mouse or the `Z–M` / `Q–P` key rows)

Exports (the ⤓ Export menu; WAV and stems at 44.1, 48 or 96 kHz in 16-bit, 24-bit or 32-bit float, stems in stereo or mono): song → WAV (rendered offline by the same engine, without the muted channels); song → stems (one WAV per channel, the same length as the mix and with its share of reverb, in one zip); song → MIDI (format 1, one track per channel, loops and fade as set in the player, first pass marked with `loopStart`/`loopEnd`); album → every song the library lists (type in the filter to choose) as numbered WAVs titled in their INFO tags, plus an `.m3u8` playlist, skipping sound effects; rendered in parallel on one worker per CPU core with a progress panel (header icon) and Cancel, downloaded as zips of up to 2 GB each (the panel lists each part with its tracks and a Save button; a one-part album downloads by itself), or in Chrome and Edge written into a folder you pick ("Album to"); sound bank → SoundFont 2 (`.sf2`: program n is preset n in banks 0 and 128, with the SPU envelope, tuning, key ranges and loops), to play the MIDI with the real samples; sample → WAV.

Shortcuts: `Space` play/pause, `←`/`→` seek 5 s, `N`/`P` next/previous song. The keyboard's media keys (play/pause, next, previous) work too, also from another app.

## Limits

- Other games with their own sound engines (later AKAO versions as in Final Fantasy VIII–IX, many Konami and Namco titles…) are not decoded yet. Neither are compressed archives.
- PSF files are scanned, not emulated. Rips whose driver isn't supported won't play.
- A bank whose samples are stored somewhere else (low "fit", marked ⚠) will sound wrong. Pick another bank or load the file that holds the samples.
- A `.bin` dropped without its `.cue` gets its CD audio split at silences, so track lengths are approximate (marked ≈).
- XA streams shorter than 10 seconds (mostly speech) are not listed. In a CHD, movie soundtracks are listed with an estimated length until played, since finding their exact end would mean decompressing the whole movie.

## Development

Requires [Bun](https://bun.sh) (or Node + npm).

```sh
bun install
bun run dev        # http://localhost:5173
bun test           # unit + integration tests (synthetic fixtures)
bun run build      # static site in dist/ — host anywhere or open via a local server
bun run demo       # writes demo.bin, a tiny synthetic disc to try the app with
bun scripts/tools/probe.ts FILE... [--render N]   # lists what a scan finds and the pairing; renders song N headless
bun scripts/tools/serials.ts DIR... [--refresh]  # names your discs by serial (api.serialstation.com) into public/serials.local.json
```

The code is laid out as Bun workspaces. Each layer only imports the ones listed above it, and `bun run lint:deps` enforces that:

- `packages/disc` (`@psx/disc`) — byte helpers, ISO9660, CHD (LZMA, FLAC, CD ECC), PSF, LZS, Oddworld LVL, CD-ROM XA
- `packages/formats` (`@psx/formats`) — SEQ/SEP, VAB, VAG and driver formats (FFT, AKAO, KDT1, hMPK, SShd, AAD, MGS, WESS); `tracks.ts` merges per-track driver streams into one sequence; `timeline.ts` and `meter.ts` time a sequence
- `packages/spu` (`@psx/spu`) — ADPCM, envelope, voice, reverb, mixer
- `packages/scan` (`@psx/scan`) — finds music in disc images, PSF rips and loose files. One sweep reads the disc for signatures and hands each hit to the finder for its format family (`packages/scan/src/finders/`: sony, fft, sss, mpk, konami, akao, aad, mgs, wess, wvd)
- `src/library`, `src/player`, `src/export`, `src/audio`, `src/scan` — the app: naming and song ↔ bank pairing, sequencer and transport engine (pure TS, runs in the AudioWorklet and in tests), exports, audio output, and the Web Worker glue for scanning
- `src/ui` — canvas visualizers and panels

## Credits

The SPU behaviour (Gaussian table, envelope rules, reverb algorithm and presets) follows the [psx-spx](https://psx-spx.consoledev.net/) hardware documentation (originally by Martin Korth, nocash).

The Final Fantasy Tactics format support is ported from [VGMTrans](https://github.com/vgmtrans/vgmtrans) (zlib license, © The VGMTrans Team).

## License

MIT
