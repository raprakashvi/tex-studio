// Search, files, history, the Tools menu and what the agent is told.  node e2e/tools.mjs <new-work-dir>
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), S = path.resolve(process.argv[2]), C = path.join(S, 'paper');
const PORT = +(process.env.PORT ?? 4396);
fs.mkdirSync(path.join(C, 'sec'), { recursive: true });
const put = (f, s) => fs.writeFileSync(path.join(C, f), s), read = (f) => fs.readFileSync(path.join(C, f), 'utf8');
put('m.tex', '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n\\section{Intro}\nThe zebra sentence is here \\cite{knuth1984,ghost}. % secret note\n\\input{sec/a}\n\\bibliographystyle{plain}\n\\bibliography{r}\n\\end{document}\n');
put('sec/a.tex', '\\section{Method}\nAnother zebra appears.\n');
put('r.bib', '@book{knuth1984, title={The TeXbook}, author={Knuth, Donald}, publisher={AW}, year=1984}\n@misc{unused, title={Nobody cites this}}\n');
const git = (...a) => execFileSync('git', a, { cwd: C });
git('init', '-q'); git('add', '.'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'first draft');

const env = { ...process.env, TEXNOOK_CACHE: path.join(S, 'cache'), TEXNOOK_CONFIG: path.join(S, 'conf'), FAKE_PROMPT: path.join(S, 'prompt.txt'), PATH: `${path.join(HERE, 'fake-bin')}:${process.env.PATH}` };
const srv = spawn(process.execPath, [path.join(HERE, '..', 'server.mjs'), C, '--port', String(PORT)], { env });
let out = '';
srv.stdout.on('data', (d) => { out += d; });
srv.stderr.on('data', (d) => console.log('SERVER', String(d)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
while (!out.includes('token=')) await sleep(50);
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome'), args: ['--no-sandbox'], headless: true });
let failed = 0;
const ok = (n, v, x = '') => { if (!v) failed++; console.log(v ? 'PASS' : 'FAIL', n, v ? '' : JSON.stringify(x)); };
try {
  const p = await b.newPage();
  await p.setViewport({ width: 1600, height: 950 });
  p.on('pageerror', (e) => { failed++; console.log('PAGE ERROR', e.message); });
  p.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
  const until = async (f, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f().catch(() => false)) return true; await sleep(150); } return false; };
  const text = (q) => p.$eval(q, (e) => e.textContent).catch(() => '');
  const press = (label, root = 'body') => p.evaluate((l, r) => [...document.querySelectorAll(`${r} button`)].find((x) => x.textContent === l).click(), label, root);
  const tool = async (name) => { await p.evaluate((n) => document.querySelector(`[data-tool="${n}"]`).click(), name); };
  const panel = (word, ms) => until(async () => (await text('#panel-body')).includes(word), ms);
  const closePanel = () => p.evaluate(() => document.querySelector('#panel').close());
  const compile = async () => { await p.click('#compile'); await sleep(300); await until(async () => (await text('#compile')) === 'Compile'); await sleep(500); };

  await p.goto(out.match(/http\S+/)[0]);
  await p.waitForFunction(() => document.querySelector('#tabs .on')?.title === 'm.tex');
  await compile();
  ok('compiles', (await text('#save-state')).startsWith('Compiled in'), await text('#save-state'));

  await p.type('#find', 'zebra');
  ok('finds text in the PDF', await until(async () => /1 of 2/.test(await text('#find-count')), 10000), await text('#find-count'));

  await p.type('#search', 'zebra');
  ok('searches every file', await until(async () => (await p.$$('#results a')).length === 2, 5000), await text('#results'));
  await p.evaluate(() => document.querySelectorAll('#results a')[1].click());
  ok('a result opens its file', await until(() => p.$eval('#tabs .on', (e) => e.title === 'sec/a.tex'), 5000));
  await p.click('#search', { count: 3 }); await p.keyboard.press('Escape');
  ok('Escape brings the file list back', await p.$eval('#files', (e) => !e.hidden));

  await tool('words');
  ok('word count per section', (await panel('8 words')) && (await text('#panel-body')).includes('Method'), await text('#panel-body'));
  await closePanel();

  await tool('references');
  await panel('never cited');
  const refs = await text('#panel-body');
  ok('reference check', refs.includes('ghost') && refs.includes('unused') && refs.includes('No author, year'), refs);
  await closePanel();

  // Figures
  fs.writeFileSync(path.join(S, 'dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpaeQAAAABJRU5ErkJggg==', 'base64'));
  await (await p.$('#upload-input')).uploadFile(path.join(S, 'dot.png'));
  ok('uploads a figure', await until(async () => fs.existsSync(path.join(C, 'figures', 'dot.png')), 5000));
  await sleep(300);
  await p.evaluate(async () => {
    const png = await (await fetch('/api/raw?path=figures/dot.png')).blob();
    const dt = new DataTransfer(); dt.items.add(new File([png], 'image.png', { type: 'image/png' }));
    document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  ok('a pasted picture becomes a figure', await until(async () => /includegraphics\[width=\\linewidth\]\{figures\/pasted-[\d-]+\.png\}/.test(read('sec/a.tex')), 8000), read('sec/a.tex'));

  // Rename, delete, put back
  const menu = (f) => p.evaluate((n) => [...document.querySelectorAll('.file-more')].find((x) => x.ariaLabel.endsWith(` ${n}`)).click(), f);
  put('extra.tex', 'extra\n');
  await p.evaluate(() => dispatchEvent(new Event('focus')));
  await until(async () => (await text('#files')).includes('extra.tex'), 5000);
  await p.evaluate(() => [...document.querySelectorAll('#files a')].find((a) => a.title === 'extra.tex').click());
  await until(() => p.$eval('#tabs .on', (e) => e.title === 'extra.tex'), 5000);
  await menu('extra.tex');
  await p.$eval('#panel-body input', (e) => { e.value = 'sec/moved.tex'; });
  await press('Rename', '#panel');
  ok('renames a file', await until(async () => fs.existsSync(path.join(C, 'sec', 'moved.tex')) && !fs.existsSync(path.join(C, 'extra.tex')), 5000));
  ok('and opens it under the new name', await until(() => p.$eval('#tabs .on', (e) => e.title === 'sec/moved.tex'), 5000));
  await menu('moved.tex');
  await press('Delete file', '#panel');
  ok('deletes a file', await until(async () => !fs.existsSync(path.join(C, 'sec', 'moved.tex')), 5000));
  await tool('deleted'); await panel('sec/moved.tex');
  await press('Put back', '#panel');
  ok('puts it back', await until(async () => fs.existsSync(path.join(C, 'sec', 'moved.tex')), 5000));
  await closePanel();

  // History
  await p.evaluate(() => [...document.querySelectorAll('#files a')].find((a) => a.title === 'm.tex').click());
  await until(() => p.$eval('#tabs .on', (e) => e.title === 'm.tex'), 5000);
  await p.click('.cm-content'); await p.keyboard.type('CHANGED ');
  await sleep(1200);
  await p.click('#history'); await panel('Pick a version');
  await p.evaluate(() => [...document.querySelectorAll('.history-list button')].at(-1).click());
  await until(async () => (await text('#panel-body')).includes('Restore this version'), 5000);
  await press('Restore this version', '#panel');
  ok('restores an earlier version', await until(async () => !read('m.tex').includes('CHANGED'), 5000), read('m.tex'));

  // Redline and bundle
  put('sec/a.tex', '\\section{Method}\nAnother quagga appears.\n');
  await tool('changes'); await panel('first draft');
  await press('Make PDF', '#panel');
  ok('makes a marked-up PDF', await until(async () => (await text('#panel-body')).includes('Open the marked-up PDF'), 120000), await text('#panel-body'));
  const red = await p.evaluate(async () => (await fetch('/api/redline.pdf?main=m.tex')).headers.get('content-type'));
  ok('which downloads as a PDF', red === 'application/pdf', red);
  await closePanel();
  await tool('submission');
  await press('Make zip', '#panel');
  ok('makes a zip that compiles alone', await until(async () => (await text('#panel-body')).includes('compile on their own.'), 120000) && (await text('#panel-body')).includes('Checked'), await text('#panel-body'));
  const zip = (await p.evaluate(async () => [...new Uint8Array(await (await fetch('/api/bundle.zip?main=m.tex')).arrayBuffer())]));
  fs.writeFileSync(path.join(S, 's.zip'), Buffer.from(zip));
  const listed = execFileSync('unzip', ['-Z1', path.join(S, 's.zip')], { encoding: 'utf8' });
  ok('with the .bbl and without the .bib', listed.includes('m.bbl') && listed.includes('sec/a.tex') && !listed.includes('r.bib'), listed);
  const inside = execFileSync('unzip', ['-p', path.join(S, 's.zip'), 'm.tex'], { encoding: 'utf8' });
  ok('and comments removed', !inside.includes('secret note'), inside);
  await closePanel();

  // XeLaTeX
  put('x.tex', '% !TEX program = xelatex\n\\documentclass{article}\n\\usepackage{fontspec}\n\\begin{document}\nHello.\n\\end{document}\n');
  await p.evaluate(() => dispatchEvent(new Event('focus')));
  await until(async () => (await text('#main')).includes('x.tex'), 5000);
  await p.select('#main', 'x.tex'); await sleep(500); await compile();
  ok('compiles with XeLaTeX', (await text('#save-state')).includes('with xelatex'), await text('#save-state'));
  await p.select('#main', 'm.tex'); await sleep(500);

  // What the agent is told
  put('m.tex', read('m.tex').replace('\\input{sec/a}', '\\input{sec/a}\n\\oopsy'));
  await sleep(2500); await compile();
  ok('errors offer a fix', await until(async () => !!(await p.$('.fix')), 10000));
  await p.click('#ask-page');
  await p.click('.fix');
  ok('the fix button asks the agent', await until(async () => fs.existsSync(env.FAKE_PROMPT) && read('../prompt.txt').includes('Fix this compile error'), 15000));
  const prompt = fs.readFileSync(env.FAKE_PROMPT, 'utf8');
  ok('with the errors, log, PDF and page picture', prompt.includes('Undefined control sequence') && /compile\.log/.test(prompt) && /paper\.pdf/.test(prompt) && /page-1\.png/.test(prompt), prompt);
  const png = prompt.match(/A picture of that page: (.+\.png)/)?.[1];
  ok('and the picture exists', png && fs.statSync(png).size > 1000, png);
  // Comments
  await until(async () => (await text('#ask-send')) === 'Send', 15000);
  await p.evaluate(() => [...document.querySelectorAll('#files a')].find((a) => a.title === 'sec/a.tex').click());
  await until(() => p.$eval('#tabs .on', (e) => e.title === 'sec/a.tex'), 5000);
  await until(async () => (await text('.cm-content')).includes('quagga'), 8000);
  await p.evaluate(() => {
    const line = [...document.querySelectorAll('.cm-line')].find((l) => l.textContent.includes('quagga')), r = document.createRange();
    r.selectNodeContents(line); document.querySelector('.cm-content').focus(); getSelection().removeAllRanges(); getSelection().addRange(r);
  });
  await sleep(200);
  await press('Comment', '.selbar');
  await p.type('#comment-text', 'Is it really a quagga?');
  await p.keyboard.press('Enter');
  const dir = path.join(C, '.texnook', 'comments');
  ok('adds a comment', await until(async () => fs.readdirSync(dir).length === 1 && (await text('#comment-list')).includes('really a quagga'), 5000), await text('#comment-list'));
  ok('and highlights the text', await until(async () => (await text('.cm-comment')).includes('quagga'), 5000));
  ok('comment files stay out of the file list', !(await text('#files')).includes('texnook'));
  await p.type('.thread textarea', 'Yes.'); await p.keyboard.press('Enter');
  ok('replies', await until(async () => fs.readdirSync(dir).length === 2 && (await text('.thread')).includes('Yes.'), 5000));
  await p.screenshot({ path: path.join(S, 'comments.png') });
  await press('Ask agent', '.thread');
  ok('sends a comment to the agent', await until(async () => read('../prompt.txt').includes('Is it really a quagga?'), 10000));
  await press('Resolve', '.thread');
  ok('resolving removes the highlight', await until(async () => !(await p.$('.cm-comment')), 5000));

  // Find papers, with the services replaced so the test stays offline.
  await p.setRequestInterception(true);
  const json = (r, body) => r.respond({ contentType: 'application/json', body: JSON.stringify(body) });
  p.on('request', (r) => {
    if (r.url().endsWith('/api/papers/search')) return json(r, { source: 'OpenAlex', results: [{ title: 'First paper', authors: ['A B'], year: 2020, venue: 'V', doi: '', cited: 3 }, { title: 'Second paper', authors: ['C D'], year: 2021, venue: '', doi: '', cited: 1 }] });
    r.continue();
  });
  await p.browserContext().overridePermissions(new URL(p.url()).origin, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  await tool('papers'); await panel('Search words');
  await p.type('#panel-body .search-row input', 'anything'); await p.keyboard.press('Enter');
  await panel('Second paper');
  for (const box of await p.$$('.paper input')) await box.click();
  await press('Copy BibTeX (2)', '#panel');
  await panel('Copied 2 entries');
  const clip = await p.evaluate(() => navigator.clipboard.readText());
  ok('copies the BibTeX of every ticked paper', clip.includes('@misc{b2020,') && clip.includes('@misc{d2021,'), clip);
  await press('Add 2 to .bib', '#panel');
  ok('and adds them to the .bib', await until(async () => read('r.bib').includes('@misc{d2021,') && read('r.bib').includes('knuth1984'), 10000), read('r.bib'));
  await closePanel();
  // Plot builder
  put('runs.csv', 'epoch,ours,base,err\n1,0.52,0.41,0.03\n2,0.68,0.55,0.02\n3,0.79,0.61,0.02\n4,0.85,0.66,0.01\n');
  await p.evaluate(() => dispatchEvent(new Event('focus')));
  await until(async () => (await text('#files')).includes('runs.csv'), 5000);
  await p.evaluate(() => [...document.querySelectorAll('#files a')].find((a) => a.title === 'm.tex').click());
  await until(() => p.$eval('#tabs .on', (e) => e.title === 'm.tex'), 5000);
  put('m.tex', read('m.tex').replace('\\oopsy\n', ''));
  await sleep(2500);
  await p.evaluate(() => { const l = [...document.querySelectorAll('.cm-line')].find((x) => x.textContent.startsWith('\\input{sec/a}')), r = document.createRange(); r.selectNodeContents(l); r.collapse(false); document.querySelector('.cm-content').focus(); getSelection().removeAllRanges(); getSelection().addRange(r); });
  await tool('plot'); await panel('Columns to plot');
  const named = async (label, value) => p.evaluate((l, v) => { const i = [...document.querySelectorAll('.plot-form label')].find((x) => x.firstChild.textContent === l).querySelector('input'); i.value = v; i.dispatchEvent(new Event('input')); }, label, value);
  await named('Name', 'runs'); await named('X label', 'Epoch'); await named('Y label', 'Accuracy'); await named('Caption', 'Accuracy by epoch.');
  await p.evaluate(() => {
    const rows = [...document.querySelectorAll('.y')];
    rows[1].querySelector('input[type=checkbox]').click();
    rows[0].querySelector('select').value = '3';
    for (const [i, n] of ['Ours', 'Baseline'].entries()) { const f = rows[i].querySelector('input:not([type])'); f.value = n; f.dispatchEvent(new Event('input', { bubbles: true })); }
  });
  ok('previews the plot', await until(async () => (await text('.plot-side [role=status]')) === 'Preview' && (await p.$eval('.plot-canvas', (c) => c.width > 300)), 90000), await text('.plot-side'));
  await sleep(2500);
  await p.screenshot({ path: path.join(S, 'plot.png') });
  await press('Save figure', '#panel');
  ok('saves the figure', await until(async () => fs.existsSync(path.join(C, 'figures', 'runs.tex')), 30000));
  ok('inserts it and loads pgfplots', await until(async () => read('m.tex').includes('\\input{figures/runs.tex}') && read('m.tex').includes('\\usepackage{pgfplots}'), 10000), read('m.tex'));
  await sleep(1000);
  ok('and the paper compiles', await until(async () => (await text('#save-state')).startsWith('Compiled in'), 60000), await text('#save-state'));
  await p.screenshot({ path: path.join(S, 'paper-with-plot.png') });
  await tool('plot'); await panel('Columns to plot');
  await p.select('.plot-form label select', '0');
  ok('opens a saved plot with its settings', await until(async () => p.$eval('.plot', () => [...document.querySelectorAll('.y input[type=checkbox]:checked')].length === 2), 10000));
  await closePanel();
  await p.screenshot({ path: path.join(S, 'tools.png') });

  // Fixing a reference, with the online check replaced so the test stays offline.
  p.removeAllListeners('request');
  p.on('request', (r) => {
    if (!r.url().endsWith('/api/refs/verify')) return r.continue();
    const { key } = JSON.parse(r.postData());
    json(r, key === 'knuth1984' ? { key, title: 'The TeXbook', status: 'differs', changes: [{ field: 'year', from: '1984', to: '1986' }] } : { key, status: 'ok' });
  });
  await tool('references'); await panel('against published records');
  await p.evaluate(() => [...document.querySelectorAll('#panel button')].find((x) => x.textContent.startsWith('Check ')).click());
  ok('reports what differs', await panel('Apply ticked', 10000), await text('#panel-body'));
  await p.screenshot({ path: path.join(S, 'refs.png') });
  await press('Apply ticked', '#panel');
  ok('and corrects the .bib', await until(async () => read('r.bib').includes('year={1986}'), 5000), read('r.bib'));
  p.on('dialog', (d) => d.accept());
  put('other.tex', '\\textcites{x}{unused}\n');
  await p.evaluate(() => dispatchEvent(new Event('focus')));
  await sleep(500);
  const remove = (key) => p.evaluate((k) => [...document.querySelectorAll('#panel .line')].find((l) => l.querySelector('b')?.textContent === k && l.textContent.includes('Remove')).querySelector('button:last-child').click(), key);
  await closePanel(); await tool('references'); await panel('never cited');
  await remove('unused');
  ok('keeps an entry that another file cites', await until(async () => (await text('#save-state')).includes('still used in other.tex'), 5000) && read('r.bib').includes('{unused,'), await text('#save-state'));
  await remove('d2021');
  ok('removes one nothing cites', await until(async () => !read('r.bib').includes('d2021') && read('r.bib').includes('knuth1984'), 8000), read('r.bib'));
  await closePanel();
  await p.click('#tab-comments');
  await p.keyboard.down('Meta'); await p.keyboard.down('Shift'); await p.keyboard.press('KeyF'); await p.keyboard.up('Shift'); await p.keyboard.up('Meta');
  ok('search all files works from the Comments tab', await until(() => p.evaluate(() => document.activeElement.id === 'search'), 3000));

  // Buttons on selected text
  await sleep(1500);
  await p.evaluate(() => { const l = [...document.querySelectorAll('.cm-line')].find((x) => x.textContent.includes('zebra')), r = document.createRange(); r.selectNodeContents(l); document.querySelector('.cm-content').focus(); getSelection().removeAllRanges(); getSelection().addRange(r); });
  ok('selecting text offers actions', await until(async () => (await text('.selbar')).includes('Comment') && (await text('.selbar')).includes('Ask agent'), 5000), await text('.selbar'));
  const look = await p.$eval('.selbar', (e) => getComputedStyle(e).backgroundColor);
  ok('which can be read', look === 'rgb(28, 39, 51)', look);
  await p.screenshot({ path: path.join(S, 'selection.png') });
  await press('Comment', '.selbar');
  ok('Comment opens the left bar on that text', await until(async () => p.$eval('#side', (e) => e.classList.contains('comments')), 3000) && (await text('#comment-on')).includes('zebra'), await text('#comment-on'));
  await p.click('#tab-files');
  await until(async () => !!(await p.$('.view .textLayer span')), 10000);
  const box = await p.evaluate(() => { const s = [...document.querySelectorAll('.view .textLayer span')].find((x) => x.textContent.includes('zebra')); const r = s.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; });
  await p.mouse.move(box.x + 1, box.y); await p.mouse.down(); await p.mouse.move(box.x + box.w - 2, box.y, { steps: 6 }); await p.mouse.up();
  ok('selecting in the PDF offers actions', await until(async () => (await text('.selbar.floating')).includes('Go to source'), 5000), await text('#pdf-pane'));
  await p.screenshot({ path: path.join(S, 'pdf-selection.png') });
  await p.evaluate(() => [...document.querySelectorAll('.selbar.floating button')].find((b) => b.textContent === 'Comment').click());
  ok('and comments on the source line', await until(async () => (await text('#comment-on')).includes('zebra'), 5000), await text('#comment-on'));
  await p.click('#tools summary');
  await p.screenshot({ path: path.join(S, 'menu.png') });
} catch (e) { failed++; console.log('THREW', e); } finally { await b.close(); srv.kill(); }
process.exitCode = failed ? 1 : 0;
