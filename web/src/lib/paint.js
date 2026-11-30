import { getStroke } from "perfect-freehand";

const BRUSH = { size: 6, thinning: 0.5, smoothing: 0.5, streamline: 0.45 };
const DOT_RADIUS = BRUSH.size / 2;
const hasPenPressure = (stroke) => stroke[0].length > 2;

export function paint(context, strokes, color, { drawing = false } = {}) {
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  context.fillStyle = color;
  strokes.forEach((stroke, i) => {
    const unfinished = drawing && i === strokes.length - 1;
    const outline = getStroke(stroke, {
      ...BRUSH,
      simulatePressure: !hasPenPressure(stroke),
      last: !unfinished,
    });
    if (outline.length < 4) paintDot(context, stroke[0]);
    else context.fill(new Path2D(smoothPath(outline)));
  });
}

function paintDot(context, [x, y]) {
  context.beginPath();
  context.arc(x, y, DOT_RADIUS, 0, 2 * Math.PI);
  context.fill();
}

function smoothPath(outline) {
  const middle = (a, b) => `${(a[0] + b[0]) / 2},${(a[1] + b[1]) / 2}`;
  const [first, second, third] = outline;
  let path = `M${first} Q${second} ${middle(second, third)} T`;
  for (let i = 2; i < outline.length - 1; i++) path += `${middle(outline[i], outline[i + 1])} `;
  return `${path}Z`;
}
