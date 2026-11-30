"""Train for a fixed wall-clock budget; the learning rate decays with time, not steps.

    python train.py --data data_strokes --minutes 4 --name quick
    python train.py --data data_big --per-class 74000 --val 1000 --minutes 60 --save strokes48.pt --name big
"""
import argparse, csv, os, time
import numpy as np
import torch
import torch.nn.functional as F
from data import load, split
from model import Net, optimizers
from render import Strokes, images

ap = argparse.ArgumentParser()
ap.add_argument("--data", default="data_strokes")
ap.add_argument("--name", default="run")
ap.add_argument("--save", default="")
ap.add_argument("--minutes", type=float, default=4)
ap.add_argument("--res", type=int, default=48)
ap.add_argument("--widths", default="48,128,256,384")
ap.add_argument("--per-class", type=int, default=3500)
ap.add_argument("--val", type=int, default=400)
ap.add_argument("--batch", type=int, default=512)
ap.add_argument("--lr-muon", type=float, default=0.04)
ap.add_argument("--lr-adam", type=float, default=3e-3)
ap.add_argument("--smoothing", type=float, default=0.1)
ap.add_argument("--aug", type=float, default=1.0)
ap.add_argument("--prefix", type=float, default=0.2, help="share of drawings cut short")
ap.add_argument("--drop", type=float, default=0.05, help="chance to drop each stroke")
ap.add_argument("--seed", type=int, default=0)
args = ap.parse_args()

torch.manual_seed(args.seed)
torch.backends.cudnn.benchmark = True
dev = "cuda"
bf16 = torch.cuda.is_bf16_supported(including_emulation=False)
amp = torch.bfloat16 if bf16 else torch.float16

data, classes = load(args.data)
train_idx, val_idx = (torch.from_numpy(i).to(dev) for i in split(data["labels"], args.per_class, args.val))
strokes = Strokes(np.asarray(data["pts"]), np.asarray(data["offsets"]), dev)
labels = torch.from_numpy(data["labels"].astype(np.int64)).to(dev)
recog = torch.from_numpy(np.asarray(data["recog"])).to(dev)
aug = {"strength": args.aug, "prefix": args.prefix, "drop": args.drop}

def batch(idx, augment=None):
    return images(strokes, idx, args.res, augment).float().contiguous(memory_format=torch.channels_last)

net = Net(len(classes), args.res, [int(w) for w in args.widths.split(",")]).to(dev).to(memory_format=torch.channels_last)
opts = optimizers(net, args.lr_muon, args.lr_adam)
base_lr = [[g["lr"] for g in o.param_groups] for o in opts]
scaler = torch.amp.GradScaler(enabled=not bf16)
fast = torch.compile(net)

def save():
    if args.save:
        torch.save({"model": net.state_dict(), "args": vars(args), "classes": classes}, args.save)

@torch.no_grad()
@torch.autocast("cuda", amp)
def evaluate():
    net.eval()
    hits = torch.cat([fast(batch(idx)).argmax(1) == labels[idx] for idx in val_idx.split(1024)]).float()
    net.train()
    return hits.mean().item(), hits[recog[val_idx]].mean().item()

budget, step, seen, start, last_save = args.minutes * 60, 0, 0, None, time.time()
while start is None or time.time() - start < budget:
    for idx in train_idx[torch.randperm(len(train_idx), device=dev)].split(args.batch)[:-1]:
        if step == 3:  # don't charge torch.compile's warm-up to the budget
            torch.cuda.synchronize()
            start = time.time()
        done = 0 if start is None else (time.time() - start) / budget
        if done >= 1:
            break
        warm = 0.03
        lr_scale = done / warm if done < warm else (1 - done) / (1 - warm)
        for o, lrs in zip(opts, base_lr):
            for g, lr in zip(o.param_groups, lrs):
                g["lr"] = lr * lr_scale

        with torch.autocast("cuda", amp):
            loss = F.cross_entropy(fast(batch(idx, aug)), labels[idx], label_smoothing=args.smoothing)
        scaler.scale(loss).backward()
        for o in opts:
            scaler.step(o)
        scaler.update()
        net.zero_grad(set_to_none=True)

        step, seen = step + 1, seen + len(idx)
        if step % 1000 == 0:
            print(f"step {step} loss {loss.item():.3f} | {done * args.minutes:.1f}/{args.minutes:.0f} min", flush=True)
        if time.time() - last_save > 600:
            save()
            last_save = time.time()

save()
elapsed = time.time() - start
top1, top1_recognized = evaluate()
row = {"name": args.name, "top1": round(top1, 4), "top1_recognized": round(top1_recognized, 4),
       "epochs": round(seen / len(train_idx), 2), "img_per_s": int(seen / elapsed),
       "params_M": round(sum(p.numel() for p in net.parameters()) / 1e6, 2), **vars(args)}
print(row)
log = os.path.join(os.path.dirname(os.path.abspath(__file__)), "results.csv")
with open(log, "a", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(row))
    if f.tell() == 0:
        w.writeheader()
    w.writerow(row)
