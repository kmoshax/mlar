import torch
import torch.nn as nn
import torch.nn.functional as F


def conv(cin, cout, stride=1):
    return nn.Sequential(nn.Conv2d(cin, cout, 3, stride, 1, bias=False), nn.BatchNorm2d(cout), nn.GELU())


class Res(nn.Module):
    def __init__(self, c):
        super().__init__()
        self.f = nn.Sequential(conv(c, c), conv(c, c))

    def forward(self, x):
        return x + self.f(x)


class Net(nn.Module):
    def __init__(self, classes, res=48, widths=(48, 128, 256, 384), channels=2):
        super().__init__()
        w = widths
        self.res = res
        self.body = nn.Sequential(
            conv(channels, w[0], 2 if res >= 48 else 1), Res(w[0]), nn.MaxPool2d(2),
            conv(w[0], w[1]), Res(w[1]), nn.MaxPool2d(2),
            conv(w[1], w[2]), Res(w[2]),
            conv(w[2], w[3]))
        self.head = nn.Linear(2 * w[3], classes, bias=False)

    def forward(self, x):
        h = self.body(x)
        # adaptive pools rather than amax/mean: the latter give NaN gradients in fp16 under torch.compile
        h = torch.cat([F.adaptive_max_pool2d(h, 1), F.adaptive_avg_pool2d(h, 1)], 1).flatten(1)
        return self.head(h) / 8.0  # a temperature that keeps early logits small


def orthogonalize(G, steps=5):
    """Newton–Schulz iteration: pushes G's singular values toward 1 (the core of Muon)."""
    a, b, c = 3.4445, -4.7750, 2.0315
    X = G.bfloat16() if torch.cuda.is_bf16_supported(including_emulation=False) else G.float()
    tall = X.size(0) > X.size(1)
    X = X.T if tall else X
    X = X / (X.norm() + 1e-7)
    for _ in range(steps):
        A = X @ X.T
        X = a * X + (b * A + c * A @ A) @ X
    return X.T if tall else X


class Muon(torch.optim.Optimizer):
    """Momentum whose update is orthogonalized per weight matrix (conv kernels are flattened to 2-D)."""

    def __init__(self, params, lr=0.04, momentum=0.95, wd=0.01):
        super().__init__(params, dict(lr=lr, momentum=momentum, wd=wd))

    @torch.no_grad()
    def step(self, closure=None):
        for g in self.param_groups:
            for p in g["params"]:
                if p.grad is None:
                    continue
                buf = self.state[p].setdefault("buf", torch.zeros_like(p))
                buf.lerp_(p.grad, 1 - g["momentum"])
                u = p.grad.lerp(buf, g["momentum"]).flatten(1)
                scale = max(1, u.size(0) / u.size(1)) ** 0.5
                p.mul_(1 - g["lr"] * g["wd"]).add_(orthogonalize(u).view_as(p).to(p.dtype), alpha=-g["lr"] * scale)


def optimizers(net, lr_muon=0.04, lr_adam=3e-3):
    kernels = [p for p in net.body.parameters() if p.ndim == 4]
    norms = [p for p in net.body.parameters() if p.ndim != 4]
    adam = torch.optim.AdamW([{"params": norms, "weight_decay": 0}, {"params": net.head.parameters(), "weight_decay": 0.01}],
                             lr=lr_adam, betas=(0.9, 0.98))
    return Muon(kernels, lr=lr_muon), adam
