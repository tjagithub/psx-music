# psx-music

## Scripts

- `scripts/tools/`: reusable tools, mostly for any disc (plus fixture and demo makers). Committed.
- `scripts/re/<game>/`: probes that explain a format finding. Committed. The generic Sony SSsq probes sit loose in `scripts/re/`.
- `scripts/tmp-*`: one-off checks. Ignored by git.
- `scripts/samples/`: the sample-CD matching pipeline (TypeScript and Python).

Write scripts here, not in `/tmp`. They take disc paths as arguments. `/tmp` holds only output that can be rebuilt.

## Reverse engineering

- Take song, bank and drum mappings from the game's data or executable, and cite the file and offset. Dates, names and related games are only leads.
- Check which executable the game really loads before comparing drivers (MGS uses `MGS/MGS1.EXE`, not the boot file).
- Mark anything guessed as unverified in the driver's doc and in the summary.

## Finishing

- Format only the files you changed, and run `bun run lint`.
- Add anything only an ear can confirm to `docs/ear-checks.md`: disc, song, what to listen for.
