#!/bin/bash
# Usage: to-chd.sh DIR. Makes a CHD beside each .cue and checks it round-trips; deletes no originals.
set -u
tmp=$(mktemp -d "$1/.chd-check.XXXXXX") || exit 1
trap 'rm -rf "$tmp"' EXIT
find "$1" -type f -iname '*.cue' | sort | while IFS= read -r cue; do
  dir=$(dirname "$cue"); chd="${cue%.*}.chd"
  [ -e "$chd" ] || chdman createcd -i "$cue" -o "$chd" >/dev/null 2>&1 </dev/null || { rm -f "$chd"; echo "FAIL create: $cue"; continue; }
  chdman extractcd -f -i "$chd" -o "$tmp/x.cue" -ob "$tmp/x.bin" >/dev/null 2>&1 </dev/null || { echo "FAIL extract: $cue"; continue; }
  if sed -n 's/^ *FILE "\(.*\)" BINARY.*/\1/p' "$cue" | while IFS= read -r f; do cat "$dir/$f"; done | cmp -s - "$tmp/x.bin"
  then echo "OK: $cue"; else echo "DIFF: $cue"; fi
done
