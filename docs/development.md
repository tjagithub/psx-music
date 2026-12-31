# Development

You need [Bun](https://bun.sh).

```sh
git clone https://github.com/tjagithub/psx-music.git
cd psx-music
bun install
bun run dev
```

| Command                   | What it does                                              |
| ------------------------- | --------------------------------------------------------- |
| `bun run dev`             | Starts the app on <http://localhost:5173>                 |
| `bun test`                | Runs the unit and integration tests on synthetic fixtures |
| `bun run build`           | Checks the types and writes a static site to `dist/`      |
| `bun run lint`            | Lints the code                                            |
| `bun run lint:deps`       | Checks that each layer imports only what it may           |
| `bun run lint:complexity` | Finds functions that are too complex                      |
| `bun run format`          | Formats the code                                          |
| `bun run demo`            | Rewrites `public/demo.bin`, the app's demo disc           |

`dist/` can be hosted anywhere, or opened through a local server.

## Publish the site

Pushing a tag that starts with `v` tests, builds and publishes the site to GitHub Pages (`.github/workflows/pages.yml`). The build also writes `sw.js`, a service worker that keeps the app for offline use. An open app changes to a new version after all its windows are closed.

This needs two settings in the GitHub repository, once:

- **Pages:** set the source to _GitHub Actions_.
- **Environments > github-pages:** allow the tag pattern `v*`. By default only `main` may publish.

## Tools

- `bun scripts/tools/probe.ts FILE... [--render N]` lists what a scan finds and which bank each song gets. `--render` renders song N without a browser.
- `bun scripts/tools/replay.ts check` checks the scanner against recordings of real discs. Make them first with `replay.ts record IMAGE...`.
- `bun scripts/tools/renders.ts check [IMAGE...]` checks that songs still sound the same, for a set that covers each driver's features. It plays the same recordings, and needs the MGS2 image for its songs. If a change is meant, store it with `accept`. `pick` chooses the songs again.
- `bun scripts/tools/events-census.ts IMAGE...` totals the events that the parsers skip.
- `bun scripts/tools/spum.ts OUT.spum IMAGE...` makes a [music pack](guide.md#music-packs) and checks that it sounds the same.
- `bun scripts/tools/titles.ts DAT...` rebuilds `data/redump/titles.json`, the disc titles by serial that ship with the app. Download the PlayStation and PlayStation 2 datfiles by hand from [redump.info](https://redump.info/downloads), which asks tools not to fetch them.
- `bun scripts/tools/serials.ts DIR... [--refresh]` adds developers and publishers for your own discs in `public/serials.local.json`. It looks the serials up on `api.serialstation.com`.

`scripts/re/` holds the probes behind the format notes, one folder per game.

## Code layout

The code is a set of Bun workspaces. Each layer imports only the ones above it in this table, and `packages/scan` doesn't use `packages/spu`.

| Layer                     | What it holds                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/disc`           | Byte helpers, ISO9660, CHD (LZMA, FLAC, CD ECC), PSF, LZS, the LZ of Hard Edge, Oddworld LVL and CD-ROM XA                                        |
| `packages/formats`        | Parsers for SEQ, VAB, VAG and the game drivers. `tracks.ts` merges per-track streams into one sequence, and `timeline.ts` and `meter.ts` time it. |
| `packages/spu`            | ADPCM, envelopes, voices, reverb and the mixer                                                                                                    |
| `packages/scan`           | Finds music in disc images, PSF rips and loose files                                                                                              |
| `src/library`             | Names, and pairs songs with banks                                                                                                                 |
| `src/player`              | Sequencer and transport. Pure TypeScript, so it runs in the AudioWorklet and in tests.                                                            |
| `src/export`, `src/audio` | Exports and audio output                                                                                                                          |
| `src/scan`                | Runs the scanner in Web Workers                                                                                                                   |
| `src/ui`                  | Canvas visualizers and panels                                                                                                                     |

## How a scan works

One sweep reads the disc for signatures and hands each hit to the finder of its format family, in `packages/scan/src/finders/`. A format needs a parser in `packages/formats`, a finder, and an effect manifest in `data/drivers/` (see [Driver effect manifests](drivers.md)). If its driver mixes, bends or modulates in its own way, add a `SoundDriver` in `src/player/drivers/` and choose it in `index.ts`. Write up its layout in `docs/` and link it from [Supported games and files](supported-games.md).

A VB body is padded to a sector boundary after its VH on some discs. The scanner finds it by checking where the sample end flags fall. Many samples end with a filler block (`00 07`) after the end flag, so a start 16 bytes too early also passes that check. The scanner then moves on a block if the samples would begin with filler.
