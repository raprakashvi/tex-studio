#!/usr/bin/env node
// texnook: local LaTeX editor. Usage: node server.mjs [project-dir] [--port 4380]
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { index } from './project.mjs';
import { createSync } from './sync.mjs';
import * as drafts from './draft.mjs';
import { createAgent } from './agent.mjs';
import { safePath, parseLog, parseSynctex, TEXT_EXT, IMAGE_EXT } from './lib.mjs';

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const pi = args.indexOf('--port');
const PORT = pi >= 0 ? +args.splice(pi, 2)[1] : 4380;
const ROOT = fs.realpathSync(args[0] ?? '.');
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Build products live outside the project so the repo stays clean.
const CACHE = path.join(process.env.TEXNOOK_CACHE ?? path.join(os.homedir(), '.cache', 'texnook'), hash(ROOT).slice(0, 12));
fs.mkdirSync(CACHE, { recursive: true, mode: 0o700 });

const CONF = process.env.TEXNOOK_CONFIG ?? path.join(os.homedir(), '.config', 'texnook');
fs.mkdirSync(CONF, { recursive: true, mode: 0o700 });
const TOKEN_FILE = path.join(CONF, 'token');
if (!fs.existsSync(TOKEN_FILE)) fs.writeFileSync(TOKEN_FILE, crypto.randomBytes(24).toString('hex'), { mode: 0o600 });
const TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
const COOKIE = `texnook_${PORT}`;
const same = (a) => typeof a === 'string' && crypto.timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(TOKEN)));

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.pdf': 'application/pdf', '.bcmap': 'application/octet-stream', '.map': 'application/json' };

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const json = (res, body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const resolve = (rel) => { try { return safePath(ROOT, rel); } catch (e) { throw new HttpError(400, e.message); } };

async function body(req) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > 20e6) throw new HttpError(413, 'Too large'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Bad JSON'); }
}

async function sendFile(req, res, file, headers = {}) {
  let st; try { st = await fsp.stat(file); } catch { throw new HttpError(404, 'Not found'); }
  if (!st.isFile()) throw new HttpError(404, 'Not found');
  const h = { 'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-cache', ...headers };
  const m = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  let start = 0, end = st.size - 1, status = 200;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], end); } else start = Math.max(0, st.size - +m[2]);
    if (start > end) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
    status = 206; h['content-range'] = `bytes ${start}-${end}/${st.size}`;
  }
  h['content-length'] = st.size ? end - start + 1 : 0;
  res.writeHead(status, h);
  if (!st.size || req.method === 'HEAD') return res.end();
  fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
}

async function tree() {
  let files;
  try {
    const { stdout } = await run('git', ['ls-files', '-z', '-co', '--exclude-standard'], { cwd: ROOT, maxBuffer: 64e6 });
    files = [...new Set(stdout.split('\0').filter(Boolean))].filter((f) => fs.existsSync(path.join(ROOT, f)));
  } catch {
    files = [];
    const walk = async (d) => {
      for (const e of await fsp.readdir(d, { withFileTypes: true })) {
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) await walk(p); else if (e.isFile()) files.push(path.relative(ROOT, p));
      }
    };
    await walk(ROOT);
  }
  const out = [];
  for (const f of files.sort()) {
    const ext = path.extname(f).toLowerCase();
    const kind = TEXT_EXT.has(ext) ? 'text' : IMAGE_EXT.has(ext) ? 'image' : null;
    if (!kind) continue;
    let main = false;
    if (ext === '.tex') main = /^[^%\n]*\\documentclass/m.test(await fsp.readFile(path.join(ROOT, f), 'utf8').catch(() => ''));
    const edited = main ? (await fsp.stat(path.join(ROOT, f)).catch(() => null))?.mtimeMs ?? 0 : undefined;
    out.push({ path: f, kind, main, edited });
  }
  return out;
}

const buildDir = (main) => path.join(CACHE, hash(main).slice(0, 12));
const snapshot = (main, id) => {
  if (!/^\d+$/.test(id ?? '')) throw new HttpError(400, 'Bad build id');
  return path.join(buildDir(main), 'view', `${id}.pdf`);
};
const latest = (main) => {
  try { return fs.readdirSync(path.join(buildDir(main), 'view')).filter((f) => f.endsWith('.pdf')).map((f) => parseInt(f)).sort((a, b) => b - a)[0] ?? null; } catch { return null; }
};

// latexmk ends with a summary naming the tool that failed, such as bibtex.
const failure = (tail) => tail.match(/Collected error summary[^\n]*\n\s*([^\n]+)/)?.[1] ?? 'latexmk failed. See the raw log.';

const jobs = new Map(); // main -> child process
const shownDraft = new Map(); // main -> whether the last PDF shown used draft figures
async function compile(main, draft) {
  if (!resolve(main).endsWith('.tex')) throw new HttpError(400, 'Not a .tex file');
  if (jobs.has(main)) throw new HttpError(409, 'Already compiling');
  jobs.set(main, null);
  try {
    const top = buildDir(main), view = path.join(top, 'view'), dir = draft ? path.join(top, 'draft') : top;
    await fsp.mkdir(dir, { recursive: true });
    await fsp.mkdir(view, { recursive: true });
    const base = path.join(dir, path.basename(main, '.tex'));
    const before = (await fsp.stat(base + '.pdf').catch(() => null))?.mtimeMs;
    const t0 = Date.now();
    const small = path.join(CACHE, 'figures'), fls = path.basename(main, '.tex') + '.fls';
    if (draft) await drafts.prepare(ROOT, small, [path.join(top, fls), path.join(dir, fls)]);
    // Look in the project root first, then next to the main file.
    const mainDir = path.dirname(path.join(ROOT, main));
    const search = (first, old) => [...first, '.', ROOT, mainDir, old ?? ''].join(':') + (old && !old.endsWith(':') ? ':' : '');
    const smallDirs = draft ? [small, path.join(small, path.dirname(main))] : [];
    const env = { ...process.env, max_print_line: '10000', TEXINPUTS: search(smallDirs, process.env.TEXINPUTS), BIBINPUTS: search([], process.env.BIBINPUTS), BSTINPUTS: search([], process.env.BSTINPUTS) };
    const { code, tail, killed } = await new Promise((done) => {
      const p = spawn('latexmk', ['-pdf', '-synctex=1', '-interaction=nonstopmode', '-file-line-error', `-outdir=${dir}`, './' + main],
        { cwd: ROOT, detached: true, env });
      jobs.set(main, p);
      let tail = '', killed = false;
      const add = (d) => { tail = (tail + d).slice(-20000); };
      p.stdout.on('data', add); p.stderr.on('data', add);
      const timer = setTimeout(() => { killed = true; try { process.kill(-p.pid, 'SIGKILL'); } catch {} }, 240000);
      p.on('error', (e) => { clearTimeout(timer); done({ code: -1, tail: e.message, killed }); });
      p.on('close', (code, sig) => { clearTimeout(timer); done({ code, tail, killed: killed || !!sig }); });
    });
    const log = await fsp.readFile(base + '.log', 'latin1').then((s) => Buffer.from(s, 'latin1').toString('utf8')).catch(() => '');
    const problems = killed ? [] : parseLog(log, ROOT);
    if (code !== 0 && !problems.some((p) => p.level === 'error')) {
      problems.unshift({ level: 'error', file: null, line: null, message: killed ? 'Compile was stopped' : failure(tail) });
    }
    // Copy PDF and SyncTeX together, so the viewer never reads a half-written file.
    const st = await fsp.stat(base + '.pdf').catch(() => null);
    let id = latest(main);
    const fresh = !killed && /^Output written on/m.test(log); // the PDF matches the current source, even if there were errors
    if (st && !killed && (st.mtimeMs !== before || id === null || shownDraft.get(main) !== draft)) {
      id = Date.now();
      shownDraft.set(main, draft);
      await fsp.copyFile(base + '.synctex.gz', path.join(view, `${id}.synctex.gz`)).catch(() => {});
      await fsp.copyFile(base + '.pdf', path.join(view, `${id}.pdf`));
      const old = [...new Set((await fsp.readdir(view)).map((f) => parseInt(f)))].sort((a, b) => b - a).slice(3);
      for (const o of old) for (const x of ['.pdf', '.synctex.gz']) await fsp.rm(path.join(view, o + x), { force: true });
    }
    return { ok: code === 0, id, fresh, ms: Date.now() - t0, problems, log: `${code === 0 ? '' : tail + '\n\n--- LaTeX log ---\n'}${log.slice(-400000)}` };
  } finally { jobs.delete(main); }
}

/** Replace a file in one step, so nothing ever reads a half-written version. */
async function write(file, content) {
  const target = await fsp.realpath(file).catch(() => file);
  const mode = await fsp.stat(target).then((s) => s.mode, () => 0o664);
  const tmp = `${target}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, content, { mode });
  await fsp.rename(tmp, target);
}
const syncer = createSync(ROOT);
const agent = createAgent({ root: ROOT, cache: CACHE, tree, write, resolve });

const api = {
  'GET /api/ping': async () => ({ app: 'texnook', root: ROOT }),
  'POST /api/quit': async () => { setTimeout(quit, 100); return { ok: true }; },
  'GET /api/index': async (q) => { resolve(q.get('main')); return index(ROOT, q.get('main'), await tree()); },
  'GET /api/sync': () => syncer.status(),
  'POST /api/sync': (_, b) => { if (agent.view().running) throw new HttpError(409, 'Wait for the agent to finish'); return syncer.sync(b); },
  'GET /api/agent': async () => agent.view(),
  'POST /api/agent': (_, b) => agent.start(b),
  'POST /api/agent/stop': async () => agent.stop(),
  'POST /api/agent/decide': (_, b) => agent.decide(b),
  'POST /api/agent/reset': async () => agent.reset(),
  'GET /api/project': async () => ({ name: path.basename(ROOT), root: ROOT, files: await tree(), draft: drafts.available() }),
  'GET /api/file': async (q) => {
    const buf = await fsp.readFile(resolve(q.get('path'))).catch(() => { throw new HttpError(404, 'File not found'); });
    let content;
    // Refuse other encodings: saving them back as UTF-8 would corrupt them.
    try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf); } catch { throw new HttpError(415, 'This file is not UTF-8, so it cannot be edited here safely'); }
    return { content, version: hash(content) };
  },
  'GET /api/version': async (q) => ({ version: await fsp.readFile(resolve(q.get('path')), 'utf8').then(hash, () => null) }),
  // `version` is what the editor last saw; null means "create a new file".
  'PUT /api/file': async (_, b) => {
    const file = resolve(b.path);
    if (typeof b.content !== 'string') throw new HttpError(400, 'No content');
    if (!TEXT_EXT.has(path.extname(file).toLowerCase())) throw new HttpError(400, 'Not an editable file type');
    const cur = await fsp.readFile(file, 'utf8').catch(() => null);
    if ((cur === null ? null : hash(cur)) !== b.version) throw new HttpError(409, cur === null ? 'File was deleted on disk' : 'File changed on disk');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await write(file, b.content);
    agent.userEdit(path.relative(ROOT, file), cur, b.content);
    return { version: hash(b.content) };
  },
  'POST /api/compile': (_, b) => compile(b.main, b.draft === true),
  'POST /api/stop': async (_, b) => {
    const p = jobs.get(b.main);
    if (p) try { process.kill(-p.pid, 'SIGTERM'); } catch {}
    return { ok: true };
  },
  'GET /api/latest': async (q) => { resolve(q.get('main')); return { id: latest(q.get('main')) }; },
  'GET /api/synctex/view': async (q) => {
    const src = resolve(q.get('path'));
    const { stdout } = await run('synctex', ['view', '-i', `${+q.get('line')}:1:${src}`, '-o', snapshot(q.get('main'), q.get('id'))]);
    const r = parseSynctex(stdout);
    if (!r.page) throw new HttpError(404, 'This line has no position in the PDF');
    return r;
  },
  'GET /api/synctex/edit': async (q) => {
    const { stdout } = await run('synctex', ['edit', '-o', `${+q.get('page')}:${+q.get('x')}:${+q.get('y')}:${snapshot(q.get('main'), q.get('id'))}`]);
    const r = parseSynctex(stdout);
    const rel = r.input && path.relative(ROOT, path.resolve(ROOT, r.input));
    if (!rel || rel.startsWith('..')) throw new HttpError(404, 'No source found for this spot');
    return { path: rel, line: r.line };
  },
};

const server = http.createServer(async (req, res) => {
  try {
    // Only answer as localhost: blocks other web pages from reaching us through DNS tricks.
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) throw new HttpError(403, 'Use localhost');
    const url = new URL(req.url, `http://${req.headers.host}`);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    if (url.pathname === '/' && url.searchParams.has('token')) {
      if (!same(url.searchParams.get('token'))) throw new HttpError(403, 'Wrong token');
      res.writeHead(302, { location: '/', 'set-cookie': `${COOKIE}=${TOKEN}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` });
      return res.end();
    }
    const cookie = req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
    if (!same(cookie) && url.pathname === '/') {
      res.writeHead(401, { 'content-type': MIME['.html'] });
      return res.end(fs.readFileSync(path.join(HERE, 'web', 'locked.html')));
    }
    if (!same(cookie)) throw new HttpError(401, 'Open the link printed in the terminal (it contains your token).');
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== `http://${req.headers.host}`) throw new HttpError(403, 'Bad origin');

    const fn = api[`${req.method} ${url.pathname}`];
    if (fn) return json(res, await fn(url.searchParams, req.method === 'GET' ? null : await body(req)));
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(404, 'Not found');
    if (url.pathname === '/api/pdf') return await sendFile(req, res, snapshot(url.searchParams.get('main') ?? '', url.searchParams.get('id')), { 'cache-control': 'private, max-age=86400' });
    if (url.pathname === '/api/raw') {
      const f = resolve(url.searchParams.get('path'));
      if (!IMAGE_EXT.has(path.extname(f).toLowerCase())) throw new HttpError(400, 'Not an image');
      return await sendFile(req, res, f, path.extname(f).toLowerCase() === '.svg' ? { 'content-security-policy': 'sandbox' } : {});
    }
    const dist = path.join(HERE, 'dist');
    const file = path.join(dist, path.normalize(url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
    if (!file.startsWith(dist + path.sep)) throw new HttpError(404, 'Not found');
    // The browser itself blocks this page from contacting any other computer.
    const csp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
    await sendFile(req, res, file, file.endsWith('.html') ? { 'content-security-policy': csp } : {});
  } catch (e) {
    if (res.headersSent) return res.destroy();
    if (!e.status) console.error(e);
    json(res, { error: e.message }, e.status ?? 500);
  }
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Try --port ${PORT + 1}` : e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => {
  console.log(`texnook: ${ROOT}\n\n  http://localhost:${PORT}/?token=${TOKEN}\n`);
});
function quit() {
  agent.stop();
  for (const p of jobs.values()) if (p) try { process.kill(-p.pid, 'SIGTERM'); } catch {}
  process.exit(0);
}
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, quit);
