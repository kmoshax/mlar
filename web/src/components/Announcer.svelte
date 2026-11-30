<script>
  import { percent } from "../lib/percent.js";
  import { sketch } from "../lib/sketch.svelte.js";

  let message = $state("Loading the model…");
  let previousIdea = null;
  let announcedGuess = "";

  $effect(() => {
    if (sketch.classes.length) message = "Ready. Draw something and I'll guess what it is.";
  });

  $effect(() => {
    if (previousIdea && sketch.idea !== previousIdea) message = `Idea: draw ${sketch.idea}.`;
    previousIdea = sketch.idea;
  });

  $effect(() => {
    if (!sketch.best) return (announcedGuess = "");
    const isNewFinalGuess = sketch.guess.final && sketch.best.name !== announcedGuess;
    if (!isNewFinalGuess) return;
    message = `Looks like ${sketch.best.name}, ${percent(sketch.best.p)}% sure.`;
    announcedGuess = sketch.best.name;
  });
</script>

<p class="visually-hidden" role="status" aria-live="polite">{message}</p>
