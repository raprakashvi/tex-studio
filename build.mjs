import { build } from 'esbuild';
import fs from 'node:fs';
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist');
await build({
  entryPoints: { app: 'web/app.js', style: 'web/style.css' },
  bundle: true, minify: true, format: 'esm', target: 'es2022', outdir: 'dist',
  loader: { '.svg': 'dataurl', '.gif': 'dataurl' },
});
fs.copyFileSync('web/index.html', 'dist/index.html');
const pdf = 'node_modules/pdfjs-dist/';
fs.copyFileSync(pdf + 'legacy/build/pdf.worker.min.mjs', 'dist/pdf.worker.mjs');
for (const d of ['cmaps', 'standard_fonts']) fs.cpSync(pdf + d, 'dist/' + d, { recursive: true });
