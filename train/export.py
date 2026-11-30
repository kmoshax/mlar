"""Export a checkpoint from train.py for the website (no libraries needed in the browser).

  python export.py CKPT DATA_DIR [OUT_DIR=../site/model]

Writes OUT_DIR/weights.bin (int8 per-output-channel, BN folded), OUT_DIR/meta.json (layers + classes + input spec)
and OUT_DIR/test.json (raw strokes of a few validation drawings + PyTorch's predictions) so the browser can
check its own renderer + network against PyTorch end to end.
"""
import json, os, sys
import numpy as np, torch, torch.nn as nn
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from raster import StrokeBank, augment_strokes, render_fast

CKPT, D = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "site", "model")
os.makedirs(OUT, exist_ok=True)
ck = torch.load(CKPT, map_location="cpu", weights_only=False)
a = ck["args"]; W = [int(v) for v in a["width"].split(",")]; R = a["res"]; C_IN = 2 if a["time_channel"] else 1
classes = [c for c in ck["classes"] if c]
NC = len(classes)

def cbg(cin, cout, s=1):
    return nn.Sequential(nn.Conv2d(cin, cout, 3, s, 1, bias=False), nn.BatchNorm2d(cout), nn.GELU())
class Res(nn.Module):
    def __init__(self, c): super().__init__(); self.f = nn.Sequential(cbg(c, c), cbg(c, c))
    def forward(self, x): return x + self.f(x)
class Net(nn.Module):
    def __init__(self):
        super().__init__()
        s = 2 if R >= 48 else 1
        self.body = nn.Sequential(cbg(C_IN, W[0], s), Res(W[0]), nn.MaxPool2d(2), cbg(W[0], W[1]), Res(W[1]), nn.MaxPool2d(2),
                                  cbg(W[1], W[2]), Res(W[2]), cbg(W[2], W[3]))
        self.head = nn.Linear(2 * W[3], NC, bias=False)
    def forward(self, x):
        import torch.nn.functional as F
        h = self.body(x)
        return self.head(torch.cat([F.adaptive_max_pool2d(h, 1).flatten(1), F.adaptive_avg_pool2d(h, 1).flatten(1)], 1)) / 8.0

model = Net(); model.load_state_dict(ck["model"]); model.eval()

blob, layers = bytearray(), []
def put(arr):
    off = len(blob); blob.extend(np.ascontiguousarray(arr).tobytes())
    while len(blob) % 4: blob.append(0)
    return off
def conv_entry(seq):
    conv, bn = seq[0], seq[1]
    k = (bn.weight / torch.sqrt(bn.running_var + bn.eps)).detach()
    w = (conv.weight.detach() * k[:, None, None, None]).numpy()
    b = (bn.bias - bn.running_mean * k).detach().numpy().astype(np.float32)
    flat = w.reshape(w.shape[0], -1); s = (np.abs(flat).max(1) / 127 + 1e-12).astype(np.float32)
    q = np.clip(np.round(flat / s[:, None]), -127, 127).astype(np.int8)
    return dict(type="conv", cin=w.shape[1], cout=w.shape[0], stride=conv.stride[0], q=put(q), s=put(s), b=put(b))
for m in model.body:
    if isinstance(m, nn.Sequential): layers.append(conv_entry(m))
    elif isinstance(m, Res): layers.append(dict(type="res", convs=[conv_entry(m.f[0]), conv_entry(m.f[1])]))
    elif isinstance(m, nn.MaxPool2d): layers.append(dict(type="pool"))
layers.append(dict(type="gmaxavg"))
w = model.head.weight.detach().numpy() / 8.0
s = (np.abs(w).max(1) / 127 + 1e-12).astype(np.float32)
q = np.clip(np.round(w / s[:, None]), -127, 127).astype(np.int8)
layers.append(dict(type="linear", cin=w.shape[1], cout=w.shape[0], q=put(q), s=put(s)))
open(f"{OUT}/weights.bin", "wb").write(blob)
json.dump(dict(classes=classes, layers=layers, input=dict(kind="strokes", res=R, channels=C_IN, margin=0.08)), open(f"{OUT}/meta.json", "w"))
print(f"{OUT}/weights.bin {len(blob)/1e6:.2f}MB  res {R}  channels {C_IN}  classes {NC}")

# end-to-end reference: raw strokes of validation drawings -> torch render -> torch net
pts, offs = np.load(f"{D}/pts.npy", mmap_mode="r"), np.load(f"{D}/offsets.npy", mmap_mode="r")
labels = np.load(f"{D}/labels.npy", mmap_mode="r")
bounds = np.searchsorted(labels, np.arange(NC + 1))
sel = np.array([bounds[c + 1] - 1 - (c % 7) for c in range(0, NC, 15)])   # last drawings of every 15th class (validation side)
chunks = [np.asarray(pts[offs[j]:offs[j + 1]]) for j in sel]                      # only these drawings, not the whole 3.4GB
bank = StrokeBank(np.concatenate(chunks), np.concatenate([[0], np.cumsum([len(c) for c in chunks])]).astype(np.int64), "cpu")
idx = torch.arange(len(sel))
xy, pen, valid = bank.gather(idx)
xy, pen, valid, t = augment_strokes(xy, pen, valid, 0)
img = render_fast(xy, pen, valid, t, R=R).float()
with torch.no_grad(): p = model(img if C_IN == 2 else img[:, :1]).softmax(1)
strokes_out = []
for i in idx.tolist():
    a0, a1 = int(bank.off[i]), int(bank.off[i + 1]); P = bank.pts[a0:a1].numpy()
    st, cur = [], []
    for x, y, up in P:
        cur.append([int(x), int(y)])
        if up: st.append(cur); cur = []
    if cur: st.append(cur)
    strokes_out.append(st)
json.dump(dict(strokes=strokes_out, y=[int(labels[j]) for j in sel], top=[int(v) for v in p.argmax(1)],
               ptop=[float(v) for v in p.max(1).values], ink_mean=float(img[:, 0].mean())), open(f"{OUT}/test.json", "w"))
print("test.json:", len(sel), "drawings, torch top1 on them:", float((p.argmax(1).numpy() == labels[sel]).mean()))
