import math
import torch
import torch.nn.functional as F


class Strokes:
    """Every drawing as rows of (x, y, pen_up) in one flat uint8 tensor, plus where each drawing starts."""

    def __init__(self, pts, offsets, device="cuda", max_pts=192):
        self.pts = torch.tensor(pts, device=device)
        self.off = torch.tensor(offsets, device=device)
        self.k = torch.arange(max_pts, device=device)

    def batch(self, idx):
        start = self.off[idx]
        n = (self.off[idx + 1] - start).clamp(max=len(self.k))
        valid = self.k < n[:, None]
        p = self.pts[(start[:, None] + self.k).clamp(max=len(self.pts) - 1)]
        pen = ((p[..., 2] == 1) | (self.k == n[:, None] - 1)) & valid
        return p[..., :2].float(), pen, valid


def rand(n, device, lo, hi):
    return torch.empty(n, device=device).uniform_(lo, hi)


def augment(xy, pen, valid, strength=1.0, prefix=0.0, drop=0.0):
    """Returns the drawing plus each point's time (0..1). Time is taken before cutting, so a cut drawing
    still looks "early" — that is what teaches the model to guess while someone is drawing."""
    B, K, _ = xy.shape
    dev = xy.device
    t = valid.float().cumsum(1) / valid.float().sum(1, keepdim=True).clamp(min=1)

    if prefix:
        cut = torch.where(torch.rand(B, device=dev) < prefix, rand(B, dev, 0.35, 1.0), 1.0)
        valid = valid & (t <= cut[:, None] + 1e-6)
        pen = pen | (torch.arange(K, device=dev) == valid.float().cumsum(1).argmax(1, keepdim=True))

    if drop:
        stroke = torch.cat([torch.zeros_like(pen[:, :1]), pen[:, :-1]], 1).cumsum(1).clamp(max=63)
        many = stroke.masked_fill(~valid, 0).amax(1) >= 2
        gone = (torch.rand(B, 64, device=dev) < drop) & many[:, None]
        valid = valid & ~gone.gather(1, stroke)

    if strength:
        a = rand(B, dev, -0.5, 0.5) * math.radians(30) * strength
        sx = torch.exp(rand(B, dev, -0.2, 0.2) * strength)
        sy = sx * torch.exp(rand(B, dev, -0.15, 0.15) * strength)
        shear = rand(B, dev, -0.2, 0.2) * strength
        flip = torch.where(torch.rand(B, device=dev) < 0.5, -1.0, 1.0)
        c, s = torch.cos(a), torch.sin(a)
        M = torch.stack([torch.stack([c * sx * flip, -s * sy + shear * sx], -1),
                         torch.stack([s * sx * flip, c * sy], -1)], 1)
        xy = (xy - 127.5) @ M.transpose(1, 2) + 127.5 + torch.randn_like(xy) * 1.5 * strength

    return xy, pen, valid, t


def render(xy, pen, valid, t, res=48, margin=0.08):
    """Two channels: ink, and ink × time. Points are sampled along each segment and splatted into the grid,
    then thickened to roughly the stroke width of the original 28×28 Quick Draw bitmaps."""
    B = xy.shape[0]
    dev = xy.device
    lo = torch.where(valid[..., None], xy, 1e9).amin(1)
    hi = torch.where(valid[..., None], xy, -1e9).amax(1)
    scale = res * (1 - 2 * margin) / (hi - lo).amax(1).clamp(min=1)
    p = (xy - (lo + hi)[:, None] / 2) * scale[:, None, None] + res / 2

    first = torch.cat([torch.ones_like(pen[:, :1]), pen[:, :-1]], 1)
    on = torch.cat([valid[:, :-1] & valid[:, 1:] & ~pen[:, :-1], valid & pen & first], 1)
    a, b = torch.cat([p[:, :-1], p], 1), torch.cat([p[:, 1:], p], 1)
    ta, tb = torch.cat([t[:, :-1], t], 1), torch.cat([t[:, 1:], t], 1)

    longest = ((b - a).norm(dim=-1) * on).max().item()
    u = torch.linspace(0, 1, min(max(2, math.ceil(longest / 0.5) + 1), 2 * res), device=dev)
    q = (a[:, :, None] + (b - a)[:, :, None] * u[:, None]).floor().long().clamp(0, res - 1)
    tq = ta[:, :, None] + (tb - ta)[:, :, None] * u
    cell = torch.arange(B, device=dev)[:, None, None] * res * res + q[..., 1] * res + q[..., 0]
    keep = on[:, :, None].expand_as(cell)

    ink = torch.zeros(B * res * res, device=dev).index_fill_(0, cell[keep], 1.0)
    tim = torch.zeros(B * res * res, device=dev).scatter_reduce_(0, cell[keep], tq[keep] + 1e-3, "amax")
    k = max(1, round(res / 28 * 1.2)) | 1
    ink = F.max_pool2d(ink.view(B, 1, res, res), k, 1, k // 2)
    tim = F.max_pool2d(tim.view(B, 1, res, res), k, 1, k // 2)
    ink = F.avg_pool2d(ink, 3, 1, 1)
    return torch.cat([ink, ink * tim.clamp(max=1)], 1).half()


def images(strokes, idx, res, aug=None):
    xy, pen, valid = strokes.batch(idx)
    return render(*augment(xy, pen, valid, **(aug or {"strength": 0})), res=res)
