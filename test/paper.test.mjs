import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectEngine, stripComments, parseTexcount, fetchBib, latexmk, texEnv, bundle, wordCount } from '../paper.mjs';
import { createHistory, createFiles } from '../files.mjs';
import { safePath } from '../lib.mjs';

test('detectEngine follows the magic line, then the packages', () => {
  assert.equal(detectEngine('\\documentclass{article}'), 'pdflatex');
  assert.equal(detectEngine('% !TEX program = lualatex\n\\usepackage{fontspec}'), 'lualatex');
  assert.equal(detectEngine('\\usepackage[no-math]{fontspec}\n\\begin{document}'), 'xelatex');
  assert.equal(detectEngine('% \\usepackage{fontspec}\n\\begin{document}\n\\verb|\\usepackage{fontspec}|'), 'pdflatex');
});
test('stripComments keeps percent signs that are text', () => {
  const kept = '50\\% \\url{http://a.b/%20} \\verb|%| end';
  assert.equal(stripComments(`% gone\n${kept} % note\nword%\n\n\\\\% after a line break`), `${kept} %\nword%\n\n\\\\%`);
  const v = '\\begin{verbatim}\n% stays\n\\end{verbatim}';
  assert.equal(stripComments(v), v);
});
test('parseTexcount reads sections and totals', () => {
  const r = parseTexcount('File: m.tex\nWords in text: 3\nWords in headers: 1\nWords outside text (captions, etc.): 2\nSubcounts:\n  text+headers+captions (#headers)\n  3+1+2 (1/0/0/0) Section: Intro\n');
  assert.deepEqual(r.sections, [{ file: 'm.tex', level: 'section', title: 'Intro', text: 3, headers: 1, captions: 2 }]);
  assert.deepEqual(r.total, { text: 3, headers: 1, captions: 2 });
  const two = parseTexcount('File: ./m.tex\nWords in text: 5\n\nIncluded file: ./b.tex\nWords in text: 3\n\nSum of files: ./m.tex\nWords in text: 8\nSubcounts:\n  5+1+0 (1/0/0/0) File: ./m.tex\n');
  assert.deepEqual(two.sections.map((s) => [s.title, s.text]), [['m.tex', 5], ['b.tex', 3]]);
  assert.equal(two.total.text, 8);
});
test('fetchBib asks doi.org and picks an unused key', async () => {
  let asked;
  const get = async (url) => { asked = url; return { ok: true, text: async () => ' @article{LeCun_2015, title={Deep learning}, author={LeCun, Yann}, year={2015} }' }; };
  const r = await fetchBib('arXiv:1706.03762', new Set(['lecun2015']), get);
  assert.equal(asked, 'https://doi.org/10.48550/arXiv.1706.03762');
  assert.equal(r.key, 'lecun2015a');
  assert.match(r.bib, /^@article\{lecun2015a,\n {2}title=/);
  await assert.rejects(fetchBib('http://evil.example/x', new Set(), get), /Enter a DOI/);
});
test('history skips repeats and quick saves; files stay inside the project', async () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'tn-files-')), made = path.join(top, 'p');
  fs.mkdirSync(made);
  const root = fs.realpathSync(made); // macOS reaches its temp folder through a link
  let t = 1000;
  const history = createHistory(path.join(top, 'history'), () => t);
  history.record('a.tex', '1', 'open'); history.record('a.tex', '1', 'agent'); history.record('a.tex', '2', 'save');
  t += 3 * 60e3; history.record('a.tex', '3', 'save');
  assert.deepEqual(history.list('a.tex').map((v) => history.get('a.tex', v.id)), ['3', '1']);
  assert.throws(() => history.get('a.tex', '../../p'), /no longer exists/);

  const files = createFiles({ resolve: (r) => safePath(root, r), trash: path.join(top, 'removed'), history });
  const data = Buffer.from('x').toString('base64');
  assert.equal((await files.upload({ path: 'f.png', data })).path, 'f.png');
  assert.equal((await files.upload({ path: 'f.png', data })).path, 'f-2.png', 'never replaces a file');
  await assert.rejects(files.upload({ path: '../out.png', data }), /outside/);
  await assert.rejects(files.upload({ path: '.GIT/x.tex', data }), /off limits/);
  await assert.rejects(files.upload({ path: 'run.sh', data }), /cannot be added/);
  await assert.rejects(files.rename({ path: 'f.png', to: 'f-2.png' }), /already exists/);
  await files.remove({ path: 'f.png' });
  const [gone] = await files.removed();
  assert.equal(gone.path, 'f.png');
  await files.restore({ id: gone.id });
  assert.ok(fs.existsSync(path.join(root, 'f.png')));
});
test('a bundle is only called good if its citations still resolve', async () => {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tn-zip-'))), root = path.join(top, 'p'), build = path.join(top, 'b');
  fs.mkdirSync(root); fs.mkdirSync(build);
  fs.writeFileSync(path.join(root, 'm.tex'), '\\documentclass{article}\n\\begin{document}\nSee \\cite{k}.\n\\bibliographystyle{plain}\n\\bibliography{r}\n\\end{document}\n');
  fs.writeFileSync(path.join(root, 'r.bib'), '@book{k, title={T}, author={A, B}, publisher={P}, year=2000}\n');
  assert.equal((await latexmk({ cwd: root, file: './m.tex', outdir: build, env: texEnv(root, 'm.tex') })).code, 0);
  assert.equal((await bundle(root, 'm.tex', build, path.join(top, 'good'))).builds, true);
  fs.writeFileSync(path.join(build, 'm.bbl'), '\\begin{thebibliography}{1}\\end{thebibliography}\n');
  assert.equal((await bundle(root, 'm.tex', build, path.join(top, 'bad'))).builds, false);
});

test('each heading counts everything under it, across \\input files', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tn-words-')));
  fs.writeFileSync(path.join(root, 'm.tex'), '\\documentclass{article}\n\\begin{document}\n\\section*{Results}\\label{r}\n\\input{b}\n\\section{End}\\label{e}\nlast.\n\\end{document}\n');
  fs.writeFileSync(path.join(root, 'b.tex'), '\\subsection{One} \\label{one}\nd e f g\n\\subsection{Two}\nh i\n');
  const r = await wordCount(root, 'm.tex');
  assert.deepEqual(r.sections.map((s) => [s.title, s.text]), [['Results', 6], ['One', 4], ['Two', 2], ['End', 1]]);
  assert.equal(r.total.text, 7);
});
