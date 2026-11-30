export function loadNetwork({ layers, input }, weights) {
  const unpacked = layers.map((layer) => unpack(layer, weights));
  return (image) => {
    let x = { values: image, size: input.res, channels: input.channels };
    for (const layer of unpacked) x = apply[layer.type](x, layer);
    return x;
  };
}

function unpack(layer, weights) {
  const dequantize = ({ cout, q, s }, rowLength) => {
    const values = new Int8Array(weights, q, cout * rowLength);
    const scales = new Float32Array(weights, s, cout);
    return Float32Array.from(values, (v, i) => v * scales[Math.floor(i / rowLength)]);
  };
  const unpackConv = (conv) => ({
    ...conv,
    w: dequantize(conv, conv.cin * 9),
    b: new Float32Array(weights, conv.b, conv.cout),
  });

  if (layer.type === "conv") return unpackConv(layer);
  if (layer.type === "res") return { ...layer, convs: layer.convs.map(unpackConv) };
  if (layer.type === "linear") return { ...layer, w: dequantize(layer, layer.cin) };
  return layer;
}

const apply = {
  conv,
  res: (x, { convs }) => {
    const y = conv(conv(x, convs[0]), convs[1]);
    return { ...y, values: y.values.map((v, i) => v + x.values[i]) };
  },
  pool: maxPool,
  gmaxavg: globalMaxAndAverage,
  linear: (features, { cin, cout, w }) =>
    softmax(
      Float32Array.from({ length: cout }, (_, row) =>
        w.subarray(row * cin, (row + 1) * cin).reduce((sum, weight, i) => sum + weight * features[i], 0),
      ),
    ),
};

function conv({ values, size }, { cin, cout, stride, w, b }) {
  const out = Math.ceil(size / stride);
  const area = out * out;
  const patches = new Float32Array(cin * 9 * area);
  for (let c = 0; c < cin; c++) {
    for (let k = 0; k < 9; k++) {
      for (let y = 0; y < out; y++) {
        for (let x = 0; x < out; x++) {
          const sy = y * stride + Math.floor(k / 3) - 1;
          const sx = x * stride + (k % 3) - 1;
          if (sy >= 0 && sy < size && sx >= 0 && sx < size) {
            patches[(c * 9 + k) * area + y * out + x] = values[(c * size + sy) * size + sx];
          }
        }
      }
    }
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
  return { values: result, size: out, channels: cout };
}

function maxPool({ values, size, channels }) {
  const half = size / 2;
  const pooled = Float32Array.from({ length: channels * half * half }, (_, i) => {
    const c = Math.floor(i / (half * half));
    const topLeft = (c * size + 2 * (Math.floor(i / half) % half)) * size + 2 * (i % half);
    return Math.max(values[topLeft], values[topLeft + 1], values[topLeft + size], values[topLeft + size + 1]);
  });
  return { values: pooled, size: half, channels };
}

function globalMaxAndAverage({ values, size, channels }) {
  const area = size * size;
  const channel = (c) => values.subarray(c * area, (c + 1) * area);
  const max = Array.from({ length: channels }, (_, c) => Math.max(...channel(c)));
  const average = Array.from({ length: channels }, (_, c) => channel(c).reduce((a, b) => a + b) / area);
  return Float32Array.from([...max, ...average]);
}

function softmax(logits) {
  const max = Math.max(...logits);
  const exp = logits.map((v) => Math.exp(v - max));
  const total = exp.reduce((a, b) => a + b);
  return exp.map((v) => v / total);
}

function gelu(x) {
  const t = 1 / (1 + (0.3275911 * Math.abs(x)) / Math.SQRT2);
  const polynomial =
    0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)));
  const erf = 1 - t * polynomial * Math.exp((-x * x) / 2);
  return 0.5 * x * (1 + Math.sign(x) * erf);
}
