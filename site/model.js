// Web Worker: stroke preprocessing (like Quick Draw "simplified") + GPU-trainer-identical rasterizer + CNN, no libraries.
let NET = null, CLASSES = [], INP = null;

async function loadNet() {
  // Normal hosting: fetch the files next to the page. Single-file build: they are embedded (QD_META / QD_W base64).
  const b64 = s => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
  const [meta, buf] = await Promise.all([
    self.QD_META ? Promise.resolve(self.QD_META) : fetch('model/meta.json').then(r => r.json()),
    self.QD_W ? Promise.resolve(b64(self.QD_W)) : fetch('model/weights.bin').then(r => r.arrayBuffer())]);
  const deq = (L, k) => { const q = new Int8Array(buf, L.q, L.cout * k), s = new Float32Array(buf, L.s, L.cout), w = new Float32Array(L.cout * k);
    for (let o = 0; o < L.cout; o++) for (let i = 0; i < k; i++) w[o * k + i] = q[o * k + i] * s[o]; return w; };
  const prep = L => ({ cin: L.cin, cout: L.cout, stride: L.stride || 1, w: deq(L, L.cin * 9), b: new Float32Array(buf, L.b, L.cout).slice() });
  NET = meta.layers.map(L => L.type === 'conv' ? { t: 'conv', ...prep(L) } : L.type === 'res' ? { t: 'res', c: L.convs.map(prep) }
    : L.type === 'linear' ? { t: 'lin', cin: L.cin, cout: L.cout, w: deq(L, L.cin) } : { t: L.type });
  CLASSES = meta.classes; INP = meta.input;
}

// ---------- preprocessing: same steps Google used for the "simplified" dataset ----------
function rdp(pts, eps) {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1]; const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
  let dmax = -1, k = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i];
    const d = L < 1e-9 ? Math.hypot(px - ax, py - ay) : Math.abs(dy * px - dx * py + bx * ay - by * ax) / L;
    if (d > dmax) { dmax = d; k = i; }
  }
  if (dmax <= eps) return [pts[0], pts[pts.length - 1]];
  return rdp(pts.slice(0, k + 1), eps).slice(0, -1).concat(rdp(pts.slice(k), eps));
}
function simplify(strokes) {   // align to 0, scale max side to 255, resample 1px, RDP eps=2, round
  const all = strokes.flat(); if (!all.length) return [];
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of all) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const s = 255 / Math.max(x1 - x0, y1 - y0, 1);
  return strokes.map(st => {
    const p = st.map(([x, y]) => [(x - x0) * s, (y - y0) * s]);
    const r = [p[0]];
    for (let i = 1; i < p.length; i++) { const [ax, ay] = r[r.length - 1], [bx, by] = p[i], d = Math.hypot(bx - ax, by - ay);
      const n = Math.floor(d); for (let k = 1; k <= n; k++) r.push([ax + (bx - ax) * k / d, ay + (by - ay) * k / d]);
      if (d - n > 1e-6) r.push([bx, by]); }
    return rdp(r, 2.0).map(([x, y]) => [Math.round(x), Math.round(y)]);
  });
}

// ---------- rasterizer: mirrors raster.py render_fast (splat + 3x3 max dilation + 3x3 box blur) ----------
function render(strokes, R, flip) {
  const pts = [], pen = []; for (const st of strokes) st.forEach((p, i) => { pts.push(flip ? [255 - p[0], p[1]] : p); pen.push(i === st.length - 1); });
  const n = pts.length, img = new Float32Array(2 * R * R); if (!n) return img;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const scale = R * (1 - 2 * INP.margin) / Math.max(x1 - x0, y1 - y0, 1), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const P = pts.map(([x, y]) => [(x - cx) * scale + R / 2, (y - cy) * scale + R / 2]);
  const T = pts.map((_, j) => (j + 1) / n);
  const segs = [];
  for (let j = 0; j < n; j++) {
    if (j < n - 1 && !pen[j]) segs.push([j, j + 1]);
    if (pen[j] && (j === 0 || pen[j - 1])) segs.push([j, j]);   // 1-point stroke = dot
  }
  let L = 0; for (const [a, b] of segs) L = Math.max(L, Math.hypot(P[b][0] - P[a][0], P[b][1] - P[a][1]));
  const M = Math.min(Math.max(2, Math.ceil(L / 0.5) + 1), 2 * R);
  const ink = new Float32Array(R * R), tim = new Float32Array(R * R);
  for (const [a, b] of segs) for (let k = 0; k < M; k++) {
    const u = k / (M - 1), qx = P[a][0] + (P[b][0] - P[a][0]) * u, qy = P[a][1] + (P[b][1] - P[a][1]) * u, tq = T[a] + (T[b] - T[a]) * u + 1e-3;
    const ix = Math.min(R - 1, Math.max(0, Math.floor(qx))), iy = Math.min(R - 1, Math.max(0, Math.floor(qy))), o = iy * R + ix;
    ink[o] = 1; if (tq > tim[o]) tim[o] = tq;
  }
  const kk = Math.max(1, Math.round(R / 28 * 1.2)) | 1, h = kk >> 1;
  const dil = src => { if (kk === 1) return src; const o = new Float32Array(R * R);
    for (let y = 0; y < R; y++) for (let x = 0; x < R; x++) { let m = 0;
      for (let dy = -h; dy <= h; dy++) { const yy = y + dy; if (yy < 0 || yy >= R) continue;
        for (let dx = -h; dx <= h; dx++) { const xx = x + dx; if (xx >= 0 && xx < R && src[yy * R + xx] > m) m = src[yy * R + xx]; } }
      o[y * R + x] = m; } return o; };
  const di = dil(ink), dt = dil(tim);
  for (let y = 0; y < R; y++) for (let x = 0; x < R; x++) { let s = 0;
    for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= R) continue;
      for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx >= 0 && xx < R) s += di[yy * R + xx]; } }
    const v = s / 9, o = y * R + x; img[o] = v; img[R * R + o] = v * Math.min(dt[o], 1); }
  return img;
}

// ---------- CNN ----------
function erf(x) { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + 0.3275911 * x);
  return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)); }
function conv(x, H, W, L) {           // 3x3, pad 1, stride s, + bias, + GELU  -> [out, H', W']
  const s = L.stride, Ho = Math.floor((H - 1) / s) + 1, Wo = Math.floor((W - 1) / s) + 1, HW = Ho * Wo, K = L.cin * 9, cols = new Float32Array(K * HW);
  for (let c = 0; c < L.cin; c++) for (let ky = 0; ky < 3; ky++) for (let kx = 0; kx < 3; kx++) {
    const base = (c * 9 + ky * 3 + kx) * HW;
    for (let yy = 0; yy < Ho; yy++) { const sy = yy * s + ky - 1; if (sy < 0 || sy >= H) continue;
      for (let xx = 0; xx < Wo; xx++) { const sx = xx * s + kx - 1; if (sx >= 0 && sx < W) cols[base + yy * Wo + xx] = x[c * H * W + sy * W + sx]; } } }
  const out = new Float32Array(L.cout * HW);
  for (let o = 0; o < L.cout; o++) { const ob = o * HW, wb = o * K; out.fill(L.b[o], ob, ob + HW);
    for (let k = 0; k < K; k++) { const wv = L.w[wb + k]; if (wv === 0) continue; const cb = k * HW;
      for (let p = 0; p < HW; p++) out[ob + p] += wv * cols[cb + p]; }
    for (let p = ob; p < ob + HW; p++) { const v = out[p]; out[p] = 0.5 * v * (1 + erf(v * 0.7071067811865476)); } }
  return [out, Ho, Wo];
}
function forward(img, C) {
  let x = img, H = INP.res, W = INP.res;
  for (const L of NET) {
    if (L.t === 'conv') { [x, H, W] = conv(x, H, W, L); C = L.cout; }
    else if (L.t === 'res') { const [a] = conv(x, H, W, L.c[0]); const [y] = conv(a, H, W, L.c[1]); for (let i = 0; i < x.length; i++) y[i] += x[i]; x = y; }
    else if (L.t === 'pool') { const h = H >> 1, w = W >> 1, o = new Float32Array(C * h * w);
      for (let c = 0; c < C; c++) for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) { const b = c * H * W + 2 * i * W + 2 * j;
        o[c * h * w + i * w + j] = Math.max(x[b], x[b + 1], x[b + W], x[b + W + 1]); }
      x = o; H = h; W = w; }
    else if (L.t === 'gmaxavg') { const o = new Float32Array(2 * C);
      for (let c = 0; c < C; c++) { let m = -Infinity, s = 0; for (let p = 0; p < H * W; p++) { const v = x[c * H * W + p]; if (v > m) m = v; s += v; } o[c] = m; o[C + c] = s / (H * W); }
      x = o; }
    else if (L.t === 'lin') { const o = new Float32Array(L.cout); let mx = -Infinity;
      for (let r = 0; r < L.cout; r++) { let s = 0; for (let i = 0; i < L.cin; i++) s += L.w[r * L.cin + i] * x[i]; o[r] = s; mx = Math.max(mx, s); }
      let z = 0; for (let r = 0; r < L.cout; r++) { o[r] = Math.exp(o[r] - mx); z += o[r]; } for (let r = 0; r < L.cout; r++) o[r] /= z; x = o; }
  }
  return x;
}
function predictStrokes(simplified, tta) {
  const R = INP.res, C = INP.channels;
  const run = flip => { const im = render(simplified, R, flip); return forward(C === 2 ? im : im.subarray(0, R * R), C); };
  const p = run(false);
  if (tta) { const q = run(true); for (let i = 0; i < p.length; i++) p[i] = (p[i] + q[i]) / 2; }
  return p;
}

// ---------- worker protocol ----------
const ready = loadNet().then(() => postMessage({ type: 'ready', classes: CLASSES, input: INP }))
  .catch(e => postMessage({ type: 'error', message: e.message }));
onmessage = async ({ data }) => {
  await ready;
  if (data.type === 'predict') {
    const t = performance.now();
    const simp = simplify(data.strokes);
    const p = predictStrokes(simp, data.tta);
    const preview = render(simp, INP.res, false).slice(0, INP.res * INP.res);
    postMessage({ type: 'probs', id: data.id, p, preview, res: INP.res, ms: performance.now() - t }, [p.buffer, preview.buffer]);
  } else if (data.type === 'selftest') {    // test.json strokes are already "simplified" (0..255 ints)
    const t = await fetch('model/test.json').then(r => r.json()); let same = 0, ink = 0;
    t.strokes.forEach((st, i) => { const im = render(st, INP.res, false); ink += im.subarray(0, INP.res * INP.res).reduce((a, b) => a + b, 0) / (INP.res * INP.res);
      const p = forward(INP.channels === 2 ? im : im.subarray(0, INP.res * INP.res), INP.channels); let m = 0;
      for (let k = 1; k < p.length; k++) if (p[k] > p[m]) m = k; if (m === t.top[i]) same++; });
    postMessage({ type: 'selftest', result: `${same}/${t.strokes.length} match PyTorch · ink mean JS ${(ink / t.strokes.length).toFixed(3)} vs torch ${t.ink_mean.toFixed(3)}` });
  }
};
