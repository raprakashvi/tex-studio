import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safePath, parseLog } from '../lib.mjs';

test('safePath keeps requests inside the project', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ts-')));
  fs.symlinkSync('/etc', path.join(root, 'link'));
  assert.equal(safePath(root, 'a/b.tex'), path.join(root, 'a/b.tex'));
  for (const bad of ['../x', '/etc/passwd', '.git/config', 'a/../.git/hooks/x', 'link/passwd', '', '.', null]) assert.throws(() => safePath(root, bad), undefined, String(bad));
  fs.rmSync(root, { recursive: true });
});

test('parseLog names the package for errors outside the project', () => {
  assert.deepEqual(parseLog('/usr/share/x/enumitem.sty:139: LaTeX Error: Bad.', '/r'), [{ level: 'error', file: null, line: null, message: 'LaTeX Error: Bad. (in enumitem.sty)' }]);
});

test('parseLog finds errors, warnings and their files', () => {
  const log = ['(./main.tex (./sec/a.tex', './sec/a.tex:12: Undefined control sequence.', 'l.12 \\foo', "LaTeX Warning: Citation `x' on page 1 undefined on input line 9.", ')', 'Overfull \\hbox (3.0pt too wide) in paragraph at lines 20--22', ')'].join('\n');
  const p = parseLog(log, '/r');
  assert.deepEqual(p.map((x) => [x.level, x.file, x.line]), [['error', 'sec/a.tex', 12], ['warning', 'sec/a.tex', 9], ['box', 'main.tex', 20]]);
});
