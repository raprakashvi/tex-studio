// Checks that PDF link boxes sit where the PDF says.  node e2e/links.mjs <new-work-dir>
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), S = process.argv[2], C = path.join(S, 'paper');
fs.mkdirSync(C, { recursive: true });
// A 100 by 20 bp link, 100 bp from the left and 100 bp from the top of the page.
fs.writeFileSync(path.join(C, 'm.tex'), '\\documentclass{article}\n\\pdfcompresslevel=0\n\\hoffset=-1in \\voffset=-1in \\oddsidemargin=0pt \\topmargin=0pt \\headheight=0pt \\headsep=0pt \\topskip=0pt \\parindent=0pt\n\\begin{document}\n\\vbox to 0pt{\\kern120bp\\hbox to 0pt{\\kern100bp\\vrule width 0pt\\pdfstartlink width 100bp height 20bp depth 0pt attr{/Border [0 0 1] /C [1 0 0]} user{/Subtype /Link /A << /S /URI /URI (http://localhost/) >>}\\vrule width 100bp height 20bp\\pdfendlink\\hss}\\vss}\n\\end{document}\n');
const srv = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs'), C, '--port', '4399'], { env: { ...process.env, TEXNOOK_CACHE: path.join(S, 'cache'), TEXNOOK_CONFIG: path.join(S, 'conf') } });
let out = '';
srv.stdout.on('data', (d) => { out += d; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
while (!out.includes('token=')) await sleep(50);
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'), args: ['--no-sandbox'], headless: true });
try {
  const p = await b.newPage();
  await p.setViewport({ width: 1500, height: 860, deviceScaleFactor: 2 });
  await p.goto(out.match(/http\S+/)[0]);
  await p.waitForFunction(() => document.querySelector('#tabs .on')?.title === 'm.tex');
  await p.click('#compile');
  await p.waitForSelector('.linkAnnotation', { timeout: 30000 });
  await sleep(800);
  const r = await p.evaluate(() => {
    const q = (s) => { const x = document.querySelector(s).getBoundingClientRect(); return [x.x, x.y, x.width, x.height]; };
    const c = document.querySelector('.page canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
    for (let y = 0; y < c.height / 2; y++) for (let x = 0; x < c.width; x++) if (d.data[4 * (y * c.width + x)] < 60) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const k = c.getBoundingClientRect().width / c.width, [cx, cy] = q('.page canvas');
    return { page: q('.page'), canvas: q('.page canvas'), layer: q('.annotationLayer'), link: q('.linkAnnotation'), ink: [cx + x0 * k, cy + y0 * k, (x1 - x0 + 1) * k, (y1 - y0 + 1) * k] };
  });
  console.log(JSON.stringify(r, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v), 1).replace(/\n\s+(?=[-\d\]])/g, ' '));
  const off = Math.max(...[0, 1, 2, 3].map((i) => Math.abs(r.link[i] - r.ink[i])));
  console.log(off < 1.5 ? 'PASS' : 'FAIL', 'link box matches the drawn box', `within ${off.toFixed(2)} px`);
  process.exitCode = off < 1.5 ? 0 : 1;
} catch (e) { console.log('THREW', e.message); process.exitCode = 1; } finally { await b.close(); srv.kill(); }
