// One-command install: npm run setup
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dirs = (process.env.PATH ?? '').split(':');
const has = (c) => dirs.some((d) => d && !d.includes('node_modules') && fs.existsSync(path.join(d, c)));
if (+process.versions.node.split('.')[0] < 18) { console.error('TeX Studio needs Node 18 or newer.'); process.exit(1); }

execSync('npm install --omit=dev --no-fund', { cwd: here, stdio: 'inherit' });
execSync('node build.mjs', { cwd: here, stdio: 'inherit' });

const bin = path.join(os.homedir(), '.local', 'bin'), link = path.join(bin, 'tex-studio'), target = path.join(here, 'bin', 'tex-studio.mjs');
fs.mkdirSync(bin, { recursive: true });
let linked = true;
try { fs.symlinkSync(target, link); } catch {
  linked = fs.existsSync(link) && fs.realpathSync(link) === fs.realpathSync(target);
}

const line = (ok, name, note) => console.log(`  ${ok ? '✓' : '–'} ${name}${ok ? '' : `  ${note}`}`);
console.log('\nFound on this computer:');
line(has('latexmk') && has('synctex'), 'LaTeX', 'needed: install TeX Live or MacTeX');
line(has('claude'), 'Claude Code', 'optional, for the agent panel');
line(has('codex'), 'Codex', 'optional, for the agent panel');
line(has('gs') && has('convert') && has('pdfinfo'), 'Draft figure tools', 'optional: Ghostscript, ImageMagick, Poppler');
if (!linked) console.log(`\n${link} already exists and points elsewhere, so it was left alone. Start the app with:\n\n  node ${target} example\n`);
else if (!dirs.includes(bin)) console.log(`\nInstalled. Add ${bin} to your PATH, or start it with:\n\n  ${link} example\n`);
else console.log('\nReady. Try the sample paper:\n\n  tex-studio example\n');
