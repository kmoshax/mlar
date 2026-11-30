<script>
  import { percent } from "../lib/percent.js";

  let { value } = $props();
</script>

<span style:--value={percent(value)}></span>

<style>
  span {
    counter-reset: value var(--value);
    transition: --value 0.45s ease-out;
  }

  span::after {
    content: counter(value) "%";
  }
</style>
