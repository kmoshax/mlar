"""GPU stroke rasterizer for Quick Draw.

All drawings live on the GPU as one flat uint8 point array (x, y, pen_up) + offsets (~130 B/drawing),
so the full 50M-drawing dataset fits in a T4. Each batch is augmented *in stroke space* and rendered
on the fly at any resolution, with drawing order encoded as a second channel.

render(...) -> float16 [B, 2, R, R]:  ch0 = ink (anti-aliased),  ch1 = ink * time (0 = first point, 1 = last)
"""
import math, torch

class StrokeBank:
    def __init__(self, pts, offsets, device="cuda", max_pts=192):
        self.pts = torch.as_tensor(pts, device=device)            # [P,3] uint8
        self.off = torch.as_tensor(offsets, device=device)        # [D+1] int64
        self.max_pts = max_pts
        self.dev = device

    def gather(self, idx):
        """-> xy float [B,K,2] (0..255), pen_up bool [B,K], valid bool [B,K]"""
        start, end = self.off[idx], self.off[idx + 1]
        n = (end - start).clamp(max=self.max_pts)
        ar = torch.arange(self.max_pts, device=self.dev)
        valid = ar[None] < n[:, None]
        g = (start[:, None] + ar[None]).clamp(max=len(self.pts) - 1)
        p = self.pts[g]
        xy = p[..., :2].float()
        pen = (p[..., 2] == 1) | (ar[None] == (n[:, None] - 1))   # truncated drawings end their last stroke
        return xy, pen & valid, valid


def augment_strokes(xy, pen, valid, strength=1.0, prefix_p=0.0, drop_p=0.0):
    B, K, _ = xy.shape
    d = xy.device
    t = valid.float().cumsum(1) / valid.float().sum(1, keepdim=True).clamp(min=1)  # time in [0,1]
    if prefix_p > 0:   # keep only the first part of some drawings -> learn to guess while drawing
        cut = torch.where(torch.rand(B, device=d) < prefix_p, torch.empty(B, device=d).uniform_(0.35, 1.0), torch.ones(B, device=d))
        keep = t <= cut[:, None] + 1e-6
        last = (keep & valid).float().cumsum(1).argmax(1)
        pen = pen | (torch.arange(K, device=d)[None] == last[:, None])
        valid = valid & keep
    if drop_p > 0:     # drop whole strokes (never all of them)
        sid = torch.cat([torch.zeros(B, 1, device=d), pen[:, :-1].float()], 1).cumsum(1).long()  # stroke id per point
        nst = (sid.masked_fill(~valid, 0).max(1).values + 1)
        r = torch.rand(B, 64, device=d) < drop_p
        r &= (nst > 2)[:, None]
        dropped = torch.gather(r, 1, sid.clamp(max=63))
        valid = valid & ~dropped
    if strength > 0:   # random affine + point jitter
        ang = (torch.rand(B, device=d) - 0.5) * math.radians(30) * strength
        sx = torch.exp((torch.rand(B, device=d) - 0.5) * 0.4 * strength)
        sy = sx * torch.exp((torch.rand(B, device=d) - 0.5) * 0.3 * strength)
        sh = (torch.rand(B, device=d) - 0.5) * 0.4 * strength
        flip = torch.where(torch.rand(B, device=d) < 0.5, -1.0, 1.0)
        c, s = torch.cos(ang), torch.sin(ang)
        M = torch.stack([torch.stack([c * sx * flip, -s * sy + sh * sx], -1), torch.stack([s * sx * flip, c * sy], -1)], 1)  # [B,2,2]
        xy = (xy - 127.5) @ M.transpose(1, 2) + 127.5
        xy = xy + torch.randn_like(xy) * 1.5 * strength
    return xy, pen, valid, t


def render(xy, pen, valid, t, R=64, width=None, margin=0.08, chunk=32):
    """Fit each drawing's bbox into the canvas (keeps aspect), then draw anti-aliased segments."""
    B, K, _ = xy.shape
    d = xy.device
    big = torch.tensor(1e9, device=d)
    lo = torch.where(valid[..., None], xy, big).amin(1)
    hi = torch.where(valid[..., None], xy, -big).amax(1)
    span = (hi - lo).amax(1).clamp(min=1.0)
    scale = (R * (1 - 2 * margin)) / span
    ctr = (lo + hi) / 2
    p = (xy - ctr[:, None]) * scale[:, None, None] + R / 2                          # pixel coords
    seg = valid[:, :-1] & valid[:, 1:] & ~pen[:, :-1]                               # segment j -> j+1
    dot = valid & pen & torch.cat([torch.ones(B, 1, dtype=torch.bool, device=d), pen[:, :-1]], 1)  # 1-point strokes
    a = torch.cat([p[:, :-1], p], 1); b = torch.cat([p[:, 1:], p], 1)
    on = torch.cat([seg, dot], 1)
    tt = torch.cat([t[:, :-1], t], 1)
    ys, xs = torch.meshgrid(torch.arange(R, device=d), torch.arange(R, device=d), indexing="ij")
    pix = torch.stack([xs, ys], -1).reshape(1, R * R, 1, 2).float() + 0.5            # [1,RR,1,2]
    best = torch.full((B, R * R), 1e9, device=d); bt = torch.zeros(B, R * R, device=d)
    S = a.shape[1]
    for s0 in range(0, S, chunk):
        A, Bp, O, T = a[:, s0:s0 + chunk], b[:, s0:s0 + chunk], on[:, s0:s0 + chunk], tt[:, s0:s0 + chunk]
        if not O.any(): continue
        ab = (Bp - A)[:, None]                                                        # [B,1,s,2]
        ap = pix - A[:, None]                                                         # [B,RR,s,2]
        h = ((ap * ab).sum(-1) / (ab * ab).sum(-1).clamp(min=1e-6)).clamp(0, 1)
        dist = (ap - h[..., None] * ab).pow(2).sum(-1)                                # squared distance
        dist = dist.masked_fill(~O[:, None], 1e9)
        m, j = dist.min(-1)
        upd = m < best
        best = torch.where(upd, m, best); bt = torch.where(upd, torch.gather(T, 1, j), bt)
    w = width if width is not None else R / 28 * 1.0                                 # stroke half-width ~ dataset look
    ink = (w + 0.5 - best.sqrt()).clamp(0, 1)
    return torch.stack([ink, ink * bt], 1).view(B, 2, R, R).half()


def render_fast(xy, pen, valid, t, R=64, margin=0.08, thick=None):
    """Splat renderer: sample points along every segment, scatter them into the grid, then thicken.
    Cost scales with ink length, not with pixels x segments. Same output format as render()."""
    import torch.nn.functional as F
    B, K, _ = xy.shape
    d = xy.device
    big = torch.tensor(1e9, device=d)
    lo = torch.where(valid[..., None], xy, big).amin(1)
    hi = torch.where(valid[..., None], xy, -big).amax(1)
    span = (hi - lo).amax(1).clamp(min=1.0)
    scale = (R * (1 - 2 * margin)) / span
    ctr = (lo + hi) / 2
    p = (xy - ctr[:, None]) * scale[:, None, None] + R / 2
    seg = valid[:, :-1] & valid[:, 1:] & ~pen[:, :-1]
    dot = valid & pen & torch.cat([torch.ones(B, 1, dtype=torch.bool, device=d), pen[:, :-1]], 1)
    a = torch.cat([p[:, :-1], p], 1); b = torch.cat([p[:, 1:], p], 1)
    ta = torch.cat([t[:, :-1], t], 1); tb = torch.cat([t[:, 1:], t], 1)
    on = torch.cat([seg, dot], 1)
    L = ((b - a).norm(dim=-1) * on).max().item()
    M = int(min(max(2, math.ceil(L / 0.5) + 1), 2 * R))
    u = torch.linspace(0, 1, M, device=d)
    q = a[:, :, None] + (b - a)[:, :, None] * u[None, None, :, None]          # [B,S,M,2]
    tq = ta[:, :, None] + (tb - ta)[:, :, None] * u[None, None, :]
    ix = q[..., 0].floor().long().clamp(0, R - 1); iy = q[..., 1].floor().long().clamp(0, R - 1)
    flat = (torch.arange(B, device=d)[:, None, None] * (R * R) + iy * R + ix)
    m = on[:, :, None].expand_as(flat)
    flat = flat[m]; tq = tq[m]
    ink = torch.zeros(B * R * R, device=d); tim = torch.zeros(B * R * R, device=d)
    ink.index_fill_(0, flat, 1.0)
    tim.scatter_reduce_(0, flat, tq + 1e-3, reduce="amax")
    ink = ink.view(B, 1, R, R); tim = tim.view(B, 1, R, R)
    k = thick if thick is not None else max(1, int(round(R / 28 * 1.2))) | 1   # odd dilation size ~ dataset stroke width
    if k > 1:
        ink = F.max_pool2d(ink, k, 1, k // 2); tim = F.max_pool2d(tim, k, 1, k // 2)
    ink = F.avg_pool2d(ink, 3, 1, 1)                                           # soft edges
    return torch.cat([ink, ink * tim.clamp(max=1)], 1).half()
