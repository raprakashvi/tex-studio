// Autocomplete, draft figures, default paper, and compiling several papers. EDITS the project, so use a copy:
//   node e2e/features.mjs <project-copy> <expected-default-main> <work-dir> [other-main.tex ...]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [C, F, S, ...others] = process.argv.slice(2);
const PORT = +(process.env.PORT ?? 4393), BASE = `http://localhost:${PORT}`;
const cache = path.join(S, 'cache');
const srv = spawn(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server.mjs'), C, '--port', String(PORT)], { env: { ...process.env, TEXNOOK_CACHE: cache, TEXNOOK_CONFIG: path.join(S, 'conf') } });
let out = '';
srv.stdout.on('data', (d) => { out += d; });
srv.stderr.on('data', (d) => console.log('SERVER', String(d)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
while (!out.includes('token=')) await sleep(50);
const link = out.match(/http\S+/)[0];
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'), args: ['--no-sandbox'], headless: true });
let failed = 0;
const ok = (n, v, x = '') => { if (!v) failed++; console.log(v ? 'PASS' : 'FAIL', n, x); };
try {
  const headers = { cookie: `texnook_${PORT}=${link.split('token=')[1]}`, origin: BASE };
  const compile = async (main, draft) => (await fetch(`${BASE}/api/compile`, { method: 'POST', headers, body: JSON.stringify({ main, draft }) })).json();
  const pdf = async (main, id) => {
    const f = path.join(S, `${path.basename(main, '.tex')}-${id}.pdf`);
    fs.writeFileSync(f, Buffer.from(await (await fetch(`${BASE}/api/pdf?${new URLSearchParams({ main, id })}`, { headers })).arrayBuffer()));
    const info = execFileSync('pdfinfo', [f], { encoding: 'utf8' });
    return { file: f, mb: fs.statSync(f).size / 1e6, pages: info.match(/Pages:\s+(\d+)/)[1] };
  };

  // Different papers may compile at the same time.
  await Promise.all(others.map(async (m) => {
    const r = await compile(m, false);
    ok(`compiles ${m}`, r.ok, r.ok ? `${r.ms} ms` : JSON.stringify(r.problems?.filter((p) => p.level === 'error').slice(0, 4) ?? r));
  }));

  const full = await compile(F, false), fp = await pdf(F, full.id);
  const first = await compile(F, true), dp = await pdf(F, first.id);
  const again = await compile(F, true);
  ok('draft compiles', first.ok && dp.pages === fp.pages, `${fp.mb.toFixed(1)} MB to ${dp.mb.toFixed(1)} MB, ${dp.pages} pages; first draft ${first.ms} ms, then ${again.ms} ms`);
  const back = await compile(F, false);
  ok('turning draft off shows the full PDF', Math.abs((await pdf(F, back.id)).mb - fp.mb) < 0.1);
  console.log('compare:', fp.file, dp.file);

  const p = await b.newPage();
  await p.setViewport({ width: 1600, height: 950 });
  p.on('pageerror', (e) => { failed++; console.log('PAGE ERROR', e.message); });
  await p.goto(link);
  await p.waitForFunction(() => document.querySelector('#tabs .on'));
  ok('opens the latest paper by default', (await p.$eval('#main', (e) => e.value)) === F, await p.$eval('#main', (e) => e.value));
  await sleep(1200);

  const line = () => p.evaluate(() => { let n = getSelection().anchorNode; while (n && !n.classList?.contains('cm-line')) n = n.parentNode; return n?.textContent; });
  const options = () => p.$$eval('.cm-tooltip-autocomplete li', (l) => l.map((x) => x.textContent)).catch(() => []);
  const type = async (s) => { await p.keyboard.type(s, { delay: 25 }); await sleep(500); return options(); };
  const fresh = async () => { await p.keyboard.press('Escape'); await p.keyboard.press('End'); await p.keyboard.press('Enter'); await p.keyboard.press('Home'); };
  await p.click('.cm-line');
  await fresh();

  let o = await type('\\cite{molaei');
  ok('cite by key', o[0]?.startsWith('molaei2023implicit') && o[0].includes('2023'), o[0]);
  await p.screenshot({ path: path.join(S, 'cite.png') });
  await p.keyboard.press('Enter');
  await sleep(200);
  ok('cite inserted', (await line()) === '\\cite{molaei2023implicit}', await line());
  o = await type(', laser ablation');
  ok('second cite, by title words', o.some((x) => x.startsWith('fan2024state')), o.slice(0, 3).join(' | '));
  await fresh();
  o = await type('\\cref{');
  ok('labels', o.length > 5, `${o.length}: ${o.slice(0, 3).join(' | ')}`);
  await fresh();
  o = await type('\\includegraphics[width=1in]{Overview');
  ok('figures', o.some((x) => x.includes('figure/Paper_Overview.png')), o.slice(0, 2).join(' | '));
  await fresh();
  o = await type('\\textb');
  ok('commands', o.some((x) => x.startsWith('\\textbf')), o.slice(0, 2).join(' | '));
  await fresh();
  await type('\\begin{itemi');
  await p.keyboard.press('Enter');
  await sleep(800);
  ok('environment is closed for you', /\\begin\{itemize\}\n\s+\n\\end\{itemize\}/.test(await p.$eval('.cm-content', (e) => [...e.querySelectorAll('.cm-line')].map((l) => l.textContent).join('\n'))));

  await p.click('#sync');
  await p.waitForFunction(() => !document.querySelector('#sync-go').disabled || document.querySelector('#sync-error').textContent, { timeout: 5000 });
  await sleep(200);
  ok('sync lists the edited file', (await p.$$eval('#sync-files input', (i) => i.map((x) => x.value))).includes(F), await p.$eval('#sync-error', (e) => e.textContent));
  await p.screenshot({ path: path.join(S, 'sync.png') });
} catch (e) { failed++; console.log('THREW', e); } finally { await b.close(); srv.kill(); }
process.exitCode = failed ? 1 : 0;
