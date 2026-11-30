<img src="assets/banner.png" alt="mlar" width="100%">

# mlar

mlar, short for *machine learning art*, is a sketch classifier: you draw something and a small CNN guesses which of the 345
[Quick, Draw!](https://github.com/googlecreativelab/quickdraw-dataset) classes it is, live in the browser.

**Try it:** https://kmoshax.github.io/mlar/

## Problem

Multi-class **classification** with 345 classes (cat, bicycle, the Eiffel Tower, …). The input is a quick doodle
drawn in under 20 seconds, so the same object looks very different from one person to the next.

## Data

Google's Quick, Draw! dataset has about 50M drawings, each stored as a list of pen strokes. The notebook streams
75,000 drawings per class for training and keeps 1,000 per class aside for validation. That makes about 26M
drawings, compact enough to stay in memory.

## Method

Most Quick Draw models train on the 28×28 bitmaps. This one keeps the **strokes**:

- **Rendering on the GPU.** Each batch of strokes is drawn into 48×48 images during training. The images have two
  channels: the ink, and the ink coloured by *when* it was drawn. Stroke order tells you a lot: people draw a
  face's outline before its eyes.
- **Augmentation on the strokes.** Random rotation, scale, shear and jitter; dropping a stroke; and keeping only
  the first part of a drawing, so the model learns to guess before the drawing is finished.
- **Model.** A ResNet-style CNN with 3M parameters.
- **Training.** The [Muon](https://kellerjordan.github.io/posts/muon/) optimizer on the conv layers and AdamW on
  the rest; label smoothing; mixed precision. The learning-rate schedule is tied to a fixed time budget.

## Results

Trained for one hour on a free Colab T4 GPU and evaluated on 345,000 held-out drawings:

- **77.2%** top-1 accuracy
- **81.7%** on the drawings the game itself recognized

The notebook also lists the class pairs the model confuses most.

## Deployment

The trained model is folded and quantized to int8, which makes it **3 MB** (`web/public/model/`). It runs in plain
JavaScript in a Web Worker, with no ML library, and gives the same predictions as PyTorch. Nothing leaves the
device, and the site can be installed and used offline.

## Licenses

- Code: [MIT](LICENSE)
- Data: [Quick, Draw! dataset](https://github.com/googlecreativelab/quickdraw-dataset) by Google, CC BY 4.0
- Font: [Excalifont](https://github.com/excalidraw/excalidraw), OFL-1.1
- Colours: the gruber-darker theme
