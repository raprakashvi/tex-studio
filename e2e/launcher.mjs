// Test for the tex-studio command:  node e2e/launcher.mjs <new-work-dir>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'tex-studio.mjs');
const S = process.argv[2], A = path.join(S, 'paper a'), B = path.join(S, 'b');
for (const d of [A, B]) {
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'm.tex'), '\\documentclass{article}\n');
  execFileSync('git', ['init', '-q'], { cwd: d });
  execFileSync('git', ['add', 'm.tex'], { cwd: d });
}
const env = { ...process.env, TEX_STUDIO_CONFIG: path.join(S, 'conf'), TEX_STUDIO_CACHE: path.join(S, 'cache'), TEX_STUDIO_PORT: '4400', TEX_STUDIO_NO_OPEN: '1' };
const run = (cwd, ...args) => { const r = spawnSync(process.execPath, [bin, ...args], { cwd, env, encoding: 'utf8' }); return r.stdout + r.stderr; };
let failed = 0;
const ok = (n, v, x) => { if (!v) failed++; console.log(v ? 'PASS' : 'FAIL', n, v ? '' : x); };

let o = run(S);
ok('asks for a folder the first time', o.includes('Which paper?'), o);
o = run(A);
const url = o.match(/http\S+/)?.[0];
ok('starts and prints a link', o.includes('paper a') && !!url, o);
ok('link signs in', (await fetch(url, { redirect: 'manual' })).status === 302);
ok('second run reuses it', run(A).includes(url));
o = run(B);
ok('another paper gets its own port', o.includes('localhost:4401'), o);
ok('elsewhere, opens the last paper', run(S).includes('for b\n'));
ok('explicit folder works', run(S, A).includes(url));
ok('missing folder is explained', run(S, path.join(S, 'nope')).includes('Folder not found'));
ok('stops', run(S, 'stop').includes('stopped'));
await new Promise((r) => setTimeout(r, 400));
ok('is really stopped', run(S, 'stop').includes('was not running'));
process.exitCode = failed ? 1 : 0;
