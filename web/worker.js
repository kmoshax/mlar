import { createModel, simplify } from './net.js';

const load = async () => self.QD ?? {
  meta: await (await fetch('model/meta.json')).json(),
  weights: await (await fetch('model/weights.bin')).arrayBuffer(),
};

const ready = load().then(({ meta, weights }) => {
  const model = createModel(meta, weights);
  postMessage({ type: 'ready', classes: model.classes });
  return model;
}).catch(e => postMessage({ type: 'error', message: e.message }));

onmessage = async ({ data }) => {
  const model = await ready;
  const strokes = simplify(data.strokes);
  const preview = model.render(strokes).slice(0, model.res ** 2);
  postMessage({ type: 'probs', p: model.predict(strokes, data.both), preview, res: model.res });
};
