meta:
  id: mgs_radio
  title: Metal Gear Solid RADIO.DAT codec call scripts
  endian: be
doc: |
  Sources: docs/konami-mgs.md. psx-spx (cdromfileformats.md) gives the 9-byte call header and
  size; the command nesting below was read from the PAL data.
seq:
  - id: calls
    type: call
    repeat: eos
types:
  call:
    seq:
      - id: frequency
        type: u2
        doc: Times 100 (14085 is 140.85).
      - id: unknown
        size: 6
      - id: script
        type: block
  block:
    seq:
      - id: magic
        contents: [0x80]
      - id: len_block
        type: u2
        doc: Counts itself.
      - id: body
        size: len_block - 2
        type: commands
  commands:
    seq:
      - id: items
        type: command
        repeat: until
        repeat-until: _.marker == 0
  command:
    seq:
      - id: marker
        type: u1
        valid:
          any-of: [0, 0xff]
      - id: type
        type: u1
        if: marker == 0xff
      - id: len_command
        type: u2
        if: marker == 0xff
        doc: Counts itself.
      - id: body
        if: marker == 0xff
        size: len_command - 2
        type:
          switch-on: type
          cases:
            0x02: voice
            0x10: branch
            0x30: random
  random:
    seq:
      - id: total_weight
        type: u2
      - id: choices
        type: choice
        repeat: until
        repeat-until: _.marker == 0
  choice:
    seq:
      - id: marker
        type: u1
        valid:
          any-of: [0, 0x31]
      - id: weight
        type: u2
        if: marker == 0x31
      - id: script
        type: block
        if: marker == 0x31
  voice:
    seq:
      - id: clip_sector
        type: u4
        doc: Sector offset of the clip in VOX.DAT.
      - id: script
        type: block
  branch:
    seq:
      - id: condition
        type: expression
      - id: then
        type: block
      - id: arms
        type: arm
        repeat: until
        repeat-until: _.marker == 0
  arm:
    seq:
      - id: marker
        type: u1
        valid:
          any-of: [0, 0xff]
      - id: kind
        type: u1
        if: marker == 0xff
        valid:
          any-of: [0x11, 0x12]
        doc: 0x11 else, 0x12 else-if. Neither has a command length.
      - id: condition
        type: expression
        if: marker == 0xff and kind == 0x12
      - id: script
        type: block
        if: marker == 0xff
  expression:
    seq:
      - id: magic
        contents: [0x30]
      - id: len_expression
        type: u1
        doc: Counts itself.
      - id: body
        size: len_expression - 1
