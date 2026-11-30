const LINE_WIDTH = 4;
const DOT_RADIUS = LINE_WIDTH / 2;

export function paint(context, strokes, color) {
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  context.strokeStyle = context.fillStyle = color;
  context.lineWidth = LINE_WIDTH;
  context.lineCap = context.lineJoin = "round";
  for (const stroke of strokes) {
    if (stroke.length === 1) paintDot(context, stroke[0]);
    else paintSmoothLine(context, stroke);
  }
}

function paintDot(context, [x, y]) {
  context.beginPath();
  context.arc(x, y, DOT_RADIUS, 0, 2 * Math.PI);
  context.fill();
}

function paintSmoothLine(context, points) {
  context.beginPath();
  context.moveTo(...points[0]);
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nextX, nextY] = points[i + 1];
    context.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
  }
  context.lineTo(...points.at(-1));
  context.stroke();
}
