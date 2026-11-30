export function startGuesser(onGuess) {
  const worker = new Worker(new URL("./model/worker.js", import.meta.url), { type: "module" });
  let ready = false;
  let busy = false;
  let waiting = null;

  const send = (request) => {
    busy = true;
    worker.postMessage(request);
  };

  const classes = new Promise((resolve) => {
    worker.onmessage = ({ data }) => {
      ready = true;
      resolve(data.classes);
      worker.onmessage = ({ data }) => {
        busy = false;
        onGuess(data);
        if (waiting) send(waiting);
        waiting = null;
      };
    };
  });

  return {
    classes,
    guess(strokes, final) {
      if (!ready) return;
      if (!busy) return send({ strokes, final });
      waiting = { strokes, final: waiting?.final || final };
    },
  };
}
