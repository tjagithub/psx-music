"""Find game samples inside sample-CD audio: LAION fingerprint shortlist, then a waveform check.
Usage: python -I match.py MODEL.pt NAF_MODEL_DIR REFDIR QUERYDIR OUT.tsv [QUERY_REGEX]"""
import glob, hashlib, os, re, sys, time
sys.path.insert(0, sys.argv[2])
import numpy as np, soundfile as sf, soxr, torch
from naf_model import load, SR, WIN

MODEL, _, REFDIR, QDIR, OUT = sys.argv[1:6]
QRE = re.compile(sys.argv[6] if len(sys.argv) > 6 else ".")
dev = "mps" if torch.backends.mps.is_available() else "cpu"
model = load(MODEL, dev)
GRID = 1.06 ** np.arange(-24, 13)  # 0.25x .. 2x: game rate vs source rate is unknown
K = 6


def mono16(path):
    x, rate = sf.read(path, dtype="float32", always_2d=True)
    return soxr.resample(x.mean(1), rate, SR, quality="VHQ").astype(np.float32)


@torch.inference_mode()
def emb(xs, hop):
    wins, owner, start = [], [], []
    for k, x in enumerate(xs):
        st = np.arange(0, max(len(x) - WIN, 0) + 1, int(hop * SR))
        if len(x) - WIN - st[-1] >= 800: st = np.append(st, len(x) - WIN)
        xp = np.pad(x, (0, max(WIN - len(x), 0)))
        w = np.stack([xp[s:s + WIN] for s in st])
        db = 10 * np.log10((w ** 2).mean(1) + 1e-20)
        keep = db >= max(-90.0, db.max() - 60.0)
        wins.append(w[keep]); owner += [k] * int(keep.sum()); start += list(st[keep] / SR)
    w = torch.from_numpy(np.concatenate(wins))
    e = torch.cat([model(w[i:i + 512].to(dev)).cpu() for i in range(0, len(w), 512)]).numpy()
    return e, np.array(owner), np.array(start)


def spec(x):
    x = np.pad(x, (0, max(1024 - len(x), 0)))
    fr = np.lib.stride_tricks.sliding_window_view(x, 1024)[::128] * np.hanning(1024)
    return np.log1p(100 * np.abs(np.fft.rfft(fr, axis=1))[:, 4:400])


def xcorr(Q, R):
    best, bl, mo = -1.0, 0, max(4, int(0.5 * min(len(Q), len(R))))
    for lag in range(-(len(Q) - mo), len(R) - mo + 1):
        q0, r0 = max(0, -lag), max(0, lag); n = min(len(Q) - q0, len(R) - r0)
        a, b = Q[q0:q0 + n].ravel(), R[r0:r0 + n].ravel()
        a = a - a.mean(); b = b - b.mean(); d = np.sqrt((a @ a) * (b @ b))
        if d > 0 and a @ b / d > best: best, bl = float(a @ b / d), lag
    return best, bl


def wave(q, r, lag):
    """Median best correlation of loud 1024-sample chunks near the lag, times the share of chunks on one straight lag line."""
    out, base, loud = [], lag * 128, np.sqrt(np.mean(q ** 2)) * 0.3
    for c in range(0, len(q) - 1024, 512):
        a = q[c:c + 1024]
        if np.sqrt(np.mean(a ** 2)) < loud: continue
        lo, hi = max(0, base + c - 160), min(len(r), base + c + 1024 + 160)
        if hi - lo < 1024: continue
        seg = r[lo:hi]
        cc = np.correlate(seg, a, "valid") / (np.sqrt(np.convolve(seg ** 2, np.ones(1024), "valid") * (a @ a)) + 1e-12)
        j = int(cc.argmax()); out.append((float(cc[j]), lo + j - c))
    if len(out) < 2: return out[0][0] if out else 0.0
    v, lg = np.array([o[0] for o in out]), np.array([o[1] for o in out], dtype=float)
    t, inl = np.arange(len(lg)), 1
    for i in range(len(lg)):
        for k in range(i + 1, len(lg)):
            sl = (lg[k] - lg[i]) / (k - i)
            inl = max(inl, int((np.abs(lg - (lg[i] + sl * (t - i))) <= 3).sum()))
    return float(np.median(v)) * inl / len(lg)


t0 = time.time()
refs = sorted(glob.glob(os.path.join(REFDIR, "**", "*.wav"), recursive=True))
key = hashlib.sha1("\n".join(f"{p}:{os.path.getsize(p)}" for p in refs).encode()).hexdigest()[:12]
cache = os.path.join(os.path.dirname(os.path.abspath(OUT)), f"refs-{key}.npz")
r16 = [mono16(p) for p in refs]
if os.path.exists(cache):
    z = np.load(cache); ref_e, ref_o, ref_t = z["e"], z["o"], z["t"]
else:
    ref_e, ref_o, ref_t = emb(r16, 0.5)
    np.savez(cache, e=ref_e, o=ref_o, t=ref_t)
order = np.argsort(ref_o, kind="stable"); ref_e, ref_o, ref_t = ref_e[order], ref_o[order], ref_t[order]
bounds = np.searchsorted(ref_o, np.arange(len(refs)))
present = np.unique(ref_o)
print(f"refs {len(refs)} windows {len(ref_o)} in {time.time() - t0:.0f}s", flush=True)

queries = [p for p in sorted(glob.glob(os.path.join(QDIR, "*.wav"))) if QRE.search(os.path.basename(p))]
rows = []
for n, qp in enumerate(queries):
    y, _ = sf.read(qp, dtype="float32", always_2d=True); y = y.mean(1)
    e, o, tq = emb([soxr.resample(y, 44100 * g, SR, quality="VHQ").astype(np.float32) for g in GRID], 0.25)
    sim = e @ ref_e.T
    col = sim.max(0); row = sim.argmax(0)
    best = np.maximum.reduceat(col, bounds[present])
    cand = present[np.argsort(-best)[:K]]
    for k in cand:
        lo, hi = bounds[k], (bounds[k + 1] if k + 1 < len(bounds) else len(ref_o))
        j = lo + int(col[lo:hi].argmax()); qi = row[j]
        g, off = GRID[o[qi]], ref_t[j] - tq[qi]
        s1, bestc = float(col[j]), (-1.0, 0, None, 1.0)
        for f in range(-8, 9):
            q = soxr.resample(y, 44100 * g * 1.004 ** f, SR, quality="VHQ").astype(np.float32)
            a = max(0, int((off - 1.0) * SR)); seg = r16[k][a:a + len(q) + 2 * SR]
            if len(seg) < 1024: continue
            sc, lag = xcorr(spec(q), spec(seg))
            if sc > bestc[0]: bestc = (sc, lag, q, g * 1.004 ** f, a)
        sc, lag, q, gs, a = bestc
        wv = wave(q, r16[k][a:a + len(q) + 2 * SR], lag) if q is not None else 0.0
        rows.append((os.path.basename(qp)[:-4], os.path.relpath(refs[k], REFDIR), s1, sc, wv, gs, (a + lag * 128) / SR))
    if n % 20 == 0: print(f"{n + 1}/{len(queries)} {time.time() - t0:.0f}s", flush=True)
with open(OUT, "w") as fh:
    fh.write("query\tref\tfingerprint\tspectrum\twave\tspeed\tref_seconds\n")
    for r in rows: fh.write("\t".join([r[0], r[1]] + [f"{x:.3f}" for x in r[2:]]) + "\n")
stem = lambda p: re.sub(r"[- ]*[LR]?\.wav$", "", p)
with open(OUT.replace(".tsv", "-best.tsv"), "w") as fh:
    fh.write("query\tverdict\tref\tfingerprint\tgap\twave\tspeed\tref_seconds\n")
    for q in dict.fromkeys(r[0] for r in rows):
        cs = sorted((r for r in rows if r[0] == q), key=lambda r: -r[2])
        top = cs[0]; gap = top[2] - max((r[2] for r in cs if stem(r[1]) != stem(top[1])), default=0.0)
        # match: a clean waveform, or a fingerprint well clear of every other source; maybe: a strong fingerprint only
        verdict = "match" if top[4] >= 0.8 or (top[2] >= 0.85 and gap >= 0.1) else "maybe" if top[2] >= 0.9 else "none"
        fh.write("\t".join([q, verdict, top[1]] + [f"{x:.3f}" for x in (top[2], gap, top[4], top[5], top[6])]) + "\n")
print(f"done {len(queries)} queries in {time.time() - t0:.0f}s")
