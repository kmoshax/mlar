<script>
  import { sketch } from "../lib/sketch.svelte.js";

  let canvas;
  let stroke = null;
  let pointer = null;
  let size = [0, 0];

  function redraw() {
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = context.fillStyle = getComputedStyle(canvas).getPropertyValue("--fg");
    context.lineWidth = 4;
    context.lineCap = context.lineJoin = "round";
    for (const s of sketch.strokes) {
      context.beginPath();
      if (s.length === 1) {
        context.arc(s[0][0], s[0][1], 2, 0, 2 * Math.PI);
        context.fill();
        continue;
      }
      context.moveTo(...s[0]);
      for (let i = 1; i < s.length - 1; i++) {
        context.quadraticCurveTo(...s[i], (s[i][0] + s[i + 1][0]) / 2, (s[i][1] + s[i + 1][1]) / 2);
      }
      context.lineTo(...s.at(-1));
      context.stroke();
    }
  }

  // keeps the drawing the same relative size when the canvas changes size
  function resize() {
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    if (size[0]) {
      const fit = Math.min(width / size[0], height / size[1]);
      sketch.strokes.forEach((s) => s.forEach((point) => point.splice(0, 2, point[0] * fit, point[1] * fit)));
    }
    size = [width, height];

    const scale = Math.min(devicePixelRatio, 3);
    canvas.width = width * scale;
    canvas.height = height * scale;
    canvas.getContext("2d").setTransform(scale, 0, 0, scale, 0, 0);
    redraw();
  }

  $effect(() => {
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    return () => observer.disconnect();
  });

  // redraws whenever the strokes are replaced (a new stroke, undo, clear)
  $effect(redraw);

  function position(event) {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  }

  function down(event) {
    if (pointer !== null) return;
    event.preventDefault();
    pointer = event.pointerId;
    try {
      canvas.setPointerCapture(pointer);
    } catch {}
    stroke = [position(event)];
    sketch.strokes = [...sketch.strokes, stroke];
  }

  function move(event) {
    if (!stroke || event.pointerId !== pointer) return;
    event.preventDefault();
    const samples = event.getCoalescedEvents?.() ?? [];
    for (const sample of samples.length ? samples : [event]) {
      const [x, y] = position(sample);
      const [px, py] = stroke.at(-1);
      if (Math.hypot(x - px, y - py) > 1) stroke.push([x, y]);
    }
    redraw();
    if (performance.now() - sketch.lastAsked > 300) sketch.ask(false);
  }

  function lift(event) {
    if (event.pointerId !== pointer) return;
    pointer = stroke = null;
    sketch.ask(true);
  }
</script>

<div class="canvas-frame" class:drawing={sketch.strokes.length > 0}>
  <p class="hint" aria-hidden="true">draw anything</p>
  <canvas
    bind:this={canvas}
    role="img"
    aria-label="Drawing area. Draw with a mouse, finger or pen."
    aria-describedby="shortcuts"
    style:view-transition-name={sketch.clearing ? "drawing" : null}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={lift}
    onpointercancel={lift}
    ontouchmove={(event) => event.preventDefault()}
  ></canvas>
</div>
