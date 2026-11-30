import emojis from "../assets/emoji.json";
import { bundle } from "./macros.js" with { type: "macro" };

const canvas = document.getElementById("canvas");
const context = canvas.getContext("2d");
const frame = document.getElementById("canvas-frame");
const modelView = document.getElementById("model-view");
const guessBox = document.getElementById("guess");
const guessEmoji = document.getElementById("guess-emoji");
const guessName = document.getElementById("guess-name");
const guessSure = document.getElementById("guess-sure");
const ranking = document.getElementById("ranking");
const ideaButton = document.getElementById("idea");
const ideaText = document.getElementById("idea-text");
const announcer = document.getElementById("announcer");

// The model needs ~0.3 s per guess, so it runs in a worker to keep drawing smooth.
const worker = new Worker(URL.createObjectURL(new Blob([bundle("model.js")], { type: "text/javascript" })));
const [meta, weights] = await Promise.all([
  fetch("model/meta.json").then((response) => response.json()),
  fetch("model/weights.bin").then((response) => response.arrayBuffer()),
]);
worker.postMessage({ meta, weights }, [weights]);

const classes = meta.classes;
let strokes = [];
let stroke = null;
let pointer = null;
let idea = null;
let busy = false;
let next = null;
let lastAsked = 0;
let lastAnnounced = "";
let lastGuess = null;

const emoji = (name) => emojis[name] ?? "";
const percent = (p) => `${Math.round(p * 100)}%`;

// ---------- drawing ----------

let lastSize = [canvas.clientWidth, canvas.clientHeight];

function resize() {
  const [width, height] = [canvas.clientWidth, canvas.clientHeight];
  const fit = Math.min(width / lastSize[0], height / lastSize[1]);
  strokes.forEach((s) => s.forEach((point) => point.splice(0, 2, point[0] * fit, point[1] * fit)));
  lastSize = [width, height];

  const scale = Math.min(devicePixelRatio, 3);
  canvas.width = width * scale;
  canvas.height = height * scale;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  redraw();
}

function redraw() {
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = context.fillStyle = getComputedStyle(document.body).getPropertyValue("--fg");
  context.lineWidth = 4;
  context.lineCap = context.lineJoin = "round";
  for (const s of strokes) {
    context.beginPath();
    if (s.length === 1) {
      context.arc(s[0][0], s[0][1], 2, 0, 2 * Math.PI);
      context.fill();
      continue;
    }
    context.moveTo(...s[0]);
    for (let i = 1; i < s.length - 1; i++) {
      context.quadraticCurveTo(...s[i], (s[i][0] + s[i + 1][0]) / 2, (s[i][1] + s[i + 1][1]) / 2);
    }
    context.lineTo(...s.at(-1));
    context.stroke();
  }
  frame.classList.toggle("drawing", strokes.length > 0);
}

function position(event) {
  const box = canvas.getBoundingClientRect();
  return [event.clientX - box.left, event.clientY - box.top];
}

canvas.addEventListener("pointerdown", (event) => {
  if (pointer !== null) return;
  event.preventDefault();
  pointer = event.pointerId;
  try {
    canvas.setPointerCapture(pointer);
  } catch {}
  stroke = [position(event)];
  strokes.push(stroke);
  redraw();
});

canvas.addEventListener("pointermove", (event) => {
  if (!stroke || event.pointerId !== pointer) return;
  event.preventDefault();
  const samples = event.getCoalescedEvents?.() ?? [];
  for (const sample of samples.length ? samples : [event]) {
    const [x, y] = position(sample);
    const [px, py] = stroke.at(-1);
    if (Math.hypot(x - px, y - py) > 1) stroke.push([x, y]);
  }
  redraw();
  if (performance.now() - lastAsked > 300) ask(false);
});

function lift(event) {
  if (event.pointerId !== pointer) return;
  pointer = stroke = null;
  ask(true);
}
canvas.addEventListener("pointerup", lift);
canvas.addEventListener("pointercancel", lift);
canvas.addEventListener("touchmove", (event) => event.preventDefault(), { passive: false });

function setStrokes(list) {
  strokes = list;
  redraw();
  if (strokes.length) ask(true);
  else show(null);
}

const undo = () => setStrokes(strokes.slice(0, -1));
function clear() {
  if (!strokes.length) return;
  canvas.style.viewTransitionName = "drawing";
  Promise.resolve(transition(() => setStrokes([]))).finally(() => (canvas.style.viewTransitionName = ""));
}

document.getElementById("undo").onclick = undo;
document.getElementById("clear").onclick = clear;
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.code === "KeyZ") {
    event.preventDefault();
    undo();
  } else if (event.key === "Escape") {
    clear();
  }
});

function newIdea(announce = true) {
  idea = classes[Math.floor(Math.random() * classes.length)];
  const text = `<span aria-hidden="true">${emoji(idea)}</span> ${idea}`;
  if (announce) transition(() => (ideaText.innerHTML = text));
  else ideaText.innerHTML = text;
  ideaButton.setAttribute("aria-label", `Suggest something to draw. Current idea: ${idea}`);
  if (announce) announcer.textContent = `Idea: draw ${idea}.`;
  if (lastGuess) show(lastGuess);
}
ideaButton.onclick = () => newIdea();

// ---------- guessing ----------

function ask(final) {
  if (!strokes.length) return;
  lastAsked = performance.now();
  if (busy) {
    next = next || final;
    return;
  }
  busy = true;
  worker.postMessage({ strokes, mirror: final });
}

worker.onmessage = ({ data }) => {
  busy = false;
  if (strokes.length) show(data);
  if (next !== null) {
    const final = next;
    next = null;
    ask(final);
  }
};

// Motion comes from the browser: a view transition animates whatever changed between two states
// (an emoji moving from a ring up to the main guess, rings swapping places), and CSS animates the numbers.
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
let shownOrder = "";

function transition(update) {
  if (!document.startViewTransition || reduceMotion.matches) return update();
  return document.startViewTransition(update).finished;
}

function setPercent(element, p) {
  element.style.setProperty("--value", Math.round(p * 100));
}

function ring() {
  const item = document.createElement("li");
  item.innerHTML = `
    <span class="bar" aria-hidden="true">
      <svg viewBox="0 0 36 36"><circle class="track" cx="18" cy="18" r="16" /><circle class="value" cx="18" cy="18" r="16" pathLength="100" /></svg>
      <i></i>
    </span>
    <span class="caption"><span class="label-name"></span><span class="percent count"></span></span>`;
  return item;
}

function show(guess) {
  lastGuess = guess;
  if (!guess) {
    shownOrder = "";
    lastAnnounced = "";
    guessBox.className = "guess empty";
    ideaButton.classList.remove("matched");
    guessEmoji.textContent = "?";
    guessEmoji.style.viewTransitionName = "";
    guessName.textContent = "nothing yet";
    guessSure.hidden = true;
    ranking.replaceChildren();
    return;
  }

  const p = guess.probabilities;
  const top = [...p.keys()].sort((a, b) => p[b] - p[a]).slice(0, 5);
  const [best, ...others] = top;
  const name = classes[best];
  const matched = name === idea;

  const paint = () => {
    guessBox.className = matched ? "guess matched" : "guess";
    ideaButton.classList.toggle("matched", matched);
    guessEmoji.textContent = emoji(name) || "?";
    guessEmoji.style.viewTransitionName = `class-${best}`;
    guessName.textContent = name;
    guessSure.hidden = false;
    setPercent(guessSure.querySelector(".count"), p[best]);
    guessSure.querySelector(".note").textContent = matched ? " · that's your idea ✓" : "";

    if (ranking.children.length !== others.length) ranking.replaceChildren(...others.map(ring));
    others.forEach((i, k) => {
      const item = ranking.children[k];
      const icon = item.querySelector("i");
      icon.textContent = emoji(classes[i]);
      icon.style.viewTransitionName = `class-${i}`;
      item.querySelector(".label-name").textContent = classes[i];
      item.querySelector(".value").style.strokeDasharray = `${Math.max(p[i] * 100, 0.5)} 100`;
      setPercent(item.querySelector(".percent"), p[i]);
    });
  };

  // only animate when the ranking itself changes; new percentages alone just roll to their values
  const order = top.join();
  if (order !== shownOrder) transition(paint);
  else paint();
  shownOrder = order;

  // only speak when a stroke is finished, so screen readers aren't flooded while drawing
  if (guess.final && name !== lastAnnounced) {
    announcer.textContent = `Looks like ${name}, ${percent(p[best])} sure.`;
    lastAnnounced = name;
  }

  modelView.width = modelView.height = guess.size;
  const image = new ImageData(guess.size, guess.size);
  guess.view.forEach((v, i) => image.data.set([v * 255, v * 255, v * 255, 255], i * 4));
  modelView.getContext("2d").putImageData(image, 0, 0);
}

// Added here because Bun would inline it as a data: URL, which browsers ignore for manifests.
document.head.insertAdjacentHTML("beforeend", '<link rel="manifest" href="manifest.webmanifest" />');
// offline support, only in the built site so the dev server always serves fresh files
if (!import.meta.hot) navigator.serviceWorker?.register("sw.js");

newIdea(false);
announcer.textContent = "Ready. Draw something and I'll guess what it is.";
new ResizeObserver(resize).observe(canvas);
