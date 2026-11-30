import { expect, test } from 'bun:test';
import { createModel, simplify } from './net.js';

const dir = new URL('model/', import.meta.url);
const model = createModel(await Bun.file(new URL('meta.json', dir)).json(), await Bun.file(new URL('weights.bin', dir)).arrayBuffer());
const reference = await Bun.file(new URL('test.json', dir)).json();
const argmax = p => p.indexOf(Math.max(...p));

test('gives the same answers as PyTorch on the held-out drawings', () => {
  const answers = reference.strokes.map(s => argmax(model.predict(s)));
  expect(answers).toEqual(reference.top);
});

test('draws the same amount of ink as the PyTorch renderer', () => {
  const ink = reference.strokes.map(s => model.render(s).slice(0, model.res ** 2).reduce((a, b) => a + b) / model.res ** 2);
  expect(ink.reduce((a, b) => a + b) / ink.length).toBeCloseTo(reference.ink_mean, 2);
});

test('simplify keeps drawings in 0..255 and is idempotent on simplified input', () => {
  const raw = [[[10, 10], [300, 40], [600, 500]], [[50, 400], [52, 401]]];
  const once = simplify(raw);
  expect(once.flat(2).every(v => v >= 0 && v <= 255)).toBe(true);
  expect(simplify(once)).toEqual(once);
});
