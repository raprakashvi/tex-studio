import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseBib, parseLabels } from '../project.mjs';
import { createSync } from '../sync.mjs';

test('parseBib handles nested braces, quotes and accents', () => {
  const b = parseBib('@article{a1,\n title={The {OCT} of {\\"o}},\n author={M{\\"u}ller, Jan and Fan, Y. and Xu, L.}, year=2024 }\n@string{x="y"}\n@misc{b:2, title = "Quoted {T}itle", author="Ann Lee", year="2020"}');
  assert.deepEqual(b.map((e) => [e.key, e.title, e.author, e.year]), [['a1', 'The OCT of o', 'Muller et al.', '2024'], ['b:2', 'Quoted Title', 'Lee', '2020']]);
});
test('parseBib keeps TeX logos in titles', () => {
  assert.equal(parseBib('@book{k, title={The {\\TeX}book}}')[0].title, 'The TeXbook');
});
test('parseLabels skips comments and adds context', () => {
  assert.deepEqual(parseLabels('\\section{Intro}\n\\label{sec:i}\n% \\label{no}', 'm.tex'), [{ label: 'sec:i', file: 'm.tex', line: 2, near: 'Intro' }]);
});

test('sync commits, merges, pushes, and backs out of conflicts', async () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-sync-'));
  const [hub, a, b] = ['hub.git', 'a', 'b'].map((d) => path.join(top, d));
  const git = (cwd, ...x) => execFileSync('git', x, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(top, 'init', '-q', '--bare', '-b', 'main', hub);
  for (const d of [a, b]) { git(top, 'clone', '-q', hub, d); git(d, 'checkout', '-q', '-B', 'main'); git(d, 'config', 'user.name', 't'); git(d, 'config', 'user.email', 't@t'); }
  const put = (d, f, s) => fs.writeFileSync(path.join(d, f), s), read = (d, f) => fs.readFileSync(path.join(d, f), 'utf8');
  put(a, 'm.tex', '1\n2\n3\n4\n5\n'); git(a, 'add', '.'); git(a, 'commit', '-qm', 'x'); git(a, 'push', '-qu', 'origin', 'main');
  git(b, 'fetch', '-q'); git(b, 'reset', '-q', '--hard', 'origin/main'); git(b, 'branch', '-u', 'origin/main');
  const A = createSync(a), B = createSync(b);

  put(a, 'm.tex', 'A\n2\n3\n4\n5\n'); put(a, 'skip me.tex', 'private');
  assert.deepEqual(await A.sync({ message: 'top', paths: ['m.tex'] }), { ok: true, pulled: 0, pushed: 1 });
  assert.deepEqual((await A.status()).files, [{ path: 'skip me.tex', kind: 'new' }], 'unticked file stays out');

  put(b, 'm.tex', '1\n2\n3\n4\nB\n');
  const r = await B.sync({ message: 'end', paths: ['m.tex'] });
  assert.equal(r.pulled, 1); assert.equal(read(b, 'm.tex'), 'A\n2\n3\n4\nB\n');

  put(a, 'm.tex', 'A\n2\n3\n4\nCLASH\n');
  await assert.rejects(A.sync({ message: 'clash', paths: ['m.tex'] }), /Nothing was pushed.*m\.tex/s);
  assert.equal(read(a, 'm.tex'), 'A\n2\n3\n4\nCLASH\n', 'my text is untouched');
  assert.equal(read(a, 'skip me.tex'), 'private'); assert.equal((await A.status()).busy, false);
  fs.mkdirSync(path.join(b, 'sub')); put(b, 'sub/x.tex', 'x'); put(b, 'top.tex', 't');
  const sub = createSync(path.join(b, 'sub'));
  assert.deepEqual((await sub.status()).files, [{ path: 'x.tex', kind: 'new' }], 'a subfolder project lists only its own files');
  assert.equal((await sub.sync({ message: 'sub', paths: ['x.tex'] })).pushed, 1);
  await assert.rejects(A.sync({ message: ' ', paths: ['skip me.tex'] }), /message/);
});
