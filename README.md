<p align="center"><img src="assets/banner.png" alt="mlar" width="720"></p>

# mlar

Draw something and a small CNN guesses which of the 345 [Quick Draw](https://github.com/googlecreativelab/quickdraw-dataset)
classes it is, live, in the browser. It learns from the strokes and their order rather than 28×28 bitmaps:
**77.2%** top-1 (81.7% on drawings the game itself recognized) after one hour on a Colab T4.

**Try it:** https://kmoshax.github.io/mlar/

- `quickdraw.ipynb` trains the model and exports it to `model/`; copy that folder to `web/model/`.
- `bun run dev` serves the app on port 8000 (phones on the same Wi-Fi can open it).
- Every push to `main` builds the site and publishes it to GitHub Pages.
