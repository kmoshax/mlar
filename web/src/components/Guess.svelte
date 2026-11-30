<script>
  import Percent from "./Percent.svelte";
  import { emojiFor } from "../lib/emoji.js";
  import { sketch } from "../lib/sketch.svelte.js";

  const note = $derived(sketch.matched ? " · that's your idea ✓" : "");
</script>

<h2 id="guess-heading" class="label">i think it's</h2>
<p class="guess" class:empty={!sketch.best} class:matched={sketch.matched}>
  {#if sketch.best}
    <span class="emoji" aria-hidden="true" style:view-transition-name={`class-${sketch.best.index}`}>
      {emojiFor(sketch.best.name) || "?"}
    </span>
    <span class="name">{sketch.best.name}</span>
    <span class="sure"><Percent value={sketch.best.p} /> sure{note}</span>
  {:else}
    <span class="emoji" aria-hidden="true">?</span>
    <span class="name">nothing yet</span>
  {/if}
</p>

<style>
  .guess {
    display: grid;
    justify-items: center;
    gap: 6px;
    margin: 10px 0 40px;
    text-align: center;
  }

  .emoji {
    font-size: 96px;
    line-height: 1;
  }

  .name {
    color: var(--fg);
    font-size: 52px;
    line-height: 1.05;
    overflow-wrap: anywhere;
    view-transition-name: guess-name;
  }

  .sure {
    color: var(--muted);
  }

  .empty .name,
  .empty .emoji {
    color: var(--hint);
  }

  .matched .name {
    color: var(--green);
  }
</style>
