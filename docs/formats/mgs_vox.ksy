meta:
  id: mgs_vox
  title: Metal Gear Solid VOX.DAT and DEMO.DAT chunk stream
  endian: le
  bit-endian: le
doc: |
  The user data of the file, not raw sectors. Sources: docs/konami-mgs.md (worked out from the
  PAL discs). psx-spx (cdromfileformats.md) gives only the start bytes and the 01 chunk.
seq:
  - id: clips
    type: clip
    repeat: eos
types:
  clip:
    seq:
      - id: chunks
        type: chunk
        repeat: until
        repeat-until: _.type == 0xf0
      - id: padding
        size: (2048 - _io.pos % 2048) % 2048
  chunk:
    seq:
      - id: type
        type: u1
      - id: len_chunk
        type: b24
        doc: Includes this 4-byte header.
      - id: body
        size: len_chunk - 4
        type:
          switch-on: type
          cases:
            0x02: audio_header
            0x03: subtitles
            0x10: marker
  marker:
    seq:
      - id: following
        type: u4
        doc: 1 audio, 3 subtitles, 5 animation.
  audio_header:
    seq:
      - id: audio_bytes
        type: u4be
      - id: unknown
        type: u2be
        doc: 0x3FFF, perhaps a volume.
      - id: pitch
        type: u2be
      - id: channels
        type: u1
      - id: one
        type: u1
  subtitles:
    seq:
      - id: window_start
        type: u4
        doc: The entries of this chunk start from here.
      - id: window_end
        type: u4
        doc: 0x7FFFFFFF in a clip's last subtitle chunk.
      - id: sixteen
        contents: [0x10, 0]
      - id: ofs_entries
        type: u2
    instances:
      entries:
        pos: ofs_entries
        type: entry
        repeat: until
        repeat-until: _.len_entry == 0
  entry:
    seq:
      - id: len_entry
        type: u4
        doc: 0 on the last entry.
      - id: start
        type: u4
      - id: duration
        type: u4
      - id: zero
        type: u4
      - id: text
        size: "len_entry == 0 ? _io.size - _io.pos : len_entry - 16"
