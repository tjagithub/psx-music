# psx-music

## Scripts

- `scripts/tools/`: reusable tools that run on any disc. Committed.
- `scripts/re/<game>/`: probes that explain a format finding. Committed.
- `scripts/tmp-*`: one-off checks. Ignored by git.
- `scripts/samples/`: the sample-CD matching pipeline.

Write scripts here, not in `/tmp`. They take disc paths as arguments. `/tmp` holds only output that can be rebuilt.
