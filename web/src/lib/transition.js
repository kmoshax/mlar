import { flushSync } from "svelte";

const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const ignoreSkippedTransition = () => {};

export function transition(update) {
  const updateNow = () => {
    update();
    flushSync();
  };
  if (!document.startViewTransition || prefersReducedMotion()) return Promise.resolve(updateNow());

  const view = document.startViewTransition(updateNow);
  view.ready.catch(ignoreSkippedTransition);
  return view.finished;
}
