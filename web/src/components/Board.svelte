<script>
  import Canvas from "./Canvas.svelte";
  import { emoji, sketch } from "../lib/sketch.svelte.js";

  const base = import.meta.env.BASE_URL;
</script>

<section class="board" aria-labelledby="title">
  <header>
    <img src={`${base}icon.svg`} alt="" width="40" height="40" />
    <h1 id="title">mlar</h1>
  </header>

  <Canvas />

  <div class="toolbar">
    <div class="actions">
      <button type="button" aria-keyshortcuts="Control+Z Meta+Z" onclick={() => sketch.undo()}>undo</button>
      <button type="button" aria-keyshortcuts="Escape" onclick={() => sketch.clear()}>clear</button>
    </div>
    <button
      class="idea"
      class:matched={sketch.matched}
      type="button"
      aria-label={`Suggest something to draw. Current idea: ${sketch.idea}`}
      onclick={() => sketch.newIdea()}
    >
      <span class="label" aria-hidden="true">need an idea?</span>
      {#if sketch.idea}
        <span class="idea-text"><span aria-hidden="true">{emoji(sketch.idea)}</span> {sketch.idea}</span>
      {/if}
    </button>
  </div>
  <p id="shortcuts" class="visually-hidden">Ctrl+Z undoes the last stroke, Escape clears the drawing.</p>
</section>
