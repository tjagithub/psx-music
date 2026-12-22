# Checks MGS glyph names against a system CJK font: scores each used bitmap against every candidate.
# Usage: uv run --with pillow --with numpy glyph-verify.py TABLE.json OUT.json USED.json... (hex keys)
import json, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

FONT = "/System/Library/Fonts/ヒラギノ角ゴシック W3.ttc"
N = 24

def norm(img):
    im = img.resize((N, N), Image.BILINEAR)
    v = np.asarray(im, dtype=np.float32)
    return v - v.mean()

def unit(v):
    v = v.ravel()
    return v / (np.linalg.norm(v) + 1e-6)

def shifts(v):
    out = []
    for dy in (-2, -1, 0, 1, 2):
        for dx in (-2, -1, 0, 1, 2):
            out.append(unit(np.roll(np.roll(v, dy, 0), dx, 1)))
    return np.stack(out)

def bitmap(hexkey):
    b = bytes.fromhex(hexkey)
    px = [(b[i >> 2] >> (6 - 2 * (i & 3))) & 3 for i in range(144)]
    return norm(Image.fromarray(np.array(px, np.uint8).reshape(12, 12) * 85).resize((96, 96), Image.BILINEAR))

table = json.load(open(sys.argv[1]))
keys = sorted({k for p in sys.argv[3:] for k in json.load(open(p))})
cands = sorted(set(table.values()))
font = ImageFont.truetype(FONT, 90)
def render(c):
    im = Image.new("L", (96, 96), 0)
    ImageDraw.Draw(im).text((48, 44), c, fill=255, font=font, anchor="mm")
    return unit(norm(im))
C = np.stack([render(c) for c in cands])
out = {}
for k in keys:
    s = (C @ shifts(bitmap(k)).T).max(axis=1)
    order = np.argsort(-s)[:3]
    t = table.get(k)
    rank = int((s > s[cands.index(t)]).sum()) if t in cands else None
    out[k] = {"table": t, "best": [[cands[i], round(float(s[i]), 3)] for i in order], "rank": rank}
json.dump(out, open(sys.argv[2], "w"), ensure_ascii=False)
bad = [k for k, v in out.items() if v["rank"] is None or v["rank"] > 0]
print(len(keys), "glyphs;", len(bad), "where the table char is not the best match")
