import { loadNetwork } from "./network.js";
import { render } from "./render.js";
import { simplify } from "./simplify.js";

const base = import.meta.env.BASE_URL;
const [meta, weights] = await Promise.all([
  fetch(`${base}model/meta.json`).then((response) => response.json()),
  fetch(`${base}model/weights.bin`).then((response) => response.arrayBuffer()),
]);
const classify = loadNetwork(meta, weights);
const size = meta.input.res;

function classifyWithMirror(strokes, image) {
  const mirrored = classify(render(strokes, meta.input, true));
  return classify(image).map((p, i) => (p + mirrored[i]) / 2);
}

onmessage = ({ data: { strokes, final } }) => {
  const simplified = simplify(strokes);
  const image = render(simplified, meta.input);
  postMessage({
    probabilities: final ? classifyWithMirror(simplified, image) : classify(image),
    ink: image.slice(0, size * size),
    size,
    final,
  });
};

postMessage({ classes: meta.classes });
