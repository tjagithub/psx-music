# PSX Music

**Play the music inside your PlayStation discs, and watch how it works.**

Most PS1 soundtracks were never recordings. They are sequences and small samples that the console's sound chip played live. PSX Music finds them on a disc image, plays them through an emulation of that chip, and shows every note, voice and envelope as it sounds.

![The visualizer playing a song: a piano roll above the channel strips and the oscilloscope of each SPU voice](docs/images/visualizer.png)

It runs in any modern browser. Your files are read on your own machine and never uploaded.

## Features

- **Open a disc and press play.** Drop a disc image, a PSF rip or a folder. Songs are found, named and matched with their instruments for you.
- **Close to the console's sound.** The decoder, interpolation, envelopes and reverb follow the hardware, and the vibrato, slides and loops of many games follow their own sound drivers.
- **See inside the song.** A piano roll, channel strips with mute and solo, 24 voice oscilloscopes, a spectrogram, and a rack of the effects at work.
- **Play the instruments.** Browse samples, key ranges and envelopes, play them from your keyboard, or try a song on another sound bank.
- **More than sequences.** CD audio, XA streams, and voice clips and cutscenes with subtitles for some games.
- **Take it with you.** Export WAV, stems, MIDI, SoundFont 2, or a whole album at once.

## Quick start

**[Open PSX Music](https://tjagithub.github.io/psx-music/)** and drop in a disc image. No disc at hand? Press _Try the demo_.

To keep it as an app that also works offline, press _Install app_. In Safari on a Mac, choose _File > Add to Dock_.

To run it from the source, see [Development](docs/development.md).

## What it plays

**Files:** `.bin`/`.img` (with `.cue`), `.iso`, `.chd` and `.ecm` images, PSF and MiniPSF rips, and loose `.seq`, `.sep`, `.vab`, `.vh` + `.vb` and `.vag` files.

**Games:** most games that use Sony's standard sound library (SEQ and VAB), unless they compress it, plus these with formats of their own:

| Studio           | Games                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------- |
| Square           | Final Fantasy VII, Final Fantasy Tactics, Parasite Eve, Parasite Eve 2                        |
| Konami           | Metal Gear Solid, Metal Gear Solid 2 (PS2), Silent Hill, Silent Hill 2 (PS2), Vandal Hearts 2 |
| Sony             | Ape Escape, Hungry Ghosts (PS2)                                                               |
| FromSoftware     | King's Field IV (PS2)                                                                         |
| Crystal Dynamics | Legacy of Kain: Soul Reaver                                                                   |
| Whoopee Camp     | Tombi!                                                                                        |
| Williams         | PSX Doom (demo)                                                                               |

Other games with their own sound engine, such as Final Fantasy VIII and IX, don't play yet. [Supported games and files](docs/supported-games.md) has the details and the limits.

## Documentation

- [User guide](docs/guide.md): opening files, sound banks, reverb, views, exports and shortcuts
- [Supported games and files](docs/supported-games.md): what works, what doesn't, and the notes on each format
- [Playback accuracy](docs/playback.md): what is emulated and where the rules come from
- [Development](docs/development.md): commands, tools and code layout

## Credits

The sound chip emulation follows the [psx-spx](https://psx-spx.consoledev.net/) hardware documentation, originally by Martin Korth (nocash). Final Fantasy Tactics, AKAO and Konami KDT1 support started from [VGMTrans](https://github.com/vgmtrans/vgmtrans) (zlib license, © The VGMTrans Team). Disc titles come from [redump.info](https://redump.info/about), which considers its metadata public domain.

## License

[MIT](LICENSE). No game data is included.
