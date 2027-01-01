import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseTable, cleanCopy, createPlots } from '../plots.mjs';

test('parseTable reads quoted, tabbed and semicolon data', () => {
  const t = parseTable('name;score\n"a; b";1.5\nc;-2e3\n');
  assert.deepEqual([t.columns, t.rows, t.numeric], [['name', 'score'], [['a; b', '1.5'], ['c', '-2e3']], [false, true]]);
  assert.equal(parseTable('x\ty\n1\t2').sep, '\t');
  assert.throws(() => parseTable('only a header'), /header row/);
  assert.equal(cleanCopy('x,y\n1,2\n', parseTable('x,y\n1,2\n')), null);
  const messy = 'model,acc_%\n"big, new",50\n';
  assert.equal(cleanCopy(messy, parseTable(messy)), 'c0,c1\n{big, new},50\n');
});

test('every kind of plot compiles, saves, and can be opened again', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tn-plot-'))), cache = `${root}-cache`;
  const put = (f, s) => fs.writeFileSync(path.join(root, f), s);
  put('m.tex', '\\documentclass{article}\n\\begin{document}\nx\n\\end{document}\n');
  put('r.csv', 'epoch,acc,err,loss\n1,0.5,0.1,10\n2,0.7,0.05,1\n3,0.8,0.02,0.1\n');
  fs.mkdirSync(path.join(root, 'figures')); put('figures/mine.tex', 'hand made');
  const plots = createPlots({ root, cache, write: async (f, s) => fs.writeFileSync(f, s), history: { record() {} } });
  const base = { main: 'm.tex', name: 'acc', file: 'r.csv' };
  const spec = { type: 'line', x: 0, ys: [{ col: 1, err: 2, label: 'ours' }], xlabel: 'Epoch', ylabel: '$\\alpha$', grid: true };
  await plots.preview({ ...base, spec });
  await plots.preview({ ...base, spec: { ...spec, type: 'scatter', logy: true, ys: [{ col: 3, err: null, label: '' }] } });
  await plots.preview({ ...base, spec: { ...spec, type: 'bar', ys: [{ col: 1, err: 2, label: 'a' }, { col: 3, err: null, label: 'b' }] } });
  await plots.preview({ ...base, spec: { ...spec, type: 'bar', logy: true, ys: [{ col: 3, err: null, label: '' }] } });
  await plots.preview({ main: 'm.tex', name: 'names', data: 'model,score\n"A_1, big",3\nB & C,4\n', spec: { type: 'bar', x: 0, ys: [{ col: 1, err: null, label: '' }] } });
  assert.equal(fs.existsSync(path.join(root, 'data')), false, 'a preview writes nothing into the project');
  await assert.rejects(plots.preview({ ...base, spec: { ...spec, xlabel: '$unclosed' } }), /could not draw/);

  const saved = await plots.save({ ...base, spec, addPackage: true });
  assert.equal(saved.path, 'figures/acc.tex');
  assert.match(fs.readFileSync(path.join(root, 'm.tex'), 'utf8'), /\\usepackage\{pgfplots\}\n\\pgfplotsset\{compat=newest\}\n\\begin\{document\}/);
  const files = [{ path: 'figures/acc.tex' }, { path: 'figures/mine.tex' }];
  assert.deepEqual((await plots.list('m.tex', files)).map((p) => [p.name, p.file, p.edited]), [['acc', 'r.csv', false]]);
  await assert.rejects(plots.save({ ...base, spec }), /already exists/);
  await assert.rejects(plots.save({ ...base, name: 'mine', spec, replace: true }), /not made here/);
  await assert.rejects(plots.save({ ...base, name: '../x', spec }), /short name/);
  await assert.rejects(plots.preview({ ...base, file: '../secret.csv', spec }), /outside/);
});
