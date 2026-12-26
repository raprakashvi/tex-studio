#!/usr/bin/env node
// Usage: tex-studio [project-folder] | tex-studio stop
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server.mjs');
const CONF = process.env.TEX_STUDIO_CONFIG ?? path.join(os.homedir(), '.config', 'tex-studio');
const FIRST = +(process.env.TEX_STUDIO_PORT ?? 4380);
const ports = Array.from({ length: 10 }, (_, i) => FIRST + i);
const LAST = path.join(CONF, 'last-project');
const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
const token = () => read(path.join(CONF, 'token'));
const cookie = (port) => ({ cookie: `texstudio_${port}=${token()}` });

/** 'free', 'other', or the project folder a running tex-studio has open. */
async function probe(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/ping`, { headers: cookie(port), signal: AbortSignal.timeout(2000) });
    const d = await r.json().catch(() => ({}));
    return d.app === 'tex-studio' ? { root: d.root } : 'other';
  } catch (e) { return e.cause?.code === 'ECONNREFUSED' ? 'free' : 'other'; }
}

function project(arg) {
  if (arg) return fs.realpathSync(arg);
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (execFileSync('git', ['ls-files', '*.tex'], { cwd: top, encoding: 'utf8' }).trim()) return fs.realpathSync(top);
  } catch {}
  const last = read(LAST);
  if (last && fs.existsSync(last)) return last;
  console.error('Which paper? Run: tex-studio /path/to/paper-folder'); process.exit(1);
}

if (process.argv[2] === 'stop') {
  let n = 0;
  for (const port of ports) if ((await probe(port)).root) {
    await fetch(`http://127.0.0.1:${port}/api/quit`, { method: 'POST', headers: { ...cookie(port), origin: `http://127.0.0.1:${port}` }, body: '{}' }); n++;
  }
  console.log(n ? 'TeX Studio stopped.' : 'TeX Studio was not running.');
  process.exit(0);
}

let root;
try { root = project(process.argv[2]); } catch { console.error(`Folder not found: ${process.argv[2]}`); process.exit(1); }
let port, free;
for (const p of ports) {
  const s = await probe(p);
  if (s.root === root) { port = p; break; }
  if (s === 'free') free ??= p;
}
if (!port) {
  if (!free) { console.error('No free port. Try: tex-studio stop'); process.exit(1); }
  fs.mkdirSync(CONF, { recursive: true, mode: 0o700 });
  const logFile = path.join(CONF, 'server.log'), log = fs.openSync(logFile, 'w', 0o600);
  // Runs in the background, so closing the terminal does not close the editor.
  spawn('node', [SERVER, root, '--port', String(free)], { detached: true, stdio: ['ignore', log, log], cwd: os.homedir() }).unref();
  for (let i = 0; i < 50 && !port; i++) { await new Promise((r) => setTimeout(r, 100)); if ((await probe(free)).root === root) port = free; }
  if (!port) { console.error(`Could not start:\n${read(logFile)}`); process.exit(1); }
}
fs.writeFileSync(LAST, root);
const url = `http://localhost:${port}/?token=${token()}`;
console.log(`\nTeX Studio is running for ${path.basename(root)}\n\nOpen this link:\n\n  ${url}\n\nTo stop it: tex-studio stop\n`);
// Cursor and VS Code set BROWSER, which works even over SSH. Otherwise use the desktop's own opener.
const opener = process.env.BROWSER || (process.env.SSH_CONNECTION ? '' : process.platform === 'darwin' ? 'open' : process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? 'xdg-open' : '');
if (opener && !process.env.TEX_STUDIO_NO_OPEN) spawn(opener, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
