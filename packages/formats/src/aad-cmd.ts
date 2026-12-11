// The "FF cmd len data" commands of AAD sequences. See docs/crystal-aad.md.
import {u24be} from "@psx/disc/bytes";
import {type AadDriver, type AadSlot, type AadTrack, labelAt, mask16} from "./aad-slot";

const [PARAM1, PARAM3] = [0x41, 0x43];

/** Conditions of the branch commands 39 to 40: variable, value, label. */
const TESTS: ((a: number, b: number) => boolean)[] = [
  (a, b) => a === b,
  (a, b) => a !== b,
  (a, b) => a < b,
  (a, b) => a > b,
  (a, b) => a <= b,
  (a, b) => a >= b,
  (a, b) => (a & b) !== 0,
  (a, b) => (a & b) === 0,
];

/** Arithmetic of the variable commands 35 to 38: value, variable. */
const MATH: ((a: number, b: number) => number)[] = [
  (a, b) => a + b,
  (a, b) => a - b,
  (a, b) => a | b,
  (a, b) => a & ~b,
];

type Command = (m: AadDriver, s: AadSlot, t: AadTrack, p: Uint8Array) => void;

const selected = (m: AadDriver, s: AadSlot): AadSlot => m.slots[s.slot];

/** Puts a setting on the selected slot's channel, and on its notes that sound. */
const setLive =
  (field: "vol" | "pan"): Command =>
  (m, s, _t, p) => {
    const to = selected(m, s);
    to[field][s.ch] = p[0];
    m.refresh(to, s.ch);
  };

/** Reads a value of the selected slot into a variable. */
const read =
  (get: (to: AadSlot, ch: number, m: AadDriver) => number): Command =>
  (m, s, _t, p) =>
    m.setVar(p[0], get(selected(m, s), s.ch, m));

const flag =
  (field: "untransposed" | "sustain", on: boolean): Command =>
  (m, s) => {
    const to = selected(m, s);
    if (on) to[field] |= 1 << s.ch;
    else to[field] &= ~(1 << s.ch);
  };

function loopEnd(_m: AadDriver, _s: AadSlot, t: AadTrack): void {
  const l = t.loops.at(-1);
  if (!l) return;
  if (l.count && !--l.count) t.loops.pop();
  else t.pos = l.pos;
}

const COMMANDS: Record<number, Command> = {
  0x00: (_m, s, _t, p) => {
    if (p[0] < 16) s.ch = p[0];
  },
  0x01: (m, s, _t, p) => {
    if (p[0] < m.slots.length) s.slot = p[0];
    else if (p[0] === 127) s.slot = s.index;
  },
  0x02: (m, s, _t, p) => m.assign(selected(m, s), p[0]),
  0x05: (m, s, _t, p) => m.setTempo(selected(m, s), u24be(p, 0)),
  0x06: (m, s, _t, p) => m.setTempo(selected(m, s), m.bank.seqs[p[0]]?.tempo ?? 0),
  0x07: (m, s, _t, p) => {
    const to = selected(m, s);
    if (p[0]) m.setTempo(to, Math.floor((to.tempo * 100) / p[0]));
  },
  0x08: (m, s) => m.start(selected(m, s)),
  0x09: (m, s) => m.stop(selected(m, s)),
  0x0a: (m, s) => m.pause(selected(m, s)),
  0x0b: (m, s) => m.resume(selected(m, s)),
  0x0e: (m, s, _t, p) => {
    const to = selected(m, s);
    to.volume = p[0];
    for (let c = 0; c < 16; c++) m.refresh(to, c);
  },
  0x10: setLive("vol"),
  0x11: setLive("pan"),
  0x12: (m, s) => m.muteChannels(selected(m, s), 1 << s.ch),
  0x13: (m, s) => m.unmuteChannels(selected(m, s), 1 << s.ch),
  0x14: (m, s, _t, p) => m.muteChannels(selected(m, s), mask16(p)),
  0x15: (m, s, _t, p) => m.unmuteChannels(selected(m, s), mask16(p)),
  0x1a: (m, s, _t, p) => {
    selected(m, s).prog[s.ch] = p[0];
  },
  0x1c: (m, s, _t, p) => {
    selected(m, s).transpose[s.ch] = (p[0] << 24) >> 24;
  },
  0x1d: flag("untransposed", true),
  0x1e: flag("untransposed", false),
  0x22: read((to, _ch, m) => (to.seq ? m.bank.seqs.indexOf(to.seq) : 0)),
  0x23: read((to) => (to.tempo ? Math.round(60_000_000 / to.tempo) : 0)),
  0x24: read((to) => +to.running),
  0x25: read((to) => to.volume),
  0x27: read((to, ch) => to.vol[ch]),
  0x28: read((to, ch) => to.pan[ch]),
  0x29: read((to, ch) => (to.mute >> ch) & 1),
  0x2c: read((to, ch) => to.prog[ch]),
  0x2e: (_m, _s, t, p) => {
    if (t.loops.length < 4) t.loops.push({pos: t.pos, count: p[0]});
  },
  0x2f: loopEnd,
  0x32: (m, _s, t, p) => {
    t.pos = labelAt(m.bank, t, p[0]);
  },
  0x33: (m, _s, _t, p) => m.setVar(p[1], p[0]),
  0x34: (m, _s, _t, p) => m.setVar(p[1], m.getVar(p[0])),
  0x44: (m, s) => m.stop(s),
  0x48: (m, s, t, p) => {
    const to = selected(m, s);
    const other = to.tracks[s.tracks.indexOf(t)];
    if (other) other.pos = labelAt(m.bank, other, p[0]);
  },
  0x49: flag("sustain", true),
  0x4a: flag("sustain", false),
  0x4b: (m, s, _t, p) => {
    m.unmuteChannels(selected(m, s), ~mask16(p) & 0xffff);
    m.muteChannels(selected(m, s), mask16(p));
  },
  0x4c: (m, s, _t, p) => {
    selected(m, s).delayed |= mask16(p);
  },
  0x4d: (m, s, _t, p) => {
    const to = selected(m, s);
    to.delayed &= ~mask16(p);
    m.muteChannels(to, to.delayedMute & mask16(p));
    m.unmuteChannels(to, to.delayedUnmute & mask16(p));
  },
};

/** Runs one command; p holds its data bytes. */
export function aadCommand(
  m: AadDriver,
  s: AadSlot,
  t: AadTrack,
  cmd: number,
  p: Uint8Array,
): void {
  if (cmd >= PARAM1 && cmd <= PARAM3) {
    t.indirect |= 1 << (cmd - PARAM1);
    return;
  }
  for (let i = 0; i < 3; i++) if ((t.indirect >> i) & 1 && i < p.length) p[i] = m.getVar(p[i]);
  t.indirect = 0;
  if (cmd >= 0x35 && cmd <= 0x38) m.setVar(p[1], MATH[cmd - 0x35](m.getVar(p[1]), p[0]) & 0xff);
  else if (cmd >= 0x39 && cmd <= 0x40) {
    if (TESTS[cmd - 0x39](m.getVar(p[0]), p[1])) t.pos = labelAt(m.bank, t, p[2]);
  } else COMMANDS[cmd]?.(m, s, t, p);
}
