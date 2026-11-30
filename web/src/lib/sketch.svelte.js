import { flushSync } from "svelte";
import emojis from "../assets/emoji.json";

export const emoji = (name) => emojis[name] ?? "";
export const percent = (p) => Math.round(p * 100);

// Motion comes from the browser: a view transition animates whatever changed between two states
// (an emoji moving from a ring up to the main guess, rings swapping places).
export function transition(update) {
  const run = () => {
    update();
    flushSync();
  };
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return run();
  const view = document.startViewTransition(run);
  view.ready.catch(() => {}); // a newer transition skipped this one, which is fine
  return view.finished;
}

// indexes of the five most likely classes
const rank = (probabilities) =>
  [...probabilities.keys()].sort((a, b) => probabilities[b] - probabilities[a]).slice(0, 5);

class Sketch {
  classes = $state.raw([]);
  // each stroke is a list of [x, y] points in CSS pixels; points are added in place while drawing
  strokes = $state.raw([]);
  // { probabilities, view, size, final } from the model
  guess = $state.raw(null);
  idea = $state(null);
  clearing = $state(false);
  announcement = $state("Loading the model…");

  top = $derived(
    this.guess
      ? rank(this.guess.probabilities).map((index) => ({
          index,
          name: this.classes[index],
          p: this.guess.probabilities[index],
        }))
      : [],
  );
  matched = $derived(this.top[0]?.name === this.idea);

  lastAsked = 0;
  #worker;
  #busy = false;
  #next = null;
  #lastAnnounced = "";

  // The model needs ~0.3 s per guess, so it runs in a worker to keep drawing smooth.
  async load() {
    this.#worker = new Worker(new URL("./model.js", import.meta.url), { type: "module" });
    this.#worker.onmessage = ({ data }) => this.#show(data);
    const base = import.meta.env.BASE_URL;
    const [meta, weights] = await Promise.all([
      fetch(`${base}model/meta.json`).then((response) => response.json()),
      fetch(`${base}model/weights.bin`).then((response) => response.arrayBuffer()),
    ]);
    this.#worker.postMessage({ meta, weights }, [weights]);
    this.classes = meta.classes;
    this.idea = this.#randomClass();
    this.announcement = "Ready. Draw something and I'll guess what it is.";
  }

  ask(final) {
    if (!this.strokes.length) return;
    this.lastAsked = performance.now();
    if (this.#busy) {
      this.#next = this.#next || final;
      return;
    }
    this.#busy = true;
    this.#worker.postMessage({ strokes: this.strokes, mirror: final });
  }

  #show(guess) {
    this.#busy = false;
    if (this.strokes.length) {
      const order = rank(guess.probabilities);
      // only animate when the ranking itself changes; new percentages alone just roll to their values
      if (order.join() !== this.top.map((item) => item.index).join()) transition(() => (this.guess = guess));
      else this.guess = guess;

      // only speak when a stroke is finished, so screen readers aren't flooded while drawing
      const name = this.classes[order[0]];
      if (guess.final && name !== this.#lastAnnounced) {
        this.announcement = `Looks like ${name}, ${percent(guess.probabilities[order[0]])}% sure.`;
        this.#lastAnnounced = name;
      }
    }
    if (this.#next !== null) {
      const final = this.#next;
      this.#next = null;
      this.ask(final);
    }
  }

  setStrokes(strokes) {
    this.strokes = strokes;
    if (strokes.length) return this.ask(true);
    this.guess = null;
    this.#lastAnnounced = "";
  }

  undo() {
    this.setStrokes(this.strokes.slice(0, -1));
  }

  // the canvas only joins the view transition while clearing, so it stays live the rest of the time
  clear() {
    if (!this.strokes.length) return;
    this.clearing = true;
    flushSync();
    Promise.resolve(transition(() => this.setStrokes([]))).finally(() => (this.clearing = false));
  }

  newIdea() {
    const idea = this.#randomClass();
    transition(() => (this.idea = idea));
    this.announcement = `Idea: draw ${idea}.`;
  }

  #randomClass() {
    return this.classes[Math.floor(Math.random() * this.classes.length)];
  }
}

export const sketch = new Sketch();
