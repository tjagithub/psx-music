# Supported games and files

## Files

| File                                          | Notes                                                                                                                   |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `.bin`, `.img`                                | Raw 2352-byte sectors, Mode 1 or 2. Add the `.cue` for exact CD audio tracks.                                           |
| `.iso`                                        | 2048-byte sectors                                                                                                       |
| `.chd`                                        | MAME v5 CD and DVD images with LZMA, Deflate and FLAC hunks. No parent CHDs and no zstd.                                |
| `.ecm`                                        | Read directly, without unpacking it first                                                                               |
| PSF, MiniPSF                                  | The program is decompressed and scanned for SEQ and VAB data, not emulated. Rips with an unsupported driver won't play. |
| `.spum`                                       | [Music packs](guide.md#music-packs) made by this project                                                                |
| `.seq`, `.sep`, `.vab`, `.vh` + `.vb`, `.vag` | Loose files, or any raw dump that contains them                                                                         |

## Games and sound engines

| Engine                          | Games                                        | What plays                                              | Notes                                        |
| ------------------------------- | -------------------------------------------- | ------------------------------------------------------- | -------------------------------------------- |
| Sony libsnd (SEQ/SEP, VAB, VAG) | Most that use Sony's standard library        | Music and samples                                       | [Accuracy](playback.md)                      |
| Sony `SShd`/`SSsq`              | Ape Escape, Alundra 2 (demo)                 | Music                                                   | [sony-sss-driver.md](sony-sss-driver.md)     |
| Sony EXST                       | Hungry Ghosts (PS2)                          | Streamed music, ambience and voice, with subtitles      | [sony-exst.md](sony-exst.md)                 |
| Sony libsnd, packed             | Hard Edge (demo)                             | Music and sound effects                                 | [sunsoft-hard-edge.md](sunsoft-hard-edge.md) |
| Square AKAO, versions 1 and 2   | Final Fantasy VII, Parasite Eve              | Music                                                   | [square-akao.md](square-akao.md)             |
| Square `smds`/`dwds`            | Final Fantasy Tactics                        | Music                                                   | [square-fft.md](square-fft.md)               |
| Square `hMPK`                   | Parasite Eve 2                               | Music                                                   | [square-pe2.md](square-pe2.md)               |
| Konami KCET                     | Vandal Hearts 2, Silent Hill                 | Music and sound effects                                 | [konami-vh2.md](konami-vh2.md)               |
| Konami KCET (PS2)               | Silent Hill 2                                | Music, effect sequences and streams                     | [konami-sh2.md](konami-sh2.md)               |
| Sony modmidi/modhsyn            | King's Field IV (PS2)                        | Music, sound effect samples and the title stream        | [kings-field-4.md](kings-field-4.md)         |
| Konami MGS                      | Metal Gear Solid                             | Music, voice, cutscenes and codec calls, with subtitles | [konami-mgs.md](konami-mgs.md)               |
| Konami MGS2                     | Metal Gear Solid 2 (PS2)                     | Music, voice and cutscenes, with subtitles              | [konami-mgs2.md](konami-mgs2.md)             |
| Crystal Dynamics AAD            | Legacy of Kain: Soul Reaver                  | One song for each game state that sounds different      | [crystal-aad.md](crystal-aad.md)             |
| Whoopee Camp `.WVD`             | Tombi!                                       | Music, with the reverb of each area                     | [whoopee-wvd.md](whoopee-wvd.md)             |
| Williams WESS                   | PSX Doom (demo), Mortal Kombat 3, Robotron X | Doom: music and effects. The others: effects only       | [williams-wess.md](williams-wess.md)         |

Without the whole disc, open these together:

- **Final Fantasy Tactics**: the MiniPSF rips and their `.psflib`, which holds the samples.
- **Metal Gear Solid 2**: `VOX.DAT` and `CODEC.DAT`, so that the voice is grouped by codec contact. The cutscenes are in `DEMO.DAT` and `MOVIE.DAT`.

## CD audio

Red Book tracks stream straight from the image.

## XA audio

XA-ADPCM streams come from `.XA` files, `.STR` movies and any other file with Form 2 audio sectors. There is one entry per channel and stream, also for movies packed into one file, such as `ZMOVIE.STR` in Metal Gear Solid.

- Streams shorter than 10 seconds are not listed, as most are speech. A movie's only soundtrack is listed from 2 seconds.
- In a CHD, the soundtrack of a movie, or of a large file that is mostly not audio, has an estimated length until you play it. Finding the exact end would mean decompressing the whole file.

## Not supported

- Other games with their own sound engine, such as the later AKAO versions (Final Fantasy VIII and IX) and many Konami and Namco titles.
- Compressed archives, except the LZS files of Final Fantasy VII and the packs of Hard Edge.
