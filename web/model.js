// Runs in a Web Worker: strokes -> the same 2-channel image the model was trained on -> CNN -> probabilities.
let layers, classes, input;

const fromBase64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;

async function load() {
  const meta = self.QD_META || await (await fetch('model/meta.json')).json();
  const buf = self.QD_W ? fromBase64(self.QD_W) : await (await fetch('model/weights.bin')).arrayBuffer();
  const weights = (L, k) => {
    const q = new Int8Array(buf, L.q, L.cout * k), s = new Float32Array(buf, L.s, L.cout);
    return Float32Array.from(q, (v, i) => v * s[Math.floor(i / k)]);
  };
  const conv = L => ({ ...L, w: weights(L, L.cin * 9), b: new Float32Array(buf, L.b, L.cout) });
  layers = meta.layers.map(L =>
    L.type === 'conv' ? conv(L) :
    L.type === 'res' ? { ...L, convs: L.convs.map(conv) } :
    L.type === 'linear' ? { ...L, w: weights(L, L.cin) } : L);
  ({ classes, input } = meta);
}

// The dataset's "simplified" format: scale to 0..255, resample every 1px, Ramer–Douglas–Peucker with ε = 2.
function simplify(strokes) {
  const all = strokes.flat();
  const x0 = Math.min(...all.map(p => p[0])), y0 = Math.min(...all.map(p => p[1]));
  const s = 255 / Math.max(Math.max(...all.map(p => p[0])) - x0, Math.max(...all.map(p => p[1])) - y0, 1);
  return strokes.map(stroke => {
    const p = stroke.map(([x, y]) => [(x - x0) * s, (y - y0) * s]), out = [p[0]];
    for (const [bx, by] of p.slice(1)) {
      const [ax, ay] = out[out.length - 1], d = Math.hypot(bx - ax, by - ay);
      for (let k = 1; k <= d; k++) out.push([ax + (bx - ax) * k / d, ay + (by - ay) * k / d]);
      if (d % 1 > 1e-6) out.push([bx, by]);
    }
    return rdp(out, 2).map(q => q.map(Math.round));
  });
}

function rdp(p, eps) {
  if (p.length < 3) return p;
  const [a, b] = [p[0], p[p.length - 1]], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
  const dist = q => len < 1e-9 ? Math.hypot(q[0] - a[0], q[1] - a[1]) : Math.abs(dy * q[0] - dx * q[1] + b[0] * a[1] - b[1] * a[0]) / len;
  let far = 0, max = -1;
  p.forEach((q, i) => { if (i && i < p.length - 1 && dist(q) > max) [max, far] = [dist(q), i]; });
  return max <= eps ? [a, b] : [...rdp(p.slice(0, far + 1), eps).slice(0, -1), ...rdp(p.slice(far), eps)];
}

// Same as render() in train/render.py.
function render(strokes, flip) {
  const R = input.res, pts = [], ends = [];
  for (const st of strokes) st.forEach((p, i) => { pts.push(flip ? [255 - p[0], p[1]] : p); ends.push(i === st.length - 1); });
  const n = pts.length, xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const scale = R * (1 - 2 * input.margin) / Math.max(x1 - x0, y1 - y0, 1);
  const P = pts.map(([x, y]) => [(x - (x0 + x1) / 2) * scale + R / 2, (y - (y0 + y1) / 2) * scale + R / 2]);
  const T = P.map((_, j) => (j + 1) / n);

  const segs = [];
  for (let j = 0; j < n; j++) {
    if (j < n - 1 && !ends[j]) segs.push([j, j + 1]);
    if (ends[j] && (j === 0 || ends[j - 1])) segs.push([j, j]);
  }
  const longest = Math.max(0, ...segs.map(([a, b]) => Math.hypot(P[b][0] - P[a][0], P[b][1] - P[a][1])));
  const M = Math.min(Math.max(2, Math.ceil(longest / 0.5) + 1), 2 * R);
  const ink = new Float32Array(R * R), time = new Float32Array(R * R), cell = v => Math.min(R - 1, Math.max(0, Math.floor(v)));
  for (const [a, b] of segs) for (let k = 0; k < M; k++) {
    const u = k / (M - 1), i = cell(P[a][1] + (P[b][1] - P[a][1]) * u) * R + cell(P[a][0] + (P[b][0] - P[a][0]) * u);
    ink[i] = 1;
    time[i] = Math.max(time[i], T[a] + (T[b] - T[a]) * u + 1e-3);
  }

  const k = Math.max(1, Math.round(R / 28 * 1.2)) | 1;
  const window = (src, r, f) => Float32Array.from(src, (_, i) => {
    const x = i % R, y = (i / R) | 0, vals = [];
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && xx < R && yy >= 0 && yy < R) vals.push(src[yy * R + xx]);
    }
    return f(vals);
  });
  const maxOf = v => Math.max(...v), boxBlur = v => v.reduce((a, b) => a + b, 0) / 9;
  const thick = window(window(ink, k >> 1, maxOf), 1, boxBlur), late = window(time, k >> 1, maxOf);
  const img = new Float32Array(2 * R * R);
  img.set(thick);
  img.set(thick.map((v, i) => v * Math.min(late[i], 1)), R * R);
  return img;
}

const gelu = x => 0.5 * x * (1 + erf(x / Math.SQRT2));
function erf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return Math.sign(x) * y;
}

// 3×3 convolution with padding 1, as a matrix product over unrolled patches.
function conv(x, H, W, L) {
  const s = L.stride, h = Math.ceil(H / s), w = Math.ceil(W / s), K = L.cin * 9, cols = new Float32Array(K * h * w);
  for (let c = 0; c < L.cin; c++) for (let ky = 0; ky < 3; ky++) for (let kx = 0; kx < 3; kx++) {
    const row = (c * 9 + ky * 3 + kx) * h * w;
    for (let y = 0; y < h; y++) for (let xx = 0; xx < w; xx++) {
      const sy = y * s + ky - 1, sx = xx * s + kx - 1;
      if (sy >= 0 && sy < H && sx >= 0 && sx < W) cols[row + y * w + xx] = x[(c * H + sy) * W + sx];
    }
  }
  const out = new Float32Array(L.cout * h * w);
  for (let o = 0; o < L.cout; o++) {
    const acc = out.subarray(o * h * w, (o + 1) * h * w).fill(L.b[o]);
    for (let k = 0; k < K; k++) {
      const wk = L.w[o * K + k], col = cols.subarray(k * h * w, (k + 1) * h * w);
      if (wk) for (let p = 0; p < acc.length; p++) acc[p] += wk * col[p];
    }
    for (let p = 0; p < acc.length; p++) acc[p] = gelu(acc[p]);
  }
  return [out, h, w];
}

function forward(x) {
  let H = input.res, W = input.res, C = input.channels;
  for (const L of layers) {
    if (L.type === 'conv') { [x, H, W] = conv(x, H, W, L); C = L.cout; }
    if (L.type === 'res') { const [y] = conv(conv(x, H, W, L.convs[0])[0], H, W, L.convs[1]); x = y.map((v, i) => v + x[i]); }
    if (L.type === 'pool') {
      const h = H >> 1, w = W >> 1, at = (c, y, xx) => x[(c * H + y) * W + xx];
      x = Float32Array.from({ length: C * h * w }, (_, i) => {
        const c = (i / (h * w)) | 0, y = 2 * (((i / w) | 0) % h), xx = 2 * (i % w);
        return Math.max(at(c, y, xx), at(c, y, xx + 1), at(c, y + 1, xx), at(c, y + 1, xx + 1));
      });
      [H, W] = [h, w];
    }
    if (L.type === 'gmaxavg') {
      const ch = c => x.subarray(c * H * W, (c + 1) * H * W);
      x = Float32Array.from({ length: 2 * C }, (_, i) => i < C ? Math.max(...ch(i)) : ch(i - C).reduce((a, b) => a + b) / (H * W));
    }
    if (L.type === 'linear') {
      const logits = Float32Array.from({ length: L.cout }, (_, r) => L.w.subarray(r * L.cin, (r + 1) * L.cin).reduce((a, w, i) => a + w * x[i], 0));
      const max = Math.max(...logits), e = logits.map(v => Math.exp(v - max)), z = e.reduce((a, b) => a + b);
      x = e.map(v => v / z);
    }
  }
  return x;
}

// Averaging with the mirrored drawing (it was trained with random flips) is a little more accurate.
function predict(strokes, both) {
  const p = forward(render(strokes, false));
  if (both) forward(render(strokes, true)).forEach((v, i) => { p[i] = (p[i] + v) / 2; });
  return p;
}

const ready = load().then(() => postMessage({ type: 'ready', classes }), e => postMessage({ type: 'error', message: e.message }));

onmessage = async ({ data }) => {
  await ready;
  if (data.type === 'predict') {
    const strokes = simplify(data.strokes), p = predict(strokes, data.both);
    postMessage({ type: 'probs', p, preview: render(strokes, false).slice(0, input.res ** 2), res: input.res });
  }
  if (data.type === 'selftest') {
    const t = await (await fetch('model/test.json')).json();
    const same = t.strokes.filter((s, i) => { const p = forward(render(s, false)); return p.indexOf(Math.max(...p)) === t.top[i]; }).length;
    postMessage({ type: 'selftest', result: `${same}/${t.strokes.length} match PyTorch` });
  }
};
