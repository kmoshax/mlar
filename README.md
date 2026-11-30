# ارسم · Quick Draw

Draw anything with your finger; a small CNN guesses which of the 345 [Quick Draw](https://github.com/googlecreativelab/quickdraw-dataset)
classes it is, while you draw. Everything runs in the browser — no server, no libraries.

```
site/          the web app (static)
  index.html     page + drawing
  model.js       Web Worker: stroke preprocessing, rasterizer, CNN (plain JS)
  emoji.json     one emoji per class
  model/         the model: meta.json (layers, classes, input spec) + weights.bin (int8) + test.json
train/         training pipeline (PyTorch, runs on Colab or any CUDA GPU)
  fetch.py       download the first N drawings per class as strokes (HTTP Range), pack ~130 B/drawing
  raster.py      GPU rasterizer: stroke-space augmentation + rendering with a drawing-order channel
  train.py       time-budgeted training (Muon + AdamW, fp16/bf16, torch.compile), logs to results.csv
  export.py      fold BN, int8 per-channel, write site/model/ + an end-to-end test file
tools/
  make_emoji.py  write site/emoji.json
  build_single.py  bundle the whole site into one HTML file: dist/quickdraw.html
  serve.sh       serve site/ on the LAN (port 8000) for phones on the same Wi-Fi
```

## Run the site

Any static host works (GitHub Pages, Netlify, Cloudflare Pages, `python -m http.server`).
`site/` needs to be served over http(s) because the model runs in a Web Worker.
For a file you can just double-click (works offline): `python tools/build_single.py` → `dist/quickdraw.html`.

Swap the model by replacing `site/model/` with another export; the page reads the input size, channels,
layers and classes from `meta.json`.

## Train

```bash
python train/fetch.py 75000 data_big          # ~26M drawings, 3.4 GB packed
python train/train.py --name big --data data_big --per-class 74000 --val 1000 --minutes 60 --save strokes48.pt
python train/export.py strokes48.pt data_big   # -> site/model/
```

What it does differently from the usual 28×28 bitmap approach:
- trains on the **strokes**: the whole set sits on the GPU (~130 B/drawing) and every batch is augmented in
  stroke space (rotate/stretch/jitter, drop a stroke, cut the drawing short so it learns to guess early) and
  rendered on the fly at 48 px with a **drawing-order** channel;
- the browser repeats the exact same preprocessing (Quick Draw "simplified": 1 px resample + RDP ε=2) and render.

## Results (Tesla T4, validation = last 1000 drawings of each class)

| model | top-1 | top-1 (recognized only) | training |
|---|---|---|---|
| 28×28 bitmaps (first version) | 74.6%* | — | 17 min, RTX 4050, 3.4M drawings |
| strokes 48 px + order, 3.0M params | **77.2%** | **81.7%** | 60 min, ~22M drawings (0.89 epoch) |

\* different held-out split, so not an exact comparison.

4-minute ablations on 1.2M drawings: strokes + order vs 28×28 bitmap **+4.7**, order channel **+2.3**,
48 px = 64 px (and 50% faster), recognized-only training ±0, EMA ±0; LR/batch/width all within noise (±0.6).
