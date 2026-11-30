<script>
  import { emoji, percent, sketch } from "../lib/sketch.svelte.js";

  const best = $derived(sketch.top[0]);
  const others = $derived(sketch.top.slice(1));
  const note = $derived(sketch.matched ? " · that's your idea ✓" : "");

  let view;
  $effect(() => {
    if (!sketch.guess) return;
    const { view: pixels, size } = sketch.guess;
    view.width = view.height = size;
    const image = new ImageData(size, size);
    pixels.forEach((v, i) => image.data.set([v * 255, v * 255, v * 255, 255], i * 4));
    view.getContext("2d").putImageData(image, 0, 0);
  });
</script>

<aside aria-labelledby="guess-heading">
  <div class="result">
    <h2 id="guess-heading" class="label">i think it's</h2>
    <p class="guess" class:empty={!best} class:matched={sketch.matched}>
      {#if best}
        <span class="emoji" aria-hidden="true" style:view-transition-name={`class-${best.index}`}>
          {emoji(best.name) || "?"}
        </span>
        <span class="name">{best.name}</span>
        <span class="sure">
          <span class="count" style:--value={percent(best.p)}></span> sure{note}
        </span>
      {:else}
        <span class="emoji" aria-hidden="true">?</span>
        <span class="name">nothing yet</span>
      {/if}
    </p>

    <h2 class="visually-hidden">Other possibilities</h2>
    <ol class="ranking">
      {#each others as item (item.index)}
        <li>
          <span class="bar" aria-hidden="true">
            <svg viewBox="0 0 36 36">
              <circle class="track" cx="18" cy="18" r="16" />
              <circle
                class="value"
                cx="18"
                cy="18"
                r="16"
                pathLength="100"
                style:stroke-dasharray={`${Math.max(item.p * 100, 0.5)} 100`}
              />
            </svg>
            <i style:view-transition-name={`class-${item.index}`}>{emoji(item.name)}</i>
          </span>
          <span class="caption">
            <span>{item.name}</span>
            <span class="percent count" style:--value={percent(item.p)}></span>
          </span>
        </li>
      {/each}
    </ol>
  </div>

  <div class="bottom">
    <figure class="seen" title="what the model sees">
      <canvas bind:this={view} width="48" height="48" aria-hidden="true"></canvas>
      <figcaption class="visually-hidden">What the model sees</figcaption>
    </figure>
    <a class="source" href="https://github.com/kmoshax/mlar">source on github</a>
  </div>
</aside>
