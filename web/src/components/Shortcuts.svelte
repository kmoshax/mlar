<script>
  import { sketch } from "../lib/sketch.svelte.js";

  const isUndo = (event) => (event.ctrlKey || event.metaKey) && event.code === "KeyZ";

  function onkeydown(event) {
    if (isUndo(event)) {
      event.preventDefault();
      sketch.undo();
    } else if (event.key === "Escape") {
      sketch.clear();
    }
  }
</script>

<svelte:window {onkeydown} />

<p id="shortcuts" class="visually-hidden">Ctrl+Z undoes the last stroke, Escape clears the drawing.</p>
