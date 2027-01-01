// Browser test. It EDITS the project it is given, so point it at a disposable copy:
//   node e2e/run.mjs <project-copy> <main.tex> <work-dir>
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [C, F, S] = process.argv.slice(2);
if (!S) throw new Error('usage: node e2e/run.mjs <project-copy> <main.tex> <work-dir>');
const PORT = +(process.env.PORT ?? 4391), BASE = `http://localhost:${PORT}`;
const server = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server.mjs');
const srv = spawn('node', [server, C, '--port', String(PORT)], { env: { ...process.env, TEXNOOK_CACHE: path.join(S, 'cache'), TEXNOOK_CONFIG: path.join(S, 'conf') } });
let out = '';
srv.stdout.on('data', (d) => { out += d; });
srv.stderr.on('data', (d) => console.log('SERVER', String(d)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
while (!out.includes('token=')) await sleep(50);
const link = out.match(/http\S+/)[0];

const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'), args: ['--no-sandbox'], headless: true });
let failed = 0;
const ok = (name, v, note = '') => { if (!v) failed++; console.log(v ? 'PASS' : 'FAIL', name, note ?? ''); };
try {
  const code = async (u, o) => (await fetch(BASE + u, o)).status;
  const auth = { cookie: `texnook_${PORT}=${link.split('token=')[1]}` };
  ok('no token refused', (await code('/api/project')) === 401);
  ok('bad token refused', (await code('/?token=x')) === 403);
  ok('outside path refused', (await code('/api/file?path=../conf/token', { headers: auth })) === 400);
  ok('cross-origin write refused', (await code('/api/stop', { method: 'POST', headers: { ...auth, origin: 'http://evil' }, body: '{}' })) === 403);

  const p = await b.newPage();
  await p.setViewport({ width: 1600, height: 950 });
  p.on('pageerror', (e) => { failed++; console.log('PAGE ERROR', e.message); });
  p.on('console', (m) => ['error', 'warn'].includes(m.type()) && console.log('CONSOLE', m.text()));
  const status = () => p.$eval('#save-state', (e) => e.textContent);
  const until = async (f, ms = 90000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(100); } return false; };
  const chord = async (k) => { await p.keyboard.down('Control'); await p.keyboard.press(k); await p.keyboard.up('Control'); };
  const compile = async () => { await chord('s'); await sleep(150); await until(() => p.$eval('#compile', (e) => e.textContent === 'Compile')); return status(); };
  const line = () => p.evaluate(() => { let n = getSelection().anchorNode; while (n && !n.classList?.contains('cm-line')) n = n.parentNode; return n?.textContent.slice(0, 90); });
  const disk = () => fs.readFileSync(path.join(C, F), 'utf8');
  const write = (s) => fs.writeFileSync(path.join(C, F), s);

  await p.goto(link);
  await p.waitForSelector('#main option');
  ok('token removed from URL', p.url() === `${BASE}/`);
  console.log('main files:', await p.$$eval('#main option', (o) => o.map((x) => x.value).join(' | ')));
  await p.evaluate((f, c) => { localStorage.setItem(`texnook:${c}:open`, f); localStorage.setItem(`texnook:${c}:main`, f); }, F, fs.realpathSync(C));
  await p.reload();
  await p.waitForFunction((f) => document.querySelector('#tabs .on')?.title === f, {}, F);

  await p.click('.cm-content');
  let s = await compile();
  ok('compile', s.startsWith('Compiled'), s);
  await until(async () => (await p.$$('.page canvas')).length > 0, 15000);
  ok('pdf shown', (await p.$$('.page canvas')).length > 0, `${await p.$eval('#page-info', (e) => e.textContent)}, ${await p.$eval('#show-problems', (e) => e.textContent)}`);
  await sleep(1500);
  await p.screenshot({ path: path.join(S, '1.png') });

  await p.$eval('.view', (v) => { v.scrollTop = 2600; });
  await sleep(2500);
  const spot = await p.$eval('.view', (v) => { const q = v.getBoundingClientRect(); return [q.x + q.width * 0.3, q.y + q.height * 0.5]; });
  await p.mouse.click(...spot, { count: 2 });
  await sleep(1200);
  ok('double-click jumps to source', !!(await line()), await line());
  await p.screenshot({ path: path.join(S, '2.png') });

  const before = await p.$eval('.view', (v) => v.scrollTop);
  await p.keyboard.press('End');
  await p.keyboard.type(' ZZTOP');
  await sleep(1500);
  ok('autosave', disk().includes('ZZTOP') && (await status()) === 'Saved', await status());
  s = await compile();
  ok('recompile', s.startsWith('Compiled'), s);
  await sleep(500);
  ok('scroll position kept', Math.abs((await p.$eval('.view', (v) => v.scrollTop)) - before) < 5);
  await chord('j');
  await sleep(500);
  ok('source jumps to pdf', (await p.$$('.mark')).length === 1, await status());
  await p.screenshot({ path: path.join(S, '3.png') });

  const l0 = await line();
  write('% AGENT\n' + disk());
  await sleep(3000);
  ok('outside edit loaded, cursor kept', (await status()) === 'Updated from disk' && (await line()) === l0, await status());
  await p.keyboard.type('MINE');
  write('% AGENT2\n' + disk());
  await sleep(1500);
  ok('conflict flagged, disk untouched', !(await p.$eval('#banner', (e) => e.hidden)) && !disk().includes('MINE'));
  await p.click('#banner button:nth-of-type(2)');
  await sleep(800);
  ok('keep mine', disk().includes('MINE') && !disk().includes('AGENT2'));

  await p.keyboard.press('End'); // focus must already be back in the editor
  await p.keyboard.press('Enter');
  await p.keyboard.type('\\badcommandx ');
  s = await compile();
  const err = await p.$eval('#problems .error', (x) => x.textContent).catch(() => null);
  ok('error listed', s === 'Compiled with errors' && !!err, `${s}: ${err}`);
  if (err) { await p.click('#problems .error'); await sleep(300); ok('error click goes to line', (await line())?.includes('badcommandx'), await line()); }
  await p.screenshot({ path: path.join(S, '4.png') });

} catch (e) { failed++; console.log('THREW', e); } finally { await b.close(); srv.kill(); }
process.exitCode = failed ? 1 : 0;
