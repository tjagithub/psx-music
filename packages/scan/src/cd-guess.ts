import {CD_RATE, cddaSeconds, type FoundTrack, SECTOR} from "./cdda";

// Without a cue sheet: audio follows the data track in a raw image, and tracks are split at stretches of digital silence.
const GAP = 100;
const QUIET = 2;
const MIN_TRACK = 5 * 75;
const CHUNK = 4096;

const isSync = (d: Uint8Array, o = 0): boolean => {
  if (d[o] !== 0 || d[o + 11] !== 0) return false;
  for (let i = 1; i < 11; i++) if (d[o + i] !== 0xff) return false;
  return true;
};

async function syncAt(b: Blob, s: number): Promise<boolean> {
  return isSync(new Uint8Array(await b.slice(s * SECTOR, s * SECTOR + 12).arrayBuffer()));
}

/** First sector after the data track, or -1 when the image is data to the end. */
async function audioStart(b: Blob): Promise<number> {
  const n = Math.floor(b.size / SECTOR);
  if (n < 32 || (await syncAt(b, n - 1)) || !(await syncAt(b, 16))) return -1;
  let lo = 16;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    // optilint-disable-next-line await-in-loop -- a binary search is sequential
    if (await syncAt(b, mid)) lo = mid;
    else hi = mid;
  }
  for (let k = 1; k < 8; k++) {
    // optilint-disable-next-line await-in-loop -- eight tiny reads
    if (await syncAt(b, hi + Math.floor(((n - hi) * k) / 8))) return -1;
  }
  return hi;
}

/** Whether sector k of a chunk is above the digital silence level. */
function audible(d: Int16Array, k: number): boolean {
  let peak = 0;
  for (let i = k * 1176; i < (k + 1) * 1176 && peak <= QUIET; i++)
    peak = Math.max(peak, Math.abs(d[i]));
  return peak > QUIET;
}

/** Sector spans of sound from start to end n, split at stretches of silence. */
async function soundSpans(b: Blob, start: number, n: number): Promise<[number, number][]> {
  const spans: [number, number][] = [];
  let from = -1;
  let quiet = 0;
  for (let s = start; s < n; s += CHUNK) {
    // optilint-disable-next-line await-in-loop -- one chunk at a time keeps memory bounded
    const d = new Int16Array(
      await b.slice(s * SECTOR, Math.min(n, s + CHUNK) * SECTOR).arrayBuffer(),
    );
    for (let k = 0; (k + 1) * 1176 <= d.length; k++) {
      const sec = s + k;
      if (audible(d, k)) {
        if (from < 0) from = sec;
        quiet = 0;
      } else if (++quiet === GAP && from >= 0) {
        spans.push([from, sec - GAP + 1]);
        from = -1;
      }
    }
  }
  if (from >= 0) spans.push([from, n - (quiet < GAP ? 0 : quiet)]);
  return spans;
}

/** Audio tracks of a raw image read without its cue sheet, numbered from 2 and marked as guessed. */
export async function guessTracks(b: Blob, origin: string): Promise<FoundTrack[]> {
  const start = await audioStart(b);
  if (start < 0) return [];
  const spans = await soundSpans(b, start, Math.floor(b.size / SECTOR));
  return spans
    .filter(([a, z]) => z - a >= MIN_TRACK)
    .map(([a, z], i) => ({
      origin,
      name: "Track " + String(i + 2).padStart(2, "0"),
      number: i + 2,
      sectors: z - a,
      blob: b,
      at: a * SECTOR,
      chd: false,
      rate: CD_RATE,
      duration: cddaSeconds(z - a),
      guessed: true,
    }));
}
