const SOURCE_EXTENT = 255;

export function render(strokes, { res: size, margin }, mirror = false) {
  const points = strokes.flat().map(([x, y]) => [mirror ? SOURCE_EXTENT - x : x, y]);
  const pixels = centerInImage(points, size, margin);
  const drawnAt = points.map((_, i) => (i + 1) / points.length);
  const { ink, time } = trace(segmentsBetween(strokes), pixels, drawnAt, size);

  const radius = (Math.max(1, Math.round((size / 28) * 1.2)) | 1) >> 1;
  const thickInk = blur(dilate(ink, size, radius), size);
  const thickTime = dilate(time, size, radius);

  const image = new Float32Array(2 * size * size);
  image.set(thickInk);
  image.set(
    thickInk.map((v, i) => v * Math.min(thickTime[i], 1)),
    size * size,
  );
  return image;
}

function centerInImage(points, size, margin) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = (size * (1 - 2 * margin)) / Math.max(x1 - x0, y1 - y0, 1);
  return points.map(([x, y]) => [
    (x - (x0 + x1) / 2) * scale + size / 2,
    (y - (y0 + y1) / 2) * scale + size / 2,
  ]);
}

function segmentsBetween(strokes) {
  const isLast = strokes.flatMap((stroke) => stroke.map((_, i) => i === stroke.length - 1));
  const segments = [];
  for (let i = 0; i < isLast.length; i++) {
    if (i < isLast.length - 1 && !isLast[i]) segments.push([i, i + 1]);
    const isDot = isLast[i] && (i === 0 || isLast[i - 1]);
    if (isDot) segments.push([i, i]);
  }
  return segments;
}

function trace(segments, pixels, drawnAt, size) {
  const lengthOf = ([a, b]) => Math.hypot(pixels[b][0] - pixels[a][0], pixels[b][1] - pixels[a][1]);
  const longest = Math.max(0, ...segments.map(lengthOf));
  const steps = Math.min(Math.max(2, Math.ceil(longest / 0.5) + 1), 2 * size);
  const cell = (v) => Math.min(size - 1, Math.max(0, Math.floor(v)));
  const between = (from, to, t) => from + (to - from) * t;

  const ink = new Float32Array(size * size);
  const time = new Float32Array(size * size);
  for (const [a, b] of segments) {
    for (let step = 0; step < steps; step++) {
      const t = step / (steps - 1);
      const x = cell(between(pixels[a][0], pixels[b][0], t));
      const y = cell(between(pixels[a][1], pixels[b][1], t));
      ink[y * size + x] = 1;
      time[y * size + x] = Math.max(time[y * size + x], between(drawnAt[a], drawnAt[b], t) + 1e-3);
    }
  }
  return { ink, time };
}

const dilate = (grid, size, radius) => combineNeighbours(grid, size, radius, Math.max);
const blur = (grid, size) =>
  combineNeighbours(grid, size, 1, (...values) => values.reduce((a, b) => a + b) / 9);

function combineNeighbours(grid, size, radius, combine) {
  return grid.map((_, i) => {
    const [x, y] = [i % size, Math.floor(i / size)];
    const values = [];
    for (let ny = Math.max(0, y - radius); ny <= Math.min(size - 1, y + radius); ny++) {
      for (let nx = Math.max(0, x - radius); nx <= Math.min(size - 1, x + radius); nx++) {
        values.push(grid[ny * size + nx]);
      }
    }
    return combine(...values);
  });
}
