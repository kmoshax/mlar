import { flushSync } from "svelte";
import { startGuesser } from "./guesser.js";
import { transition } from "./transition.js";

const GUESS_WHILE_DRAWING_EVERY_MS = 300;

const topFive = (probabilities) =>
  [...probabilities.keys()].sort((a, b) => probabilities[b] - probabilities[a]).slice(0, 5);

class Sketch {
  classes = $state.raw([]);
  strokes = $state.raw([]);
  guess = $state.raw(null);
  idea = $state(null);
  clearing = $state(false);

  ranking = $derived(
    this.guess
      ? topFive(this.guess.probabilities).map((index) => ({
          index,
          name: this.classes[index],
          p: this.guess.probabilities[index],
        }))
      : [],
  );
  best = $derived(this.ranking[0]);
  matched = $derived(this.best?.name === this.idea);

  #guesser;
  #lastGuessAt = 0;

  async load() {
    this.#guesser = startGuesser((guess) => this.#receive(guess));
    this.classes = await this.#guesser.classes;
    this.idea = this.#randomClass();
  }

  startStroke(point) {
    this.strokes = [...this.strokes, [point]];
  }

  extendStroke(points) {
    this.strokes.at(-1).push(...points);
    if (performance.now() - this.#lastGuessAt > GUESS_WHILE_DRAWING_EVERY_MS) this.#ask(false);
  }

  endStroke() {
    this.#ask(true);
  }

  scaleStrokes(factor) {
    for (const point of this.strokes.flat()) point.splice(0, 2, point[0] * factor, point[1] * factor);
  }

  undo() {
    this.#replaceStrokes(this.strokes.slice(0, -1));
  }

  clear() {
    if (!this.strokes.length) return;
    this.clearing = true;
    flushSync();
    transition(() => this.#replaceStrokes([])).finally(() => (this.clearing = false));
  }

  newIdea() {
    const idea = this.#randomClass();
    transition(() => (this.idea = idea));
  }

  #replaceStrokes(strokes) {
    this.strokes = strokes;
    if (strokes.length) this.#ask(true);
    else this.guess = null;
  }

  #ask(final) {
    this.#lastGuessAt = performance.now();
    this.#guesser?.guess(this.strokes, final);
  }

  #receive(guess) {
    if (!this.strokes.length) return;
    const rankingChanged =
      topFive(guess.probabilities).join() !== this.ranking.map(({ index }) => index).join();
    if (rankingChanged) transition(() => (this.guess = guess));
    else this.guess = guess;
  }

  #randomClass() {
    return this.classes[Math.floor(Math.random() * this.classes.length)];
  }
}

export const sketch = new Sketch();
