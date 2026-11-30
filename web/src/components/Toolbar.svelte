<script>
  import IdeaButton from "./IdeaButton.svelte";
  import { sketch } from "../lib/sketch.svelte.js";
</script>

<div class="toolbar">
  <div class="actions">
    <button type="button" aria-keyshortcuts="Control+Z Meta+Z" onclick={() => sketch.undo()}>undo</button>
    <button type="button" aria-keyshortcuts="Escape" onclick={() => sketch.clear()}>clear</button>
  </div>
  <IdeaButton />
</div>

<style>
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 12px 28px;
  }

  .actions {
    display: flex;
    gap: 28px;
  }
</style>
