<script>
  import Ring from "./Ring.svelte";
  import { sketch } from "../lib/sketch.svelte.js";

  const runnersUp = $derived(sketch.ranking.slice(1));
</script>

<h2 class="visually-hidden">Other possibilities</h2>
<ol>
  {#each runnersUp as item (item.index)}
    <Ring {...item} />
  {/each}
</ol>

<style>
  ol {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
