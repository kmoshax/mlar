"""Export a checkpoint for the web app (plain JS, no libraries).

    python export.py CHECKPOINT DATA_DIR [OUT_DIR]          OUT_DIR defaults to ../web/model

meta.json lists the layers and classes, weights.bin holds them as int8, and test.json keeps a few held-out
drawings with PyTorch's answers so the browser can check that it reproduces them exactly.
"""
import json, os, sys
import numpy as np
import torch
import torch.nn as nn
from data import load, split
from model import Net, Res
from render import Strokes, images

ckpt, folder = sys.argv[1], sys.argv[2]
out = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "../web/model")
os.makedirs(out, exist_ok=True)

ck = torch.load(ckpt, map_location="cpu", weights_only=False)
args = ck["args"]
classes = [c for c in ck["classes"] if c]
res = args["res"]
net = Net(len(classes), res, [int(w) for w in (args.get("widths") or args["width"]).split(",")])
net.load_state_dict(ck["model"])
net.eval()

blob = bytearray()

def put(array):
    offset = len(blob)
    blob.extend(np.ascontiguousarray(array).tobytes())
    blob.extend(b"\0" * (-len(blob) % 4))
    return offset

def quantized(w):
    """int8 per output channel: w ≈ q * scale[row]."""
    w = w.reshape(len(w), -1)
    scale = (np.abs(w).max(1) / 127 + 1e-12).astype(np.float32)
    return {"cout": len(w), "q": put(np.round(w / scale[:, None]).astype(np.int8)), "s": put(scale)}

def conv(block):
    """Fold BatchNorm into the convolution: y = (Wx - mean) * g/std + b  ==  (W * g/std) x + (b - mean * g/std)."""
    c, bn = block[0], block[1]
    k = (bn.weight / torch.sqrt(bn.running_var + bn.eps)).detach()
    w = (c.weight * k[:, None, None, None]).detach().numpy()
    bias = (bn.bias - bn.running_mean * k).detach().numpy().astype(np.float32)
    return {"type": "conv", "cin": c.in_channels, "stride": c.stride[0], "b": put(bias), **quantized(w)}

layers = []
for m in net.body:
    if isinstance(m, Res):
        layers.append({"type": "res", "convs": [conv(m.f[0]), conv(m.f[1])]})
    elif isinstance(m, nn.MaxPool2d):
        layers.append({"type": "pool"})
    else:
        layers.append(conv(m))
head = net.head.weight.detach().numpy() / 8.0
layers += [{"type": "gmaxavg"}, {"type": "linear", "cin": head.shape[1], **quantized(head)}]

open(f"{out}/weights.bin", "wb").write(blob)
json.dump({"classes": classes, "layers": layers, "input": {"res": res, "channels": 2, "margin": 0.08}}, open(f"{out}/meta.json", "w"))

data, _ = load(folder)
_, val = split(data["labels"], 0, 1)
pick = val[::15]
chunks = [np.asarray(data["pts"][data["offsets"][i]:data["offsets"][i + 1]]) for i in pick]
strokes = Strokes(np.concatenate(chunks), np.cumsum([0] + [len(c) for c in chunks]), "cpu")
x = images(strokes, torch.arange(len(pick)), res).float()
with torch.no_grad():
    top = net(x).argmax(1)

def as_strokes(points):
    ends = np.flatnonzero(points[:, 2]) + 1
    return [s[:, :2].tolist() for s in np.split(points.astype(int), ends) if len(s)]

json.dump({"strokes": [as_strokes(c) for c in chunks], "top": top.tolist(), "ink_mean": x[:, 0].mean().item()},
          open(f"{out}/test.json", "w"))
print(f"{out}: {len(blob) / 1e6:.2f} MB, {len(classes)} classes, PyTorch right on {(top.numpy() == data['labels'][pick]).mean():.0%} of the test drawings")
