# Driver effect manifests

`data/drivers/<driver>.json` records each sound driver's "kit": the effects it has and how much of each the player runs. The Rack tab reads these files.

| Field    | Meaning                                                                       |
| -------- | ----------------------------------------------------------------------------- |
| family   | The song family it describes (`akao`, `sss`…), one file each                    |
| name     | The driver's name                                                             |
| doc      | Where the findings are written up                                             |
| effects  | One entry per effect                                                          |

Each effect has:

- `id` and `name`. An `id` that matches a Rack unit (`vib`, `trem`, `rdm`…) annotates that unit.
- `runs`: `spu` (hardware) or `driver` (software).
- `status`: `played`, `partial`, `missing` or `unknown`.
- `evidence` (optional): `verified`, `driver-code`, `game-data`, `ported` or `guess`. Leave it out when nobody has checked.
- `note` (optional): shown on the card.
- `events` (optional): show the card only for songs that send one of these, with the counts.

## What a song leaves out

Parsers count the events they skip in `Sequence.skipped`, by opcode in hex (`c4`, `fc0c`) or name (`nrpn`). Controllers the sequencer ignores count as `cc:N`. A `played` effect's `events` are ones the parser reads. Anything no effect claims shows on an "Unhandled events" card. `bun scripts/tools/events-census.ts IMAGE...` totals them by driver.

Crystal Dynamics AAD and the Sony SEQ and SSsq parsers don't count skipped events yet; only their controllers show.

## Gaps

The `sony` (libsnd) and `fft` drivers have no page of their own. For libsnd, `VagAtr`'s vibrato and portamento fields are parsed in `packages/formats/src/vab.ts` and never played. For FFT, the skipped opcodes are the argument table in `packages/formats/src/fft-track.ts`.
