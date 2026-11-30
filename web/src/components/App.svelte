<script>
  import Board from "./Board.svelte";
  import Result from "./Result.svelte";
  import { onMount } from "svelte";
  import { sketch } from "../lib/sketch.svelte.js";

  onMount(() => {
    sketch.load();
    // offline support, only in the built site so the dev server always serves fresh files
    if (import.meta.env.PROD) navigator.serviceWorker?.register(`${import.meta.env.BASE_URL}sw.js`);
  });

  function keydown(event) {
    // event.code so Ctrl+Z works with any keyboard layout
    if ((event.ctrlKey || event.metaKey) && event.code === "KeyZ") {
      event.preventDefault();
      sketch.undo();
    } else if (event.key === "Escape") {
      sketch.clear();
    }
  }
</script>

<svelte:window onkeydown={keydown} />

<main>
  <Board />
  <Result />
</main>

<p class="visually-hidden" role="status" aria-live="polite">{sketch.announcement}</p>
