<script>
  import { emojiFor } from "../lib/emoji.js";
  import { sketch } from "../lib/sketch.svelte.js";
</script>

<button
  class="idea"
  class:matched={sketch.matched}
  type="button"
  aria-label={`Suggest something to draw. Current idea: ${sketch.idea}`}
  onclick={() => sketch.newIdea()}
>
  <span class="label" aria-hidden="true">need an idea?</span>
  {#if sketch.idea}
    <span class="text"><span aria-hidden="true">{emojiFor(sketch.idea)}</span> {sketch.idea}</span>
  {/if}
</button>

<style>
  .idea {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .text {
    color: var(--fg);
    view-transition-name: idea;
  }

  .matched .text {
    color: var(--green);
  }
</style>
