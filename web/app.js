const $ = id => document.getElementById(id);
const pad = $('pad'), ctx = pad.getContext('2d'), stage = $('stage'), small = $('small');
const SIZE = 600;

let strokes = [], current = null, finger = null;
let classes = [], emoji = {}, target = 'cat';
let busy = false, pending = null, lastAsk = 0;

const worker = window.QD ? window.QD.worker() : new Worker('model.js');
const icon = name => emoji[name] || '·';
const ink = () => getComputedStyle(document.documentElement).getPropertyValue('--ink');

function resize() {
  const scale = Math.min(devicePixelRatio || 1, 3) * pad.clientWidth / SIZE;
  pad.width = pad.height = Math.round(SIZE * scale);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  redraw();
}

function brush() {
  ctx.strokeStyle = ctx.fillStyle = ink();
  ctx.lineWidth = 8;
  ctx.lineCap = ctx.lineJoin = 'round';
}

function drawStroke(s) {
  brush();
  ctx.beginPath();
  if (s.length === 1) {
    ctx.arc(s[0][0], s[0][1], 4, 0, 2 * Math.PI);
    return ctx.fill();
  }
  ctx.moveTo(...s[0]);
  for (let i = 1; i < s.length - 1; i++) ctx.quadraticCurveTo(...s[i], (s[i][0] + s[i + 1][0]) / 2, (s[i][1] + s[i + 1][1]) / 2);
  ctx.lineTo(...s[s.length - 1]);
  ctx.stroke();
}

function redraw() {
  ctx.clearRect(0, 0, SIZE, SIZE);
  strokes.forEach(drawStroke);
  stage.classList.toggle('drawing', strokes.length > 0);
}

const point = e => {
  const r = pad.getBoundingClientRect();
  return [(e.clientX - r.left) * SIZE / r.width, (e.clientY - r.top) * SIZE / r.height];
};

pad.addEventListener('pointerdown', e => {
  if (finger !== null) return;
  e.preventDefault();
  finger = e.pointerId;
  try { pad.setPointerCapture(finger); } catch {}  // throws for pointers the browser no longer tracks
  current = [point(e)];
  strokes.push(current);
  redraw();
});

pad.addEventListener('pointermove', e => {
  if (!current || e.pointerId !== finger) return;
  e.preventDefault();
  const events = e.getCoalescedEvents?.() ?? [];
  for (const ev of events.length ? events : [e]) {
    const p = point(ev), q = current[current.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 1.5) current.push(p);
  }
  redraw();
  if (performance.now() - lastAsk > 300) ask(false);
}, { passive: false });

const lift = e => {
  if (e.pointerId !== finger) return;
  finger = current = null;
  ask(true);
};
pad.addEventListener('pointerup', lift);
pad.addEventListener('pointercancel', lift);
for (const t of ['touchstart', 'touchmove', 'touchend']) pad.addEventListener(t, e => e.preventDefault(), { passive: false });

function reset(next = []) {
  strokes = next;
  redraw();
  strokes.length ? ask(true) : show(null);
}
$('clear').onclick = () => reset();
$('undo').onclick = () => reset(strokes.slice(0, -1));
$('next').onclick = () => {
  target = classes[Math.floor(Math.random() * classes.length)] || target;
  $('word').textContent = target;
  $('tEmoji').textContent = icon(target);
  reset();
};

function ask(both) {
  if (!classes.length || !strokes.length) return;
  lastAsk = performance.now();
  if (busy) return void (pending = pending || both);
  busy = true;
  worker.postMessage({ type: 'predict', strokes, both });
}

worker.onmessage = ({ data }) => {
  if (data.type === 'ready') {
    classes = data.classes;
    $('status').textContent = '';
  }
  if (data.type === 'error') $('status').textContent = "Couldn't load the model: " + data.message;
  if (data.type === 'probs') {
    busy = false;
    if (strokes.length) show(data.p, data.preview, data.res);
    if (pending !== null) { const both = pending; pending = null; ask(both); }
  }
  if (data.type === 'selftest') window.selftest = data.result;
};

function show(p, preview, res) {
  const answer = $('answer');
  if (!p) {
    answer.className = 'answer idle';
    $('emoji').textContent = '○';
    $('name').textContent = $('alts').textContent = '';
    $('sure').style.width = '0';
    return;
  }
  const top = [...p.keys()].sort((a, b) => p[b] - p[a]).slice(0, 3);
  const best = classes[top[0]];
  answer.className = 'answer' + (best === target ? ' hit' : '');
  $('emoji').textContent = icon(best);
  $('name').textContent = best;
  $('sure').style.width = Math.round(p[top[0]] * 100) + '%';
  $('alts').innerHTML = top.slice(1).filter(i => p[i] > 0.03).map(i => `<span>${icon(classes[i])} ${classes[i]}</span>`).join('');

  small.width = small.height = res;
  const img = new ImageData(res, res);
  preview.forEach((v, i) => img.data.set([v * 255, v * 255, v * 255, 255], 4 * i));
  small.getContext('2d').putImageData(img, 0, 0);
}

Promise.resolve(window.QD?.emoji ?? fetch('emoji.json').then(r => r.json()))
  .then(e => { emoji = e; $('tEmoji').textContent = icon(target); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);
new ResizeObserver(resize).observe(pad);
