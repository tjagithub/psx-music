# Sunsoft Hard Edge

Hard Edge (_T.R.A.G._ outside Japan) plays its music and effects with Sony's libsnd, but it packs the files its own way. These notes come from the demo on the Tokyo Game Show '98 Autumn Sunsoft disc. Offsets are in its files. The full game was not checked.

## The LZ

The data is made of 16-bit units, and a u32 with the unpacked size comes first. A flag word precedes each 16 units, high bit first:

- 1: the unit is copied as it is.
- 0: the unit's top 12 bits are a distance back in units, and the low 4 bits are a length minus 2.
- 0, with a unit of 0: the data ends.

## Songs: `SOUND/ROOM_VB.BIN`

Each of the 15 songs starts on a sector with a count (2) and two offsets. One part is the VB, and the other is a packed VH and SEQ. In the 3 songs whose VB comes second, it is cut after 100,000 bytes and goes on at the next sector. The game reads the two pieces separately (`0x800463d8` in `EDGE.EXE`).

## Rooms: `BGDATA/RM_PACK.BIN`

Each room is code and data that loads at `0x80167ea0`. `EDGE.EXE` has the first sector of each room in a table at `0x80012ed0` (0x70 entries).

A room holds plain VHs, and its code loads their samples from `ROOM_VB.BIN` or `MODEL/MDL_PACK.BIN`. The code adds a sector to the start of the pack (`addiu a0,v0,SECTOR`) and sets the size (`li a1,SIZE`), which is the size of the VH's samples. The scanner looks for that pair of instructions, nearest to the VH first, and takes the pack where the ends of the samples fall right.

`bun scripts/re/hard-edge/rooms.ts IMAGE` lists the code for each bank. The read for `0x942D9C` is in `EDGE.EXE`, at `0x8002cd00`. `EDGE.EXE` also holds a bank of its own, whose samples are in `PRG/PLAYER/ALE_PACK.BIN` (sector 0x5c, set at file offset `0x6818`). Four banks have no matching read, so the scanner takes the only sector where every sample ends right:

- `0x37963C` and `0xBDE0FC`: the room code reads that sector (0x61), but with a larger size, `0x93a0`.
- `0x18AEB00` and `0x1FDCBE8`: unverified, as no code was found that reads them.

The songs right after a VH open with that bank: `0x538` uploads the bank at `0x80125dbc`, and the next call passes its number and the songs' address to libsnd. One song, the second at `0x1C9C470`, uses programs that its bank does not have, so another bank is suggested for it.

## Demo scenes: `PRG/PLAYER/DEMOPACK.BIN`

A box starts on a sector with a count (2 or 3) and the offsets of a VB, a packed VH and, if the count is 3, a plain SEQ. The code at `0x3f0f0` loads three of them. The box at `0x96800` has no end mark in its packed VH, which still unpacks to its full size.
