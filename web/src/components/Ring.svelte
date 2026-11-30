<script>
  import Percent from "./Percent.svelte";
  import { emojiFor } from "../lib/emoji.js";

  let { index, name, p } = $props();

  const MIN_VISIBLE_ARC = 0.5;
</script>

<li>
  <span class="ring" aria-hidden="true">
    <svg viewBox="0 0 36 36">
      <circle class="track" cx="18" cy="18" r="16" />
      <circle
        class="value"
        cx="18"
        cy="18"
        r="16"
        pathLength="100"
        style:stroke-dasharray={`${Math.max(p * 100, MIN_VISIBLE_ARC)} 100`}
      />
    </svg>
    <i style:view-transition-name={`class-${index}`}>{emojiFor(name)}</i>
  </span>
  <span class="caption">
    <span>{name}</span>
    <span class="percent"><Percent value={p} /></span>
  </span>
</li>

<style>
  li {
    display: grid;
    justify-items: center;
    gap: 8px;
    text-align: center;
    transition:
      opacity 0.35s,
      scale 0.35s;
  }

  @starting-style {
    li {
      opacity: 0;
      scale: 0.8;
    }
  }

  .ring {
    position: relative;
    display: grid;
    place-items: center;
    width: 60px;
    height: 60px;
  }

  svg {
    position: absolute;
    inset: 0;
    transform: rotate(-90deg);
    fill: none;
    stroke-width: 3;
  }

  .track {
    stroke: var(--line);
  }

  .value {
    stroke: var(--fg);
    stroke-linecap: round;
    transition: stroke-dasharray 0.3s;
  }

  i {
    font-size: 28px;
    font-style: normal;
  }

  .caption {
    display: grid;
    max-width: 100%;
    font-size: 14px;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .percent {
    color: var(--muted);
  }
</style>
