"""Fetch the first ~N drawings per class from Quick Draw *simplified* ndjson (strokes, RDP-simplified, 0..255 coords)
with HTTP Range requests, and pack them compactly:

  pts.npy      uint8  [P, 3]   x, y, pen_up (1 on the last point of each stroke)
  offsets.npy  int64  [D+1]    drawing d = pts[offsets[d]:offsets[d+1]]   (points in drawing order)
  labels.npy   int16  [D]
  recog.npy    bool   [D]      the game's own "recognized" flag

usage: python fetch.py N_PER_CLASS OUT_DIR [threads]     e.g.  python fetch.py 4500 data_strokes
"""
import json, os, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np, requests

N = int(sys.argv[1]); OUT = sys.argv[2]; TH = int(sys.argv[3]) if len(sys.argv) > 3 else 16
BASE = "https://storage.googleapis.com/quickdraw_dataset/full/simplified/"
os.makedirs(f"{OUT}/parts", exist_ok=True)
CATS = requests.get("https://raw.githubusercontent.com/googlecreativelab/quickdraw-dataset/master/categories.txt").text.strip().split("\n")
assert len(CATS) == 345
open(f"{OUT}/classes.txt", "w").write("\n".join(CATS))

def fetch(i):
    part = f"{OUT}/parts/{i:03d}.npz"
    if os.path.exists(part): return 0
    url = BASE + requests.utils.quote(CATS[i]) + ".ndjson"
    want = int(N * 700)  # ~620B per drawing on average, with margin
    for attempt in range(6):
        try:
            body = requests.get(url, headers={"Range": f"bytes=0-{want - 1}"}, timeout=300).content
            break
        except Exception as e:
            print("retry", CATS[i], e, flush=True); time.sleep(3)
    lines = body.split(b"\n")[:-1][:N]  # drop the cut-off last line
    pts, offs, rec = [], [0], []
    for ln in lines:
        d = json.loads(ln)
        for xs, ys in d["drawing"]:
            k = len(xs)
            a = np.empty((k, 3), np.uint8); a[:, 0] = xs; a[:, 1] = ys; a[:, 2] = 0; a[-1, 2] = 1
            pts.append(a)
        offs.append(offs[-1] + sum(len(s[0]) for s in d["drawing"]))
        rec.append(bool(d["recognized"]))
    np.savez(part, pts=np.concatenate(pts), offs=np.array(offs, np.int64), rec=np.array(rec))
    return len(body)

t0, done = time.time(), 0
with ThreadPoolExecutor(TH) as ex:
    for k, b in enumerate(ex.map(fetch, range(345))):
        done += b
        if k % 23 == 0: print(f"{k+1}/345  {done/1e9:.2f}GB  {done/1e6/max(time.time()-t0, 1e-3):.1f}MB/s", flush=True)

# pack everything into flat arrays, streaming into memory-mapped files (never holds it all in RAM)
sizes = []
for i in range(345):
    with np.load(f"{OUT}/parts/{i:03d}.npz") as z: sizes.append((len(z["pts"]), len(z["rec"])))
NP, ND = sum(a for a, _ in sizes), sum(b for _, b in sizes)
P = np.lib.format.open_memmap(f"{OUT}/pts.npy", "w+", np.uint8, (NP, 3))
O = np.lib.format.open_memmap(f"{OUT}/offsets.npy", "w+", np.int64, (ND + 1,))
L = np.lib.format.open_memmap(f"{OUT}/labels.npy", "w+", np.int16, (ND,))
R = np.lib.format.open_memmap(f"{OUT}/recog.npy", "w+", np.bool_, (ND,))
O[0] = 0; p0 = d0 = 0
for i in range(345):
    with np.load(f"{OUT}/parts/{i:03d}.npz") as z:
        n_p, n_d = sizes[i]
        P[p0:p0 + n_p] = z["pts"]; O[d0 + 1:d0 + n_d + 1] = z["offs"][1:] + p0
        L[d0:d0 + n_d] = i; R[d0:d0 + n_d] = z["rec"]
    p0 += n_p; d0 += n_d
P.flush(); O.flush(); L.flush(); R.flush()
print(f"DONE {ND:,} drawings, {NP:,} points ({NP*3/1e9:.2f}GB), recognized {R.mean():.1%}, {time.time()-t0:.0f}s", flush=True)
