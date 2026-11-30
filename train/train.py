"""Train a stroke classifier with a fixed wall-clock budget. Every run appends one row to results.csv.

  python train.py --name quick --data data_strokes --minutes 4                   # fast experiment
  python train.py --name big --data data_big --per-class 74000 --val 1000 \
                  --minutes 60 --save strokes48.pt                               # full run

Data: {pts,offsets,labels,recog}.npy from fetch.py. Fixed split per class: the last --val drawings of each
class are validation (reported on all of them and on recognized-only). The LR schedule follows wall-clock time.
"""
import argparse, csv, math, os, sys, time
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from raster import StrokeBank, augment_strokes, render_fast

ap = argparse.ArgumentParser()
ap.add_argument("--name", required=True)
ap.add_argument("--data", default="data_strokes")
ap.add_argument("--res", type=int, default=48)
ap.add_argument("--width", default="48,128,256,384")
ap.add_argument("--per-class", type=int, default=3500, help="train drawings per class")
ap.add_argument("--val", type=int, default=400)
ap.add_argument("--minutes", type=float, default=4.0, help="training time budget (LR schedule is time-based)")
ap.add_argument("--batch", type=int, default=512)
ap.add_argument("--lr-muon", type=float, default=0.04)
ap.add_argument("--lr-adam", type=float, default=3e-3)
ap.add_argument("--ls", type=float, default=0.1)
ap.add_argument("--aug", type=float, default=1.0)
ap.add_argument("--prefix", type=float, default=0.2)
ap.add_argument("--drop", type=float, default=0.05)
ap.add_argument("--time-channel", type=int, default=1)
ap.add_argument("--train-filter", default="all", choices=["all", "recognized", "downweight"])
ap.add_argument("--ema", type=float, default=0.0, help="EMA decay per 5 steps, e.g. 0.99; 0 = off")
ap.add_argument("--compile", type=int, default=1)
ap.add_argument("--seed", type=int, default=0)
ap.add_argument("--save", default="", help="checkpoint path, saved every --save-every minutes and at the end")
ap.add_argument("--save-every", type=float, default=10.0)
args = ap.parse_args()
torch.manual_seed(args.seed); np.random.seed(args.seed)
dev = "cuda"
torch.backends.cudnn.benchmark = True
torch.backends.cuda.matmul.allow_tf32 = torch.backends.cudnn.allow_tf32 = True
BF16 = torch.cuda.get_device_capability()[0] >= 8
AMP = torch.bfloat16 if BF16 else torch.float16

# ---------------- data ----------------
D = args.data
pts, offs = np.load(f"{D}/pts.npy"), np.load(f"{D}/offsets.npy")
labels, recog = np.load(f"{D}/labels.npy").astype(np.int64), np.load(f"{D}/recog.npy")
NC = int(labels.max()) + 1
tr_idx, va_idx = [], []
bounds = np.searchsorted(labels, np.arange(NC + 1))  # drawings are stored class by class
for c in range(NC):
    ix = np.arange(bounds[c], bounds[c + 1])
    va_idx.append(ix[-args.val:]); tr_idx.append(ix[:-args.val][:args.per_class])
tr_idx, va_idx = np.concatenate(tr_idx), np.concatenate(va_idx)
if args.train_filter == "recognized": tr_idx = tr_idx[recog[tr_idx]]
bank = StrokeBank(pts, offs, dev)
y_all = torch.from_numpy(labels).to(dev); r_all = torch.from_numpy(recog).to(dev)
tr = torch.from_numpy(tr_idx).to(dev); va = torch.from_numpy(va_idx).to(dev)
C_IN = 2 if args.time_channel else 1

def batch_images(idx, train):
    xy, pen, valid = bank.gather(idx)
    if train: xy, pen, valid, t = augment_strokes(xy, pen, valid, args.aug, args.prefix, args.drop)
    else: xy, pen, valid, t = augment_strokes(xy, pen, valid, 0)
    img = render_fast(xy, pen, valid, t, R=args.res)
    return (img if C_IN == 2 else img[:, :1]).float().contiguous(memory_format=torch.channels_last)

# ---------------- model ----------------
def cbg(cin, cout, s=1):
    return nn.Sequential(nn.Conv2d(cin, cout, 3, s, 1, bias=False), nn.BatchNorm2d(cout), nn.GELU())
class Res(nn.Module):
    def __init__(self, c): super().__init__(); self.f = nn.Sequential(cbg(c, c), cbg(c, c))
    def forward(self, x): return x + self.f(x)
class Net(nn.Module):
    """Stem downsamples big inputs to ~32px, then the same 3-stage residual body as before."""
    def __init__(self, nc, cin, res, w):
        super().__init__()
        s = 2 if res >= 48 else 1
        self.body = nn.Sequential(
            cbg(cin, w[0], s), Res(w[0]), nn.MaxPool2d(2),
            cbg(w[0], w[1]), Res(w[1]), nn.MaxPool2d(2),
            cbg(w[1], w[2]), Res(w[2]),
            cbg(w[2], w[3]))
        self.head = nn.Linear(2 * w[3], nc, bias=False)
    def forward(self, x):
        h = self.body(x)
        # adaptive pools, not amax/mean: those give NaN grads in fp16 under torch.compile (T4)
        return self.head(torch.cat([F.adaptive_max_pool2d(h, 1).flatten(1), F.adaptive_avg_pool2d(h, 1).flatten(1)], 1)) / 8.0

@torch.no_grad()
def newton_schulz(G, steps=5):
    a, b, c = 3.4445, -4.7750, 2.0315
    X = G.bfloat16() if BF16 else G.float()
    tr_ = X.size(0) > X.size(1)
    if tr_: X = X.T
    X = X / (X.norm() + 1e-7)
    for _ in range(steps):
        A = X @ X.T; X = a * X + (b * A + c * A @ A) @ X
    return X.T if tr_ else X
class Muon(torch.optim.Optimizer):
    def __init__(self, params, lr, momentum=0.95, wd=0.01):
        super().__init__(params, dict(lr=lr, momentum=momentum, wd=wd))
    @torch.no_grad()
    def step(self, closure=None):
        for g in self.param_groups:
            for p in g["params"]:
                if p.grad is None: continue
                buf = self.state[p].setdefault("buf", torch.zeros_like(p))
                buf.lerp_(p.grad, 1 - g["momentum"])
                u = p.grad.lerp(buf, g["momentum"]).reshape(p.size(0), -1)
                o = newton_schulz(u).view_as(p).to(p.dtype)
                p.mul_(1 - g["lr"] * g["wd"]).add_(o, alpha=-g["lr"] * max(1.0, u.size(0) / u.size(1)) ** 0.5)

W = [int(v) for v in args.width.split(",")]
model = Net(NC, C_IN, args.res, W).to(dev).to(memory_format=torch.channels_last)
nparams = sum(p.numel() for p in model.parameters())
opt_m = Muon([p for p in model.body.parameters() if p.ndim == 4], lr=args.lr_muon)
opt_a = torch.optim.AdamW([dict(params=[p for p in model.body.parameters() if p.ndim != 4], weight_decay=0),
                           dict(params=model.head.parameters(), weight_decay=0.01)], lr=args.lr_adam, betas=(0.9, 0.98))
opts = (opt_m, opt_a)
for o in opts:
    for g in o.param_groups: g["base_lr"] = g["lr"]
scaler = torch.amp.GradScaler(enabled=not BF16)
ema = None
if args.ema > 0:
    ema = {k: v.detach().clone().float() for k, v in model.state_dict().items()}
cmodel = torch.compile(model) if args.compile else model

@torch.no_grad()
def evaluate(use_ema=False):
    if use_ema and ema is not None:
        backup = {k: v.clone() for k, v in model.state_dict().items()}
        model.load_state_dict({k: v.to(backup[k].dtype) for k, v in ema.items()})
    model.eval(); preds = []
    for i in range(0, len(va), 1024):
        idx = va[i:i + 1024]
        x = batch_images(idx, False)
        with torch.autocast("cuda", AMP):
            preds.append(cmodel(x).float().argmax(1))
    model.train()
    if use_ema and ema is not None: model.load_state_dict(backup)
    p = torch.cat(preds); yv = y_all[va]; rv = r_all[va]
    ok = (p == yv).float()
    return ok.mean().item(), ok[rv].mean().item()

# ---------------- train (time-budgeted: LR schedule follows wall-clock) ----------------
budget = args.minutes * 60
warm_frac = 0.03
step, seen = 0, 0
torch.cuda.synchronize(); t_start = None; last_save = time.time()
def save_ckpt():
    if args.save:
        torch.save(dict(model=model.state_dict(), ema=ema, args=vars(args), step=step, classes=open(f"{D}/classes.txt").read().split("\n")), args.save + ".tmp"); os.replace(args.save + ".tmp", args.save)
while True:
    perm = tr[torch.randperm(len(tr), device=dev)]
    for i in range(0, len(perm) - args.batch + 1, args.batch):
        idx = perm[i:i + args.batch]
        x = batch_images(idx, True); yb = y_all[idx]
        if t_start is None and step == 3:   # don't count compile warm-up against the budget
            torch.cuda.synchronize(); t_start = time.time()
        frac = 0.0 if t_start is None else (time.time() - t_start) / budget
        if frac >= 1.0: break
        m = frac / warm_frac if frac < warm_frac else (1 - frac) / (1 - warm_frac)
        for o in opts:
            for g in o.param_groups: g["lr"] = g["base_lr"] * max(m, 0.0)
        with torch.autocast("cuda", AMP):
            out = cmodel(x)
            if args.train_filter == "downweight":
                l = F.cross_entropy(out, yb, label_smoothing=args.ls, reduction="none")
                wgt = torch.where(r_all[idx], 1.0, 0.4)
                loss = (l * wgt).sum() / wgt.sum()
            else:
                loss = F.cross_entropy(out, yb, label_smoothing=args.ls)
        scaler.scale(loss).backward()
        for o in opts: scaler.step(o)
        scaler.update(); model.zero_grad(set_to_none=True)
        step += 1; seen += len(idx)
        if step % 1000 == 0: print(f"step {step} loss {loss.item():.3f} | {(time.time()-t_start)/60:.1f}/{args.minutes:.0f} min, {seen/(time.time()-t_start):,.0f} img/s", flush=True)
        if args.save and time.time() - last_save > args.save_every * 60: save_ckpt(); last_save = time.time(); print(f"saved @ step {step}", flush=True)
        if ema is not None and step % 5 == 0:
            with torch.no_grad():
                for k, v in model.state_dict().items():
                    if v.dtype.is_floating_point: ema[k].lerp_(v.float(), 1 - args.ema)
                    else: ema[k].copy_(v)
    else:
        continue
    break
el = time.time() - t_start
save_ckpt()
a_all, a_rec = evaluate()
e_all, e_rec = evaluate(True) if ema is not None else (float("nan"), float("nan"))
row = dict(name=args.name, top1=round(a_all, 4), top1_recog=round(a_rec, 4), ema_top1=round(e_all, 4), ema_recog=round(e_rec, 4),
           res=args.res, width=args.width, params_M=round(nparams / 1e6, 2), per_class=args.per_class, minutes=args.minutes,
           steps=step, epochs=round(seen / len(tr), 2), img_s=int(seen / el), aug=args.aug, prefix=args.prefix, drop=args.drop,
           time_ch=args.time_channel, filter=args.train_filter, ls=args.ls, lr_muon=args.lr_muon, lr_adam=args.lr_adam,
           batch=args.batch, gpu=torch.cuda.get_device_name(0))
print(row)
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "results.csv")
new = not os.path.exists(out)
with open(out, "a", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(row)); new and w.writeheader(); w.writerow(row)
