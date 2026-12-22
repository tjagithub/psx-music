# Contact sheet: each glyph bitmap beside its table char. Usage: glyph-sheet.py VERIFY.json OUT.png [N] [SKIP]
import json, sys
from PIL import Image, ImageDraw, ImageFont
v = json.load(open(sys.argv[1]))
n = int(sys.argv[3]) if len(sys.argv) > 3 else 60
skip = int(sys.argv[4]) if len(sys.argv) > 4 else 0
items = sorted((x for x in v.items() if x[1]["rank"] is not None), key=lambda x: -x[1]["rank"])[skip:skip + n]
font = ImageFont.truetype("/System/Library/Fonts/ヒラギノ角ゴシック W3.ttc", 30)
cols = 10
W, H = 110, 70
sheet = Image.new("RGB", (cols * W, ((len(items) + cols - 1) // cols) * H), "white")
d = ImageDraw.Draw(sheet)
for i, (k, x) in enumerate(items):
    b = bytes.fromhex(k)
    g = Image.new("L", (12, 12))
    g.putdata([255 - ((b[j >> 2] >> (6 - 2 * (j & 3))) & 3) * 85 for j in range(144)])
    ox, oy = (i % cols) * W, (i // cols) * H
    sheet.paste(g.resize((48, 48), Image.NEAREST).convert("RGB"), (ox + 4, oy + 4))
    d.text((ox + 56, oy + 8), x["table"], fill="red", font=font)
    d.text((ox + 4, oy + 54), "r%d %s" % (x["rank"], x["best"][0][0]), fill="black")
sheet.save(sys.argv[2])
