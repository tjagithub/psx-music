// Median voice pitch of a mono 16-bit WAV, by autocorrelation over 40 ms frames: bun f0.ts WAV RATE
const buf = new Uint8Array(await Bun.file(process.argv[2]).arrayBuffer()),
  rate = +process.argv[3];
const x = new Int16Array(buf.buffer, 44, (buf.length - 44) >> 1);
const N = Math.round(rate * 0.04),
  f0s: number[] = [];
for (let s = 0; s + N < x.length; s += N) {
  let e = 0;
  for (let i = 0; i < N; i++) e += x[s + i] * x[s + i];
  if (e / N < 1e6) continue;
  let best = 0,
    lag = 0;
  for (let L = Math.round(rate / 400); L <= Math.round(rate / 60); L++) {
    let a = 0,
      b = 0,
      c = 0;
    for (let i = 0; i + L < N; i++) {
      c += x[s + i] * x[s + i + L];
      a += x[s + i] ** 2;
      b += x[s + i + L] ** 2;
    }
    c /= Math.sqrt(a * b) || 1;
    if (c > best) {
      best = c;
      lag = L;
    }
  }
  if (best > 0.6) f0s.push(rate / lag);
}
f0s.sort((a, b) => a - b);
console.log(
  JSON.stringify({
    voiced: f0s.length,
    p25: f0s[f0s.length >> 2]?.toFixed(0),
    median: f0s[f0s.length >> 1]?.toFixed(0),
    p75: f0s[(3 * f0s.length) >> 2]?.toFixed(0),
  }),
);
