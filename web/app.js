import emojis from "./emoji.json";
import { bundle } from "./inline.js" with { type: "macro" };

const SIZE = 600;
const canvas = document.getElementById("canvas");
const context = canvas.getContext("2d");
const frame = document.getElementById("canvas-frame");
const modelView = document.getElementById("model-view");
const guessBox = document.getElementById("guess");
const guessEmoji = document.getElementById("guess-emoji");
const guessName = document.getElementById("guess-name");
const confidence = document.getElementById("confidence-bar");
const alternatives = document.getElementById("alternatives");
const challengeEmoji = document.getElementById("challenge-emoji");
const challengeWord = document.getElementById("challenge-word");
const status = document.getElementById("status");

// The model needs ~0.3 s per guess, so it runs in a worker to keep drawing smooth.
const worker = new Worker(URL.createObjectURL(new Blob([bundle("model.js")], { type: "text/javascript" })));
const [meta, weights] = await Promise.all([
  fetch("model/meta.json").then((response) => response.json()),
  fetch("model/weights.bin").then((response) => response.arrayBuffer()),
]);
worker.postMessage({ meta, weights }, [weights]);

let strokes = [];
let stroke = null;
let pointer = null;
let classes = [];
let challenge = "cat";
let busy = false;
let next = null;
let lastAsked = 0;

const emoji = (name) => emojis[name] ?? "·";

function resize() {
  const scale = (Math.min(devicePixelRatio, 3) * canvas.clientWidth) / SIZE;
  canvas.width = canvas.height = Math.round(SIZE * scale);
  context.setTransform(scale, 0, 0, scale, 0, 0);
  redraw();
}

function redraw() {
  context.clearRect(0, 0, SIZE, SIZE);
  context.strokeStyle = context.fillStyle = getComputedStyle(document.body).getPropertyValue("--ink");
  context.lineWidth = 8;
  context.lineCap = context.lineJoin = "round";
  for (const s of strokes) {
    context.beginPath();
    if (s.length === 1) {
      context.arc(s[0][0], s[0][1], 4, 0, 2 * Math.PI);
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
  return [((event.clientX - box.left) * SIZE) / box.width, ((event.clientY - box.top) * SIZE) / box.height];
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
    if (Math.hypot(x - px, y - py) > 1.5) stroke.push([x, y]);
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

document.getElementById("clear").onclick = () => setStrokes([]);
document.getElementById("undo").onclick = () => setStrokes(strokes.slice(0, -1));
document.getElementById("new-challenge").onclick = () => {
  challenge = classes[Math.floor(Math.random() * classes.length)] ?? challenge;
  challengeWord.textContent = challenge;
  challengeEmoji.textContent = emoji(challenge);
  setStrokes([]);
};

function ask(mirror) {
  if (!classes.length || !strokes.length) return;
  lastAsked = performance.now();
  if (busy) {
    next = next || mirror;
    return;
  }
  busy = true;
  worker.postMessage({ strokes, mirror });
}

worker.onmessage = ({ data }) => {
  busy = false;
  if (strokes.length) show(data);
  if (next !== null) {
    const mirror = next;
    next = null;
    ask(mirror);
  }
};

function show(guess) {
  if (!guess) {
    guessBox.className = "guess empty";
    guessEmoji.textContent = "○";
    guessName.textContent = alternatives.textContent = "";
    confidence.style.width = "0";
    return;
  }

  const p = guess.probabilities;
  const [best, ...rest] = [...p.keys()].sort((a, b) => p[b] - p[a]).slice(0, 3);
  guessBox.className = classes[best] === challenge ? "guess correct" : "guess";
  guessEmoji.textContent = emoji(classes[best]);
  guessName.textContent = classes[best];
  confidence.style.width = `${Math.round(p[best] * 100)}%`;
  alternatives.innerHTML = rest
    .filter((i) => p[i] > 0.03)
    .map((i) => `<span>${emoji(classes[i])} ${classes[i]}</span>`)
    .join("");

  modelView.width = modelView.height = guess.size;
  const image = new ImageData(guess.size, guess.size);
  guess.view.forEach((v, i) => image.data.set([v * 255, v * 255, v * 255, 255], i * 4));
  modelView.getContext("2d").putImageData(image, 0, 0);
}

classes = meta.classes;
status.textContent = "";
challengeEmoji.textContent = emoji(challenge);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
new ResizeObserver(resize).observe(canvas);
