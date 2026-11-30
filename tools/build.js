// Bundles web/ into one offline HTML file (model, emoji and worker inlined, scripts minified): dist/quickdraw.html
const web = new URL('../web/', import.meta.url);
const read = path => Bun.file(new URL(path, web));

async function bundle(entry, format) {
  const out = await Bun.build({ entrypoints: [new URL(entry, web).pathname], minify: true, format });
  if (!out.success) throw new AggregateError(out.logs, `build failed: ${entry}`);
  return out.outputs[0].text();
}

const weights = Buffer.from(await read('model/weights.bin').arrayBuffer()).toString('base64');
const worker = `self.QD = { meta: ${await read('model/meta.json').text()}, weights: Uint8Array.from(atob("${weights}"), c => c.charCodeAt(0)).buffer };\n`
  + await bundle('worker.js', 'esm');
const app = `window.QD = { emoji: ${await read('emoji.json').text()}, worker: () => new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: 'text/javascript' })), { type: 'module' }) };\n`
  + await bundle('app.js', 'iife');

const tag = '<script src="app.js"></script>';
const page = await read('index.html').text();
if (!page.includes(tag)) throw new Error(`index.html has no ${tag}`);
const out = new URL('../dist/quickdraw.html', import.meta.url);
await Bun.write(out, page.replace(tag, () => `<script>${app}</script>`));
console.log(out.pathname, (Bun.file(out).size / 1e6).toFixed(1), 'MB');
