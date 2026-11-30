// Builds a standalone page: index.html with the GLB, fonts and sprite embedded.
// Usage: node tools/build-standalone.mjs [model.glb] [out.html]
// The model is decoded in JS (no fetch), so it also runs where fetch of data: URLs is blocked.
// For hosts that block WebAssembly, pass a GLB without EXT_meshopt_compression.
import { readFileSync, writeFileSync } from 'node:fs';
const glb = process.argv[2] || 'assets/butterly-tin.glb';
const out = process.argv[3] || 'butterly-standalone.html';
const b64 = (f, type) => `data:${type};base64,${readFileSync(f).toString('base64')}`;
let html = readFileSync('index.html', 'utf8');
html = html.replace(/<link rel="preload"[^>]*>\n/g, '');
for (const f of ['SourGummy-900', 'KaushanScript-400', 'DMSans-var'])
  html = html.replaceAll(`url(assets/fonts/${f}.woff2)`, `url(${b64(`assets/fonts/${f}.woff2`, 'font/woff2')})`);
html = html.replaceAll('url(assets/cookies.webp)', `url(${b64('assets/cookies.webp', 'image/webp')})`);
html = html.replace('<script type="importmap">',
  `<script>window.BUTTERLY_GLB_B64 = "${readFileSync(glb).toString('base64')}";</script>\n<script type="importmap">`);
writeFileSync(out, html);
console.log(out, (html.length / 1e6).toFixed(2), 'MB');
