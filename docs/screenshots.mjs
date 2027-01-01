// Regenerates the README pictures from the sample paper. The agent picture uses your real Claude account.
//   node docs/screenshots.mjs <new-work-dir>
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), S = process.argv[2], C = path.join(S, 'coffee-paper');
fs.cpSync(path.join(HERE, '..', 'example'), C, { recursive: true });
execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: C });
const srv = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs'), C, '--port', '4398'], { env: { ...process.env, TEXNOOK_CACHE: path.join(S, 'cache'), TEXNOOK_CONFIG: path.join(S, 'conf') } });
let out = '';
srv.stdout.on('data', (d) => { out += d; });
srv.stderr.on('data', (d) => console.log('SERVER', String(d)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
while (!out.includes('token=')) await sleep(50);
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'), args: ['--no-sandbox'], headless: true });
try {
  const p = await b.newPage();
  const outside = new Set();
  p.on('request', (r) => { if (!/^(http:\/\/localhost:4398\/|data:|blob:)/.test(r.url())) outside.add(r.url()); });
  p.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  p.on('console', (m) => ['error', 'warn'].includes(m.type()) && console.log('CONSOLE', m.text()));
  await p.setViewport({ width: 1500, height: 860, deviceScaleFactor: 1.6 });
  await p.goto(out.match(/http\S+/)[0]);
  await p.waitForFunction(() => document.querySelector('#tabs .on')?.title === 'paper.tex');
  const label = (sel, text, ms = 90000) => p.waitForFunction((s, t) => document.querySelector(s).textContent === t, { timeout: ms }, sel, text);
  const shot = (name, clip) => p.screenshot({ path: path.join(HERE, name), clip });
  await p.click('#compile');
  await p.waitForFunction(() => document.querySelector('#save-state').textContent.startsWith('Compiled'));
  await p.waitForSelector('.page canvas');

  const select = (start) => p.evaluate((s) => {
    const l = [...document.querySelectorAll('.cm-line')].find((x) => x.textContent.startsWith(s)), r = document.createRange();
    r.selectNodeContents(l); document.querySelector('.cm-content').focus();
    getSelection().removeAllRanges(); getSelection().addRange(r);
  }, start);
  await select('It is a well known fact');
  await sleep(300);
  await p.click('#ask-text');
  await p.keyboard.type('Make this sentence concise');
  await p.keyboard.press('Enter');
  await label('#ask-send', 'Stop', 5000);
  await label('#ask-send', 'Send');
  await p.waitForSelector('.hunk');
  await sleep(4000);
  await shot('overview.png');
  const box = await p.$eval('#agent-pane', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, document.querySelector('.reply').getBoundingClientRect().bottom - r.y + 14) }; });
  await shot('agent.png', box);

  await p.evaluate(() => { const l = [...document.querySelectorAll('.cm-line')].find((x) => x.textContent.startsWith('We ask how long')), r = document.createRange(); r.selectNodeContents(l); r.collapse(false); document.querySelector('.cm-content').focus(); getSelection().removeAllRanges(); getSelection().addRange(r); });
  await p.keyboard.press('Enter');
  await p.keyboard.type('Typesetting follows Knuth~\\cite{knu', { delay: 25 });
  await p.waitForSelector('.cm-completionInfo');
  await sleep(300);
  const c = await p.$eval('.cm-tooltip-autocomplete', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y }; });
  const left = await p.$eval('#edit-pane', (e) => e.getBoundingClientRect().x);
  await shot('cite.png', { x: left, y: c.y - 110, width: 900, height: 250 });
  console.log(outside.size ? `OUTSIDE REQUESTS: ${[...outside].join(' ')}` : 'No requests left this computer from the page.');
} catch (e) { console.log('THREW', e); process.exitCode = 1; } finally { await b.close(); srv.kill(); }
