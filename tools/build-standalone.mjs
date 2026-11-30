// Builds butterly-standalone.html: index.html with the GLB, fonts and sprite inlined as data URIs.
// Usage: node tools/build-standalone.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const b64 = (f, type) => `data:${type};base64,${readFileSync(f).toString('base64')}`;
let html = readFileSync('index.html', 'utf8');
html = html.replace(/<link rel="preload"[^>]*>\n/g, '');
for (const f of ['SourGummy-900', 'KaushanScript-400', 'DMSans-var'])
  html = html.replaceAll(`url(assets/fonts/${f}.woff2)`, `url(${b64(`assets/fonts/${f}.woff2`, 'font/woff2')})`);
html = html.replaceAll('url(assets/cookies.webp)', `url(${b64('assets/cookies.webp', 'image/webp')})`);
html = html.replace('<script type="importmap">',
  `<script>window.BUTTERLY_GLB = "${b64('assets/butterly-tin.glb', 'model/gltf-binary')}";</script>\n<script type="importmap">`);
writeFileSync('butterly-standalone.html', html);
console.log('butterly-standalone.html', (html.length / 1e6).toFixed(2), 'MB');
