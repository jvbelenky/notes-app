// Copies what Tesseract needs in the browser into static/ocr/, so the deployed site serves it
// itself (no CDN): the worker, the LSTM cores and the English data. Run by `npm run build:deploy`.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const from = (p) => new URL(`../node_modules/${p}`, import.meta.url);
const out = new URL('../static/ocr/', import.meta.url);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
copyFileSync(from('tesseract.js/dist/worker.min.js'), new URL('worker.min.js', out));
// the worker picks one by what the browser's WebAssembly can do
for (const core of [
	'tesseract-core-lstm.wasm.js',
	'tesseract-core-simd-lstm.wasm.js',
	'tesseract-core-relaxedsimd-lstm.wasm.js'
])
	copyFileSync(from(`tesseract.js-core/${core}`), new URL(core, out));
// unpacked, so no server can mistake it for a compressed response
writeFileSync(
	new URL('eng.traineddata', out),
	gunzipSync(readFileSync(from('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')))
);
