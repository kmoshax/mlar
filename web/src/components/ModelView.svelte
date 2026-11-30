<script>
  import { sketch } from "../lib/sketch.svelte.js";

  let canvas;

  $effect(() => {
    if (!sketch.guess) return;
    const { ink, size } = sketch.guess;
    canvas.width = canvas.height = size;
    const image = new ImageData(size, size);
    ink.forEach((v, i) => image.data.set([v * 255, v * 255, v * 255, 255], i * 4));
    canvas.getContext("2d").putImageData(image, 0, 0);
  });
</script>

<figure title="what the model sees">
  <canvas bind:this={canvas} width="48" height="48" aria-hidden="true"></canvas>
  <figcaption class="visually-hidden">What the model sees</figcaption>
</figure>

<style>
  figure {
    margin: 0;
    opacity: 0.6;
  }

  canvas {
    width: 32px;
    height: 32px;
    border-radius: 6px;
    background: #000;
    image-rendering: pixelated;
  }
</style>
