"""Quick Draw strokes, packed at ~130 bytes per drawing.

    python data.py N_PER_CLASS OUT_DIR      e.g.  python data.py 75000 data_big

Downloads only the first N drawings of each class (HTTP Range on the "simplified" ndjson files) and writes
pts.npy (x, y, pen_up per point), offsets.npy, labels.npy, recog.npy and classes.txt.
"""
import json, os, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import requests

URL = "https://storage.googleapis.com/quickdraw_dataset/full/simplified/"
CLASSES = "https://raw.githubusercontent.com/googlecreativelab/quickdraw-dataset/master/categories.txt"
FILES = ("pts", "offsets", "labels", "recog")


def load(folder):
    arrays = {f: np.load(f"{folder}/{f}.npy", mmap_mode="r") for f in FILES}
    classes = open(f"{folder}/classes.txt").read().split("\n")
    return arrays, classes


def split(labels, per_class, val):
    """Drawings are stored class by class; the last `val` of each class are held out."""
    bounds = np.searchsorted(labels, np.arange(labels[-1] + 2))
    ranges = [np.arange(a, b) for a, b in zip(bounds[:-1], bounds[1:])]
    return (np.concatenate([r[:-val][:per_class] for r in ranges]),
            np.concatenate([r[-val:] for r in ranges]))


def get(url, **kw):
    for attempt in range(6):
        try:
            return requests.get(url, timeout=300, **kw)
        except requests.RequestException:
            if attempt == 5:
                raise


def download(cls, n):
    body = get(URL + requests.utils.quote(cls) + ".ndjson", headers={"Range": f"bytes=0-{n * 700}"}).content
    drawings = [json.loads(line) for line in body.split(b"\n")[:-1][:n]]
    strokes = [np.array([xs, ys, [0] * (len(xs) - 1) + [1]], np.uint8).T for d in drawings for xs, ys in d["drawing"]]
    lengths = [sum(len(xs) for xs, _ in d["drawing"]) for d in drawings]
    return np.concatenate(strokes), np.array(lengths), np.array([d["recognized"] for d in drawings])


def fetch(n, out):
    os.makedirs(f"{out}/parts", exist_ok=True)
    classes = get(CLASSES).text.strip().split("\n")
    open(f"{out}/classes.txt", "w").write("\n".join(classes))

    def part(i):
        path = f"{out}/parts/{i:03d}.npz"
        if not os.path.exists(path):
            pts, lengths, recog = download(classes[i], n)
            np.savez(path, pts=pts, lengths=lengths, recog=recog)
            print(f"{i + 1}/{len(classes)} {classes[i]}", flush=True)
        return path

    with ThreadPoolExecutor(16) as pool:
        paths = list(pool.map(part, range(len(classes))))

    # stream the parts into memory-mapped files so the whole set never has to fit in RAM
    sizes = [(len(z["pts"]), len(z["lengths"])) for z in map(np.load, paths)]
    P, D = map(sum, zip(*sizes))
    mm = lambda name, dtype, shape: np.lib.format.open_memmap(f"{out}/{name}.npy", "w+", dtype, shape)
    pts, offsets, labels, recog = mm("pts", np.uint8, (P, 3)), mm("offsets", np.int64, (D + 1,)), mm("labels", np.int16, (D,)), mm("recog", bool, (D,))
    offsets[0] = p = d = 0
    for i, path in enumerate(paths):
        z = np.load(path)
        n_pts, n_drawings = len(z["pts"]), len(z["lengths"])
        pts[p:p + n_pts] = z["pts"]
        offsets[d + 1:d + n_drawings + 1] = p + np.cumsum(z["lengths"])
        labels[d:d + n_drawings], recog[d:d + n_drawings] = i, z["recog"]
        p, d = p + n_pts, d + n_drawings
    print(f"{D:,} drawings, {P * 3 / 1e9:.2f} GB, {recog.mean():.1%} recognized")


if __name__ == "__main__":
    fetch(int(sys.argv[1]), sys.argv[2])
