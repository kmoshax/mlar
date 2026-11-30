const GOOGLE_SCALE = 255;
const RDP_EPSILON = 2;

export function simplify(strokes) {
  const scaled = scaleToFit(strokes, GOOGLE_SCALE);
  return scaled.map((stroke) =>
    reduce(resampleEveryPixel(stroke), RDP_EPSILON).map(([x, y]) => [Math.round(x), Math.round(y)]),
  );
}

function scaleToFit(strokes, extent) {
  const points = strokes.flat();
  const left = Math.min(...points.map(([x]) => x));
  const top = Math.min(...points.map(([, y]) => y));
  const width = Math.max(...points.map(([x]) => x)) - left;
  const height = Math.max(...points.map(([, y]) => y)) - top;
  const scale = extent / Math.max(width, height, 1);
  return strokes.map((stroke) => stroke.map(([x, y]) => [(x - left) * scale, (y - top) * scale]));
}

function resampleEveryPixel(stroke) {
  const even = [stroke[0]];
  for (const [x, y] of stroke.slice(1)) {
    const [px, py] = even.at(-1);
    const length = Math.hypot(x - px, y - py);
    for (let step = 1; step <= length; step++) {
      even.push([px + ((x - px) * step) / length, py + ((y - py) * step) / length]);
    }
    if (length % 1 > 1e-6) even.push([x, y]);
  }
  return even;
}

function reduce(points, epsilon) {
  if (points.length < 3) return points;
  const [first, last] = [points[0], points.at(-1)];
  const { index, distance } = farthestFromLine(points, first, last);
  if (distance <= epsilon) return [first, last];
  return [
    ...reduce(points.slice(0, index + 1), epsilon).slice(0, -1),
    ...reduce(points.slice(index), epsilon),
  ];
}

function farthestFromLine(points, [ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const length = Math.hypot(dx, dy);
  const distanceTo = ([x, y]) =>
    length ? Math.abs(dy * x - dx * y + bx * ay - by * ax) / length : Math.hypot(x - ax, y - ay);

  let farthest = { index: 0, distance: -1 };
  for (let index = 1; index < points.length - 1; index++) {
    const distance = distanceTo(points[index]);
    if (distance > farthest.distance) farthest = { index, distance };
  }
  return farthest;
}
