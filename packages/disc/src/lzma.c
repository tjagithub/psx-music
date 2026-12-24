// Raw LZMA decoder (no header; lc 3, lp 0, pb 2), written from the public-domain LZMA specification.
// Compiled into lzma-wasm.ts: after a change, run bun scripts/tools/build-lzma.ts
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
#define INLINE static inline __attribute__((always_inline))
#ifdef __wasm__
#define EXPORT(name) __attribute__((export_name(name)))
#define CONTRACT(rule)
#else // scripts/tools/fuzz-lzma.ts builds it natively, with the contracts checked
#include <assert.h>
#define EXPORT(name)
#define CONTRACT(rule) assert(rule)
#endif

#define END_MARKER 0xffffffffu

// Offsets of the models in `probs`.
enum {
  IS_MATCH = 0,
  IS_REP = 192,
  IS_REP_G0 = 204,
  IS_REP_G1 = 216,
  IS_REP_G2 = 228,
  IS_REP0_LONG = 240,
  POS_SLOT = 432,
  POS_SPEC = 688,
  ALIGN = 803,
  MATCH_LEN = 819,
  REP_LEN = 1333,
  LITERAL = 1847,
  PROBS = LITERAL + (0x300 << 3)
};
static u16 probs[PROBS];

typedef struct {
  const u8 *in, *end;
  u32 range, code;
} Coder;

typedef struct {
  Coder c;
  u8 *out;
  u32 pos, state;
  u32 rep0, rep1, rep2, rep3;
} Stream;

INLINE void shift(Coder *c) {
  c->code = (c->code << 8) | (c->in < c->end ? *c->in : 0);
  c->in++;
}

INLINE void normalize(Coder *c) {
  if (__builtin_expect(c->range < (1u << 24), 0)) {
    c->range <<= 8;
    shift(c);
  }
}

// Masks replace the branch on the decoded bit, which a CPU cannot predict.
INLINE u32 bit(Coder *c, u16 *p) {
  u32 prob = *p;
  u32 bound = (c->range >> 11) * prob;
  u32 b = c->code >= bound;
  u32 mask = -b;
  c->range = bound + (mask & (c->range - 2 * bound));
  c->code -= bound & mask;
  *p = prob + ((int)((b ? 31 : 2048) - prob) >> 5);
  normalize(c);
  return b;
}

INLINE u32 tree(Coder *c, u16 *p, u32 sym, u32 limit) {
  while (sym < limit) sym = (sym << 1) | bit(c, p + sym);
  return sym;
}

INLINE u32 reverse(Coder *c, u16 *p, u32 n) {
  u32 m = 1, sum = 0;
  for (u32 i = 0; i < n; i++) {
    u32 b = bit(c, p + m);
    m = (m << 1) | b;
    sum |= b << i;
  }
  return sum;
}

INLINE u32 direct(Coder *c, u32 n) {
  u32 sum = 0;
  while (n--) {
    c->range >>= 1;
    u32 b = c->code >= c->range;
    c->code -= c->range & -b;
    sum = (sum << 1) | b;
    normalize(c);
  }
  return sum;
}

INLINE u32 length(Coder *c, u16 *p, u32 ps) {
  if (!bit(c, p)) return tree(c, p + 2 + ps * 8, 1, 8) - 8;
  if (!bit(c, p + 1)) return tree(c, p + 130 + ps * 8, 1, 8);
  return tree(c, p + 258, 1, 256) - 256 + 16;
}

INLINE u32 distance(Coder *c, u32 len) {
  u32 slot = tree(c, probs + POS_SLOT + ((len < 3 ? len : 3) << 6), 1, 64) - 64;
  if (slot < 4) return slot;
  u32 n = (slot >> 1) - 1;
  u32 dist = (2 | (slot & 1)) << n;
  if (slot < 14) return dist + reverse(c, probs + POS_SPEC + dist - slot, n);
  dist += direct(c, n - 4) << 4;
  return dist + reverse(c, probs + ALIGN, 4);
}

// Literal bits decoded against the byte at rep0, until the two first differ.
INLINE u32 matched(Coder *c, u16 *p, u32 match) {
  u32 sym = 1;
  do {
    u32 m = (match >> 7) & 1;
    match <<= 1;
    u32 b = bit(c, p + ((1 + m) << 8) + sym);
    sym = (sym << 1) | b;
    if (m != b) break;
  } while (sym < 0x100);
  return sym;
}

INLINE void literal(Stream *s) {
  u32 prev = s->pos ? s->out[s->pos - 1] : 0, state = s->state;
  CONTRACT(state < 7 || s->rep0 < s->pos);
  u16 *p = probs + LITERAL + 0x300 * (prev >> 5);
  u32 sym = state >= 7 ? matched(&s->c, p, s->out[s->pos - s->rep0 - 1]) : 1;
  s->out[s->pos++] = tree(&s->c, p, sym, 0x100);
  s->state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
}

// Moves one of the older distances to the front. The second bit is only coded after a 1.
INLINE void promote(Stream *s) {
  u32 state = s->state, dist;
  u32 from = bit(&s->c, probs + IS_REP_G1 + state) ? 2 + bit(&s->c, probs + IS_REP_G2 + state) : 1;
  switch (from) {
    case 1:
      dist = s->rep1;
      break;
    case 2:
      dist = s->rep2;
      s->rep2 = s->rep1;
      break;
    default:
      dist = s->rep3;
      s->rep3 = s->rep2;
      s->rep2 = s->rep1;
  }
  s->rep1 = s->rep0;
  s->rep0 = dist;
}

// A match at a recent distance: how many bytes to copy.
INLINE u32 repeat(Stream *s, u32 ps) {
  u32 state = s->state;
  if (bit(&s->c, probs + IS_REP_G0 + state)) promote(s);
  else if (!bit(&s->c, probs + IS_REP0_LONG + (state << 4) + ps)) {
    s->state = state < 7 ? 9 : 11;
    return 1;
  }
  s->state = state < 7 ? 8 : 11;
  return length(&s->c, probs + REP_LEN, ps) + 2;
}

// A match at a new distance: how many bytes to copy.
INLINE u32 match(Stream *s, u32 ps) {
  s->rep3 = s->rep2;
  s->rep2 = s->rep1;
  s->rep1 = s->rep0;
  s->state = s->state < 7 ? 7 : 10;
  u32 len = length(&s->c, probs + MATCH_LEN, ps);
  s->rep0 = distance(&s->c, len);
  return len + 2;
}

INLINE void copy(Stream *s, u32 len, u32 size) {
  u32 pos = s->pos;
  CONTRACT(pos < size && s->rep0 < pos);
  u32 stop = size - pos < len ? size : pos + len;
  for (; pos < stop; pos++) s->out[pos] = s->out[pos - s->rep0 - 1];
  s->pos = pos;
}

#ifdef __wasm__
extern u8 __heap_base;
/** Where free memory starts: the caller puts its two buffers there. */
EXPORT("heap") u8 *heap(void) { return &__heap_base; }
#endif

/** Fills out[0, size) from in[0, n), any bytes at all; the two must not overlap.
 * Returns 1 if a match starts before the output does; 0 does not prove the data is right. */
EXPORT("decode") int decode(const u8 *in, u32 n, u8 *out, u32 size) {
  CONTRACT(in + n <= out || out + size <= in);
  for (u32 i = 0; i < PROBS; i++) probs[i] = 1024;
  Stream s = {{in + 1, in + n, -1, 0}, out};
  for (int i = 0; i < 4; i++) shift(&s.c);
  while (s.pos < size) {
    u32 ps = s.pos & 3;
    if (!bit(&s.c, probs + IS_MATCH + (s.state << 4) + ps)) {
      literal(&s);
      continue;
    }
    u32 len = bit(&s.c, probs + IS_REP + s.state) ? repeat(&s, ps) : match(&s, ps);
    if (s.rep0 >= s.pos) return s.rep0 != END_MARKER;
    copy(&s, len, size);
  }
  CONTRACT(s.pos == size);
  return 0;
}
