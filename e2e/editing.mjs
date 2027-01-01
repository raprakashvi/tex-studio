// Shortcuts, file tabs, the problems panel and agent commands.  node e2e/editing.mjs <new-work-dir>
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), S = process.argv[2], C = path.join(S, 'paper');
const PORT = +(process.env.PORT ?? 4394);
fs.mkdirSync(path.join(C, 'sec'), { recursive: true });
fs.writeFileSync(path.join(C, 'm.tex'), '\\documentclass{article}\n\\begin{document}\nword here\n\\input{sec/a}\n\\end{document}\n');
fs.writeFileSync(path.join(C, 'sec', 'a.tex'), 'Section text.\n');
fs.writeFileSync(path.join(C, 'r.bib'), '@book{knuth1984, title={The TeXbook}, author={Knuth, D.}, year=1984}\n');
const env = { ...process.env, TEXNOOK_CACHE: path.join(S, 'cache'), TEXNOOK_CONFIG: path.join(S, 'conf'), FAKE_PROMPT: path.join(S, 'prompt.txt'), PATH: `${path.join(HERE, 'fake-bin')}:${process.env.PATH}` };
const srv = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs'), C, '--port', String(PORT)], { env });
let out = '';
srv.stdout.on('data', (d) => { out += d; });
srv.stderr.on('data', (d) => console.log('SERVER', String(d)));
// Undo and comment follow the system's own modifier.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
while (!out.includes('token=')) await sleep(50);
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'), args: ['--no-sandbox'], headless: true });
let failed = 0;
const ok = (n, v, x = '') => { if (!v) failed++; console.log(v ? 'PASS' : 'FAIL', n, v ? '' : JSON.stringify(x)); };
try {
  const p = await b.newPage();
  await p.setViewport({ width: 1500, height: 860 });
  p.on('pageerror', (e) => { failed++; console.log('PAGE ERROR', e.message); });
  const chord = async (mod, k) => { await p.keyboard.down(mod); await p.keyboard.press(k); await p.keyboard.up(mod); await sleep(80); };
  const lines = () => p.$$eval('.cm-line', (l) => l.map((x) => x.textContent));
  const tabs = () => p.$$eval('.tab', (t) => t.map((x) => (x.classList.contains('on') ? '*' : '') + x.title));
  const hidden = (q) => p.$eval(q, (e) => e.hidden);
  const put = (n, from, to) => p.evaluate((i, a, z) => {
    const w = document.createTreeWalker(document.querySelectorAll('.cm-line')[i - 1], NodeFilter.SHOW_TEXT), r = document.createRange();
    let at = 0, node, first = true;
    while ((node = w.nextNode())) {
      if (first && at + node.length >= a) { r.setStart(node, a - at); first = false; }
      if (at + node.length >= z) { r.setEnd(node, z - at); break; }
      at += node.length;
    }
    document.querySelector('.cm-content').focus();
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  }, n, from, to);
  const compile = async () => { await chord('Control', 's'); await sleep(200); await p.waitForFunction(() => document.querySelector('#compile').textContent === 'Compile', { timeout: 30000 }); await sleep(200); };

  await p.goto(out.match(/http\S+/)[0]);
  await p.waitForFunction(() => document.querySelector('#tabs .on')?.title === 'm.tex');

  await put(3, 0, 4); await sleep(100);
  await chord('Control', 'b');
  ok('bold', (await lines())[2] === '\\textbf{word} here', await lines());
  await chord('Control', 'b');
  ok('bold again removes it', (await lines())[2] === 'word here', await lines());
  await chord('Control', 'i');
  ok('italic', (await lines())[2] === '\\textit{word} here', await lines());
  await chord(MOD, 'z');
  ok('undo', (await lines())[2] === 'word here', await lines());
  await chord(MOD, '/');
  ok('comment', (await lines())[2] === '% word here', await lines());
  await chord(MOD, '/');
  await put(3, 9, 9); await sleep(100);
  await chord('Control', 'b');
  await p.keyboard.type('new');
  ok('bold with nothing selected puts the cursor inside', (await lines())[2] === 'word here\\textbf{new}', await lines());

  await p.keyboard.press('End');
  await p.keyboard.type(' \\cite{knu', { delay: 25 });
  await p.waitForSelector('.cm-tooltip-autocomplete li');
  await sleep(200);
  await p.keyboard.press('Tab');
  await sleep(100);
  ok('Tab accepts a suggestion', (await lines())[2].endsWith('\\cite{knuth1984}'), await lines());

  await p.evaluate(() => { document.querySelector('#files summary').parentNode.open = true; });
  await sleep(100);
  await p.evaluate(() => [...document.querySelectorAll('#files a')].find((a) => a.title === 'sec/a.tex').click());
  await sleep(400);
  ok('opening a file adds a tab', (await tabs()).join() === 'm.tex,*sec/a.tex', await tabs());
  await p.keyboard.type('X');
  await chord('Alt', '1'); await sleep(200);
  ok('Alt+1 goes to the first tab', (await tabs())[0] === '*m.tex' && (await lines())[0].startsWith('\\documentclass'), await tabs());
  await chord('Alt', ']'); await sleep(200);
  ok('Alt+] goes to the next, with its text kept', (await tabs())[1] === '*sec/a.tex' && (await lines())[0] === 'XSection text.', await lines());
  const font = () => p.$eval('.cm-content', (e) => getComputedStyle(e).fontSize);
  await p.click('#font-up'); await p.click('#font-up'); await p.click('#font-down');
  ok('A+ and A− change the text size', (await font()) === '15px', await font());
  await chord('Alt', '0');
  ok('Alt+0 resets it', (await font()) === '14px', await font());
  await chord('Alt', '='); await chord('Alt', '='); await chord('Alt', '-'); await chord('Alt', '=');
  ok('Alt and +/− change it, without typing', (await font()) === '16px' && (await lines())[0] === 'XSection text.', await font());
  await sleep(900);
  await p.reload();
  await p.waitForFunction(() => document.querySelector('#tabs .on')?.title === 'sec/a.tex');
  ok('text size survives reload', (await font()) === '16px', await font());
  ok('tabs survive reload', (await tabs()).length === 2, await tabs());
  await p.keyboard.type('Y');
  await p.click('.tab.on .tab-close'); await sleep(500);
  ok('closing a tab saves it first', (await tabs()).join() === '*m.tex' && fs.readFileSync(path.join(C, 'sec', 'a.tex'), 'utf8').startsWith('YX'), await tabs());

  await put(3, 0, 0); await sleep(100);
  await p.keyboard.type('\\oopsx ');
  await compile();
  ok('errors open the panel', !(await hidden('#problems')));
  await p.screenshot({ path: path.join(S, 'problems.png') });
  await p.click('#hide-problems');
  await compile();
  ok('minimized stays minimized, with the count in red', (await hidden('#problems')) && (await p.$eval('#show-problems', (e) => e.className.includes('has-errors') && /error/.test(e.textContent))));
  await p.click('#show-problems');
  ok('and opens again on click', !(await hidden('#problems')));

  await p.click('#ask-text');
  await p.keyboard.type('hello');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.querySelector('#ask-send').textContent === 'Stop');
  await p.waitForFunction(() => document.querySelector('#ask-send').textContent === 'Send', { timeout: 15000 });
  await p.click('#ask-text');
  await p.keyboard.press('ArrowUp');
  ok('up arrow recalls the last message', (await p.$eval('#ask-text', (e) => e.value)) === 'hello');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.type('/my');
  await sleep(100);
  ok('command menu', (await p.$$eval('#ask-menu div', (d) => d.map((x) => x.textContent).join())) === '/my-skill');
  await p.screenshot({ path: path.join(S, 'menu.png') });
  await p.keyboard.press('Tab');
  await p.keyboard.type('go');
  await p.keyboard.press('Enter');
  await sleep(1200);
  ok('command is sent exactly as typed', fs.readFileSync(env.FAKE_PROMPT, 'utf8') === '/my-skill go', fs.readFileSync(env.FAKE_PROMPT, 'utf8'));
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => document.querySelector('#ask-send').textContent === 'Send', { timeout: 5000 });
  ok('Esc stops the agent', (await p.$eval('#chat', (e) => e.textContent)).includes('Stopped'));
  const view = await p.evaluate(async () => (await fetch('/api/agent')).json());
  ok('terminal command continues this chat', view.terminal.claude === `cd '${fs.realpathSync(C)}' && claude --resume s1`, view.terminal);
  await p.click('#help'); await sleep(100);
  await p.screenshot({ path: path.join(S, 'help.png') });
} catch (e) { failed++; console.log('THREW', e); } finally { await b.close(); srv.kill(); }
process.exitCode = failed ? 1 : 0;
