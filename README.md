# Draw · Quick Draw

Draw with your finger and a small CNN guesses which of the 345 [Quick Draw](https://github.com/googlecreativelab/quickdraw-dataset)
classes it is, while you draw. It all runs in the browser: no server, no libraries.

```
web/              the app (static files)
  index.html, app.js    page and drawing
  net.js                strokes -> image -> CNN, in plain JS (net.test.js checks it against PyTorch)
  worker.js             runs net.js off the main thread
  emoji.json            one emoji per class
  model/                meta.json (layers, classes, input) + weights.bin (int8) + test.json
train/            PyTorch, any CUDA GPU (Colab T4 works)
  data.py               download strokes (HTTP Range) and pack them, ~130 bytes per drawing
  render.py             stroke augmentation + rendering on the GPU
  model.py              the network and the Muon optimizer
  train.py              training with a wall-clock budget
  export.py             checkpoint -> web/model/
tools/            bun scripts, see package.json
  serve.js              serve web/ on the LAN, port 8000
  build.js              web/ as one minified, offline HTML file: dist/quickdraw.html
```

## Run

```bash
bun run serve    # http://localhost:8000 and a link for phones on the same Wi-Fi
bun run test     # the JS model must give PyTorch's answers on web/model/test.json
bun run build    # dist/quickdraw.html: one file, works offline by double-click
```

`web/` also works as is on any static host (GitHub Pages, Netlify, Cloudflare Pages).

To use another model, replace `web/model/` with a new export. The page takes everything it needs from `meta.json`.

## Train

```bash
cd train
python data.py 75000 data_big
python train.py --data data_big --per-class 74000 --val 1000 --minutes 60 --save strokes48.pt --name big
python export.py strokes48.pt data_big
```

The model learns from the strokes, not the 28×28 bitmaps. All drawings stay on the GPU, and every batch is augmented
as strokes (rotate, stretch, jitter, drop a stroke, stop the drawing early so it learns to guess mid-drawing) and
rendered at 48 px with a second channel for drawing order. The browser repeats the same preprocessing and rendering.

## Results

Tesla T4, validation = the last 1000 drawings of each class.

| model | top-1 | top-1, recognized drawings | training |
|---|---|---|---|
| 28×28 bitmaps | 74.6%* | — | 17 min (RTX 4050), 3.4M drawings |
| strokes, 48 px + order, 3.0M params | **77.2%** | **81.7%** | 60 min, ~22M drawings (0.89 epoch) |

\* different held-out split.

4-minute ablations (1.2M drawings): strokes + order vs bitmap +4.7 points, order channel +2.3, 48 px = 64 px and 50% faster.
Recognized-only training, EMA, learning rate, batch size and width made no difference beyond noise (±0.6).
