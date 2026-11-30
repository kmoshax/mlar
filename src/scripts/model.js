let input, SIZE, layers;

export function load(meta, weights) {
  const dequantize = ({ cout, q, s }, rowLength) => {
    const values = new Int8Array(weights, q, cout * rowLength);
    const scales = new Float32Array(weights, s, cout);
    return Float32Array.from(values, (v, i) => v * scales[Math.floor(i / rowLength)]);
  };
  const loadConv = (layer) => ({
    ...layer,
    w: dequantize(layer, layer.cin * 9),
    b: new Float32Array(weights, layer.b, layer.cout),
  });

  input = meta.input;
  SIZE = input.res;
  layers = meta.layers.map((layer) => {
    if (layer.type === "conv") return loadConv(layer);
    if (layer.type === "res") return { ...layer, convs: layer.convs.map(loadConv) };
    if (layer.type === "linear") return { ...layer, w: dequantize(layer, layer.cin) };
    return layer;
  });
}

// Same steps Google used for the "simplified" dataset: scale to 0..255, resample every pixel, RDP with ε = 2.
export function simplify(strokes) {
  const points = strokes.flat();
  const left = Math.min(...points.map((p) => p[0]));
  const top = Math.min(...points.map((p) => p[1]));
  const width = Math.max(...points.map((p) => p[0])) - left;
  const height = Math.max(...points.map((p) => p[1])) - top;
  const scale = 255 / Math.max(width, height, 1);

  return strokes.map((stroke) => {
    const scaled = stroke.map(([x, y]) => [(x - left) * scale, (y - top) * scale]);
    const even = [scaled[0]];
    for (const [x, y] of scaled.slice(1)) {
      const [px, py] = even.at(-1);
      const length = Math.hypot(x - px, y - py);
      for (let k = 1; k <= length; k++)
        even.push([px + ((x - px) * k) / length, py + ((y - py) * k) / length]);
      if (length % 1 > 1e-6) even.push([x, y]);
    }
    return rdp(even, 2).map(([x, y]) => [Math.round(x), Math.round(y)]);
  });
}

function rdp(points, epsilon) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points.at(-1)];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  let far = 0;
  let farthest = -1;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const d = length
      ? Math.abs(dy * x - dx * y + b[0] * a[1] - b[1] * a[0]) / length
      : Math.hypot(x - a[0], y - a[1]);
    if (d > farthest) [farthest, far] = [d, i];
  }
  if (farthest <= epsilon) return [a, b];
  return [...rdp(points.slice(0, far + 1), epsilon).slice(0, -1), ...rdp(points.slice(far), epsilon)];
}

// Must match render() in the notebook exactly: channel 0 is ink, channel 1 is ink × when it was drawn.
export function render(strokes, mirror = false) {
  const points = strokes.flat().map(([x, y]) => [mirror ? 255 - x : x, y]);
  const ends = strokes.flatMap((s) => s.map((_, i) => i === s.length - 1));
  const n = points.length;
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = (SIZE * (1 - 2 * input.margin)) / Math.max(x1 - x0, y1 - y0, 1);
  const at = points.map(([x, y]) => [
    (x - (x0 + x1) / 2) * scale + SIZE / 2,
    (y - (y0 + y1) / 2) * scale + SIZE / 2,
  ]);
  const time = points.map((_, i) => (i + 1) / n);

  const segments = [];
  for (let i = 0; i < n; i++) {
    if (i < n - 1 && !ends[i]) segments.push([i, i + 1]);
    if (ends[i] && (i === 0 || ends[i - 1])) segments.push([i, i]);
  }
  const longest = Math.max(
    0,
    ...segments.map(([a, b]) => Math.hypot(at[b][0] - at[a][0], at[b][1] - at[a][1])),
  );
  const steps = Math.min(Math.max(2, Math.ceil(longest / 0.5) + 1), 2 * SIZE);
  const cell = (v) => Math.min(SIZE - 1, Math.max(0, Math.floor(v)));

  const ink = new Float32Array(SIZE * SIZE);
  const drawnAt = new Float32Array(SIZE * SIZE);
  for (const [a, b] of segments) {
    for (let k = 0; k < steps; k++) {
      const t = k / (steps - 1);
      const i =
        cell(at[a][1] + (at[b][1] - at[a][1]) * t) * SIZE + cell(at[a][0] + (at[b][0] - at[a][0]) * t);
      ink[i] = 1;
      drawnAt[i] = Math.max(drawnAt[i], time[a] + (time[b] - time[a]) * t + 1e-3);
    }
  }

  const radius = (Math.max(1, Math.round((SIZE / 28) * 1.2)) | 1) >> 1;
  const thickInk = around(around(ink, radius, Math.max), 1, (...v) => v.reduce((a, b) => a + b) / 9);
  const thickTime = around(drawnAt, radius, Math.max);
  const image = new Float32Array(2 * SIZE * SIZE);
  image.set(thickInk);
  image.set(
    thickInk.map((v, i) => v * Math.min(thickTime[i], 1)),
    SIZE * SIZE,
  );
  return image;
}

function around(grid, r, combine) {
  return grid.map((_, i) => {
    const x = i % SIZE;
    const y = Math.floor(i / SIZE);
    const values = [];
    for (let yy = Math.max(0, y - r); yy <= Math.min(SIZE - 1, y + r); yy++)
      for (let xx = Math.max(0, x - r); xx <= Math.min(SIZE - 1, x + r); xx++)
        values.push(grid[yy * SIZE + xx]);
    return combine(...values);
  });
}

function gelu(x) {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const erf =
    1 -
    t *
      (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
      Math.exp((-x * x) / 2);
  return 0.5 * x * (1 + Math.sign(x) * erf);
}

function conv(x, size, { cin, cout, stride, w, b }) {
  const out = Math.ceil(size / stride);
  const area = out * out;
  const patches = new Float32Array(cin * 9 * area);
  for (let c = 0; c < cin; c++)
    for (let k = 0; k < 9; k++)
      for (let y = 0; y < out; y++)
        for (let xx = 0; xx < out; xx++) {
          const sy = y * stride + Math.floor(k / 3) - 1;
          const sx = xx * stride + (k % 3) - 1;
          if (sy >= 0 && sy < size && sx >= 0 && sx < size)
            patches[(c * 9 + k) * area + y * out + xx] = x[(c * size + sy) * size + sx];
        }

  const result = new Float32Array(cout * area);
  for (let o = 0; o < cout; o++) {
    const channel = result.subarray(o * area, (o + 1) * area).fill(b[o]);
    for (let k = 0; k < cin * 9; k++) {
      const weight = w[o * cin * 9 + k];
      if (weight) for (let p = 0; p < area; p++) channel[p] += weight * patches[k * area + p];
    }
    for (let p = 0; p < area; p++) channel[p] = gelu(channel[p]);
  }
  return [result, out];
}

function maxPool(x, size, channels) {
  const half = size / 2;
  return Float32Array.from({ length: channels * half * half }, (_, i) => {
    const c = Math.floor(i / (half * half));
    const top = (c * size + 2 * (Math.floor(i / half) % half)) * size + 2 * (i % half);
    return Math.max(x[top], x[top + 1], x[top + size], x[top + size + 1]);
  });
}

function forward(image) {
  let x = image;
  let size = SIZE;
  let channels = input.channels;
  for (const layer of layers) {
    if (layer.type === "conv") {
      [x, size] = conv(x, size, layer);
      channels = layer.cout;
    } else if (layer.type === "res") {
      const [y] = conv(conv(x, size, layer.convs[0])[0], size, layer.convs[1]);
      x = y.map((v, i) => v + x[i]);
    } else if (layer.type === "pool") {
      x = maxPool(x, size, channels);
      size /= 2;
    } else if (layer.type === "gmaxavg") {
      const area = size * size;
      const channel = (c) => x.subarray(c * area, (c + 1) * area);
      x = Float32Array.from({ length: 2 * channels }, (_, i) =>
        i < channels ? Math.max(...channel(i)) : channel(i - channels).reduce((a, b) => a + b) / area,
      );
    } else if (layer.type === "linear") {
      const logits = Float32Array.from({ length: layer.cout }, (_, r) =>
        layer.w.subarray(r * layer.cin, (r + 1) * layer.cin).reduce((sum, w, i) => sum + w * x[i], 0),
      );
      const max = Math.max(...logits);
      const exp = logits.map((v) => Math.exp(v - max));
      const total = exp.reduce((a, b) => a + b);
      return exp.map((v) => v / total);
    }
  }
}

// It was trained with random flips, so averaging with the mirrored drawing helps a little.
export function predict(strokes, mirror = false) {
  const p = forward(render(strokes));
  if (mirror) forward(render(strokes, true)).forEach((v, i) => (p[i] = (p[i] + v) / 2));
  return p;
}

// The page sends the model files first, then one message per guess.
if (typeof importScripts === "function") {
  onmessage = ({ data }) => {
    if (data.meta) return load(data.meta, data.weights);
    const strokes = simplify(data.strokes);
    postMessage({
      probabilities: predict(strokes, data.mirror),
      view: render(strokes).slice(0, SIZE * SIZE),
      size: SIZE,
      final: data.mirror,
    });
  };
}
