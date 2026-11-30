<script>
  import { paint } from "../lib/paint.js";
  import { sketch } from "../lib/sketch.svelte.js";

  const MAX_PIXEL_RATIO = 3;
  const MIN_POINT_DISTANCE = 1;

  let canvas;
  let pointer = null;
  let previousSize = null;

  const repaint = () =>
    paint(canvas.getContext("2d"), sketch.strokes, getComputedStyle(canvas).getPropertyValue("--fg"), {
      drawing: pointer !== null,
    });

  function resize() {
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    if (previousSize) sketch.scaleStrokes(Math.min(width / previousSize[0], height / previousSize[1]));
    previousSize = [width, height];

    const ratio = Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    canvas.getContext("2d").setTransform(ratio, 0, 0, ratio, 0, 0);
    repaint();
  }

  $effect(() => {
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    return () => observer.disconnect();
  });

  $effect(repaint);

  function pointOf(event) {
    const box = canvas.getBoundingClientRect();
    const point = [event.clientX - box.left, event.clientY - box.top];
    return event.pointerType === "pen" ? [...point, event.pressure] : point;
  }

  function newPointsOf(event) {
    const samples = event.getCoalescedEvents?.() ?? [];
    let [lastX, lastY] = sketch.strokes.at(-1).at(-1);
    const points = [];
    for (const point of (samples.length ? samples : [event]).map(pointOf)) {
      const [x, y] = point;
      if (Math.hypot(x - lastX, y - lastY) <= MIN_POINT_DISTANCE) continue;
      points.push(point);
      [lastX, lastY] = [x, y];
    }
    return points;
  }

  function start(event) {
    if (pointer !== null) return;
    event.preventDefault();
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    sketch.startStroke(pointOf(event));
  }

  function draw(event) {
    if (event.pointerId !== pointer) return;
    event.preventDefault();
    sketch.extendStroke(newPointsOf(event));
    repaint();
  }

  function finish(event) {
    if (event.pointerId !== pointer) return;
    pointer = null;
    sketch.endStroke();
    repaint();
  }
</script>

<div class="frame" class:drawing={sketch.strokes.length > 0}>
  <p class="hint" aria-hidden="true">draw anything</p>
  <canvas
    bind:this={canvas}
    role="img"
    aria-label="Drawing area. Draw with a mouse, finger or pen."
    aria-describedby="shortcuts"
    style:view-transition-name={sketch.clearing ? "drawing" : null}
    onpointerdown={start}
    onpointermove={draw}
    onpointerup={finish}
    onpointercancel={finish}
    ontouchmove={(event) => event.preventDefault()}
  ></canvas>
</div>

<style>
  .frame {
    position: relative;
    min-height: 0;
    border-radius: 24px;
    background: var(--surface);
    overflow: hidden;
  }

  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    cursor: crosshair;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }

  .hint {
    position: absolute;
    inset: 50% 0 auto;
    margin: 0;
    color: var(--hint);
    font-size: 34px;
    text-align: center;
    transform: translateY(-50%);
    pointer-events: none;
    transition: opacity 0.6s;
  }

  .drawing .hint {
    opacity: 0;
  }

  @media (max-width: 800px) {
    .frame {
      aspect-ratio: 1;
    }
  }
</style>
