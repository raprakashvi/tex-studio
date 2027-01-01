// Browser test for the agent panel, on a small project it creates.
//   node e2e/agent.mjs <new-work-dir> [fake|claude|codex]     (claude and codex use your real account)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [S, mode = 'fake'] = process.argv.slice(2);
const PORT = +(process.env.PORT ?? 4395);
const C = path.join(S, 'paper'), F = path.join(C, 'm.tex');
fs.mkdirSync(C, { recursive: true });
fs.writeFileSync(F, '\\documentclass{article}\n\\begin{document}\nThis sentense is fine.\n\nMiddle paragraph stays.\n\nThe secnod paragraph.\n\nLast words.\n\\end{document}\n');
execFileSync('git', ['init', '-q'], { cwd: C });
const env = { ...process.env, TEXNOOK_CACHE: path.join(S, 'cache'), TEXNOOK_CONFIG: path.join(S, 'conf'), FAKE_PROMPT: path.join(S, 'prompt.txt') };
if (mode === 'fake') env.PATH = `${path.join(HERE, 'fake-bin')}:${env.PATH}`;

const srv = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs'), C, '--port', String(PORT)], { env });
let out = '';
srv.stdout.on('data', (d) => { out += d; });
srv.stderr.on('data', (d) => console.log('SERVER', String(d)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
while (!out.includes('token=')) await sleep(50);
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'), args: ['--no-sandbox'], headless: true });
let failed = 0;
const ok = (n, v, x = '') => { if (!v) failed++; console.log(v ? 'PASS' : 'FAIL', n, x); };
try {
  const p = await b.newPage();
  await p.setViewport({ width: 1600, height: 950 });
  p.on('pageerror', (e) => { failed++; console.log('PAGE ERROR', e.message); });
  const until = async (f, ms = 80000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(100); } return false; };
  const text = (q) => p.$eval(q, (e) => e.textContent).catch(() => '');
  const sendIs = (label, ms) => until(() => p.$eval('#ask-send', (e, l) => e.textContent === l, label), ms);
  const click = (label) => p.evaluate((l) => [...document.querySelectorAll('#chat button')].find((x) => x.textContent === l).click(), label);
  const cursor = (line, all) => p.evaluate((n, whole) => {
    const r = document.createRange();
    r.selectNodeContents(document.querySelectorAll('.cm-line')[n - 1]);
    if (!whole) r.collapse(false);
    document.querySelector('.cm-content').focus();
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  }, line, all);
  const ask = async (s) => { await p.click('#ask-text'); await p.keyboard.type(s); await p.keyboard.press('Enter'); };
  const disk = () => fs.readFileSync(F, 'utf8');

  await p.goto(`http://localhost:${PORT}/`);
  ok('sign-in page is readable', (await text('h1')).includes('terminal'));
  await p.goto(out.match(/http\S+/)[0]);
  await p.waitForFunction(() => document.querySelector('#tabs .on')?.title === 'm.tex');
  await p.select('#agent-name', mode === 'codex' ? 'codex' : 'claude');
  await cursor(3, true);
  await sleep(300);
  ok('selection shown', (await text('#ask-context')).includes('line 3'), await text('#ask-context'));
  await ask('Fix the spelling mistakes in m.tex, both of them.');
  ok('starts', await sendIs('Stop', 5000));
  if (mode === 'fake') {
    await sleep(300);
    await cursor(9, false);
    await p.keyboard.type(' MINE');
  }
  ok('finishes', await sendIs('Send'));
  await sleep(1500);
  ok('agent edited the file', disk().includes('sentence') && disk().includes('second'));
  const n = (await p.$$('.hunk .diff del')).length;
  ok('two changes to review', n === 2, String(n));
  ok('editor shows the edit', (await text('.cm-content')).includes('sentence'));
  await p.screenshot({ path: path.join(S, 'agent.png') });
  await click('Accept');
  await sleep(500);
  if (mode === 'fake') {
    ok('selection sent', fs.readFileSync(env.FAKE_PROMPT, 'utf8').includes('<selection>\nThis sentense is fine.\n</selection>'));
    ok('my typing is kept and not listed as the agent\'s', disk().includes('Last words. MINE') && !(await text('#chat')).includes('MINE'));
    ok('agent text is not treated as HTML', (await text('.reply p')) === 'Fixed <b>two</b> typos.');
  }
  await click('Reject');
  await sleep(1500);
  ok('accept kept, reject undone', disk().includes('sentence') && disk().includes('secnod'));
  ok('editor shows the undo', (await text('.cm-content')).includes('secnod'));
  if (mode === 'fake') {
    ok('new file listed', fs.existsSync(path.join(C, 'new.tex')) && (await text('#chat')).includes('new.tex'));
    await click('Reject');
    await sleep(800);
    const saved = fs.readdirSync(env.TEXNOOK_CACHE).some((d) => fs.existsSync(path.join(env.TEXNOOK_CACHE, d, 'removed')));
    ok('rejecting a new file moves it to the backup folder', !fs.existsSync(path.join(C, 'new.tex')) && saved);
    await p.reload();
    await p.waitForSelector('.reply');
    ok('chat survives reload', (await text('#chat')).includes('Rejected'));
    await ask('again');
    await sendIs('Stop', 5000);
    await p.click('#ask-send');
    ok('stop works', await until(async () => (await text('#chat')).includes('Stopped'), 5000));
  } else {
    await ask('Which two words did you fix earlier? Do not edit anything.');
    await sendIs('Stop', 5000);
    await sendIs('Send');
    const last = await p.$$eval('.reply', (r) => r.at(-1).textContent);
    ok('remembers the chat', /sentence|sentense/i.test(last), last.slice(0, 200));
  }
} catch (e) { failed++; console.log('THREW', e); } finally { await b.close(); srv.kill(); }
process.exitCode = failed ? 1 : 0;
