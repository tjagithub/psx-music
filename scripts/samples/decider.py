"""Build a listening page to judge matches by ear: game sample (A) vs the matched spot in the source (B).
Usage: python -I decider.py BEST.tsv REFDIR QUERYDIR OUTDIR   then open OUTDIR/index.html"""
import csv, html, json, os, sys
import numpy as np, soundfile as sf

BEST, REFDIR, QDIR, OUT = sys.argv[1:5]
os.makedirs(os.path.join(OUT, "clips"), exist_ok=True)
items = []
for i, r in enumerate(csv.DictReader(open(BEST), delimiter="\t")):
    if r["verdict"] == "none": continue
    q, rate = sf.read(os.path.join(QDIR, r["query"] + ".wav"), dtype="int16", always_2d=True)
    g = float(r["speed"])
    a = f"clips/{i:04d}-a.wav"; sf.write(os.path.join(OUT, a), q, int(round(rate * g)), subtype="PCM_16")
    x, xr = sf.read(os.path.join(REFDIR, r["ref"]), dtype="int16", always_2d=True)
    t, dur = float(r["ref_seconds"]), len(q) / (rate * g)
    lo, hi = max(0, int((t - 0.5) * xr)), min(len(x), int((t + dur + 0.5) * xr))
    b = f"clips/{i:04d}-b.wav"; sf.write(os.path.join(OUT, b), x[lo:hi], xr, subtype="PCM_16")
    items.append({"id": r["query"], "verdict": r["verdict"], "ref": r["ref"], "at": round(t, 2), "fp": r["fingerprint"], "gap": r["gap"], "wave": r["wave"], "a": a, "b": b})

page = """<!doctype html><meta charset=utf-8><title>Sample decider</title>
<style>body{font:14px system-ui;margin:2em;max-width:70em}tr.done{opacity:.45}td{padding:.35em .6em;border-bottom:1px solid #ddd}
button{margin:0 .15em}button.on{outline:2px solid #36c}.m{color:#080}.y{color:#a60}</style>
<h1>Sample decider</h1><p>A = game sample, B = matched spot in the source (0.5 s lead-in). Answers stay in this browser until you export them.
<label><input type=checkbox id=only checked> maybes only</label> <button id=exp>Export answers</button> <span id=count></span></p>
<table id=t></table><script>
const items = ITEMS, key = 'decider:' + location.pathname, ans = JSON.parse(localStorage[key] || '{}');
const play = (src, then) => { const a = new Audio(src); a.onended = then || null; a.play(); };
function draw() {
  const only = document.getElementById('only').checked, t = document.getElementById('t'); t.innerHTML = '';
  for (const it of items) {
    if (only && it.verdict !== 'maybe') continue;
    const k = it.id + '|' + it.ref, tr = t.insertRow(); if (ans[k]) tr.className = 'done';
    tr.innerHTML = '<td><b>' + it.id + '</b> <span class=' + (it.verdict === 'match' ? 'm' : 'y') + '>' + it.verdict + '</span><td>' + it.ref + ' @' + it.at + 's<td>fp ' + it.fp + ' gap ' + it.gap + ' wave ' + it.wave + '<td>';
    const c = tr.lastChild;
    for (const [label, fn] of [['A', () => play(it.a)], ['B', () => play(it.b)], ['A then B', () => play(it.a, () => play(it.b))]]) { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; c.append(b); }
    c.append(' ');
    for (const v of ['same', 'different', 'unsure']) { const b = document.createElement('button'); b.textContent = v; if (ans[k] === v) b.className = 'on'; b.onclick = () => { ans[k] = v; localStorage[key] = JSON.stringify(ans); draw(); }; c.append(b); }
  }
  document.getElementById('count').textContent = Object.keys(ans).length + ' answered';
}
document.getElementById('only').onchange = draw;
document.getElementById('exp').onclick = () => {
  const rows = ['query\\tref\\tanswer', ...Object.entries(ans).map(([k, v]) => k.replace('|', '\\t') + '\\t' + v)];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.join('\\n') + '\\n'])); a.download = 'decisions.tsv'; a.click();
};
draw();
</script>"""
open(os.path.join(OUT, "index.html"), "w").write(page.replace("ITEMS", json.dumps(items)))
print(f"{len(items)} items, {sum(i['verdict'] == 'maybe' for i in items)} maybes -> {os.path.join(OUT, 'index.html')}")
