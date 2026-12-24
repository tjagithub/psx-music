// Runs lzma.c on damaged streams; built with sanitizers by fuzz-lzma.ts. Arguments: STREAMS RUNS
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../../packages/disc/src/lzma.c"

typedef struct {
  const u8 *src;
  u32 n, size;
} Sample;

static unsigned long long seed = 88172645463325252ull;
static u32 below(u32 n) {
  seed ^= seed << 13;
  seed ^= seed >> 7;
  seed ^= seed << 17;
  return n ? (u32)(seed >> 11) % n : 0;
}

// Buffers of the exact size, so that one byte too far is caught.
static int run(const u8 *src, u32 n, u32 size) {
  u8 *in = malloc(n), *out = malloc(size);
  memcpy(in, src, n);
  int refused = decode(in, n, out, size);
  free(in);
  free(out);
  return refused;
}

enum { CHANGED, CUT, NOISE, RESIZED, KINDS };
static const char *names[] = {"bytes changed", "cut short", "noise", "wrong size"};

static int damaged(Sample s, u32 kind) {
  u8 *t = malloc(s.n + 1);
  memcpy(t, s.src, s.n);
  u32 n = kind == CUT ? below(s.n) : s.n;
  u32 size = kind == RESIZED ? below(s.size * 2) : s.size;
  u32 hits = kind == NOISE ? s.n : kind == CUT ? 0 : 1 + below(8);
  for (u32 i = 0; i < hits; i++) t[kind == NOISE ? i : below(s.n)] = below(256);
  int refused = run(t, n, size);
  free(t);
  return refused;
}

int main(int argc, char **argv) {
  if (argc != 3) return 2;
  FILE *f = fopen(argv[1], "rb");
  if (!f) return 2;
  Sample *all = 0;
  u32 count = 0, head[2], refused[KINDS] = {0}, bad = 0;
  while (fread(head, 4, 2, f) == 2) {
    u8 *src = malloc(head[0]);
    if (fread(src, 1, head[0], f) != head[0]) return 2;
    all = realloc(all, (count + 1) * sizeof(Sample));
    all[count++] = (Sample){src, head[0], head[1]};
  }
  if (!count) return 2;
  for (u32 i = 0; i < count; i++) bad += run(all[i].src, all[i].n, all[i].size);
  printf("%u good streams, %u refused\n", count, bad);
  u32 runs = atoi(argv[2]);
  for (u32 i = 0; i < runs; i++) refused[i % KINDS] += damaged(all[below(count)], i % KINDS);
  for (u32 k = 0; k < KINDS; k++) printf("%s: %u of %u refused\n", names[k], refused[k], runs / KINDS);
  return bad != 0;
}
