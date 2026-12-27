# Whoopee Camp WVD (Tombi!)

The songs are plain `.SEQ` files and the banks are plain VABs inside `.WVD` files. The game's program, `MAIN0.EXE`, says which belong together and which reverb each area has. Code: `packages/scan/src/finders/wvd.ts`.

## .WVD file

The u32 at 0 is 0x0C, the offset of a table of u32 values. The first value is the size of the table. Each value is where a sample body starts, counted from the table, and the last is the end of the last body.

The first bank of a file holds the music. The ones after it hold effects. A file with a single sample (the logo's voice) is listed as that sample.

## Tables in the program

The scanner searches the program for both tables, so their addresses are not fixed.

- **Song and bank:** pairs of 8-byte entries, bank first, then song. An entry is the disc position (BCD minute, second, frame, then one byte) and the u32 file size.
- **Reverb:** 20 pointers to the depth bytes of each area, which lie just before them, then 20 u32 reverb modes (1 to 9). An area has one depth byte for each sub-area. The register value is the byte << 8.

`S_AR023.SEQ` plays in area 2, sub-area 3. Songs with other names use area 0's setting.

## Unverified

Area 0's setting for songs without an area in their name.
