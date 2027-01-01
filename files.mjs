// The user's file operations, project search and local version history.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { TEXT_EXT, IMAGE_EXT } from './lib.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const id = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const allowed = (p) => TEXT_EXT.has(path.extname(p).toLowerCase()) || IMAGE_EXT.has(path.extname(p).toLowerCase());
const EVERY = 2 * 60e3, KEEP = 200;

/** Earlier versions of each file, kept outside the project and independent of git. */
export function createHistory(dir, now = Date.now) {
  const folder = (rel) => path.join(dir, id(rel));
  const entries = (rel) => { try { return fs.readdirSync(folder(rel)).filter((f) => f.endsWith('.txt')).sort((a, b) => parseInt(a) - parseInt(b)); } catch { return []; } };
  const parse = (f) => { const [time, why] = f.slice(0, -4).split('-'); return { id: f, time: +time, why }; };

  /** Keep `content`. Routine saves are kept at most once every two minutes. */
  function record(rel, content, why) {
    const all = entries(rel), last = all.at(-1);
    if (last && fs.readFileSync(path.join(folder(rel), last), 'utf8') === content) return;
    if (why === 'save' && last && now() - parse(last).time < EVERY) return;
    fs.mkdirSync(folder(rel), { recursive: true, mode: 0o700 });
    const time = Math.max(now(), last ? parse(last).time + 1 : 0);
    fs.writeFileSync(path.join(folder(rel), `${time}-${why}.txt`), content, { mode: 0o600 });
    for (const old of entries(rel).slice(0, -KEEP)) fs.rmSync(path.join(folder(rel), old));
  }
  const list = (rel) => entries(rel).map(parse).reverse();
  const get = (rel, entry) => {
    if (!entries(rel).includes(entry)) throw fail(404, 'That version no longer exists');
    return fs.readFileSync(path.join(folder(rel), entry), 'utf8');
  };
  const move = (from, to) => { if (fs.existsSync(folder(from)) && !fs.existsSync(folder(to))) fs.renameSync(folder(from), folder(to)); };
  return { record, list, get, move };
}

export function createFiles({ resolve, trash, history }) {
  const text = (p) => TEXT_EXT.has(path.extname(p).toLowerCase());

  /** Add a new file. An existing one is never replaced: the new one gets a number. */
  async function upload({ path: rel, data }) {
    if (typeof data !== 'string') throw fail(400, 'No content');
    resolve(rel);
    if (!allowed(rel)) throw fail(400, 'This type of file cannot be added here');
    const { dir, name, ext } = path.posix.parse(rel);
    await fsp.mkdir(path.dirname(resolve(rel)), { recursive: true });
    for (let n = 1; n < 100; n++) {
      const to = path.posix.join(dir, `${name}${n > 1 ? `-${n}` : ''}${ext}`);
      try { await fsp.writeFile(resolve(to), Buffer.from(data, 'base64'), { flag: 'wx' }); return { path: to }; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
    throw fail(409, 'Too many files with that name');
  }

  async function rename({ path: from, to }) {
    const a = resolve(from), b = resolve(to);
    if (!allowed(to)) throw fail(400, 'Keep an extension the editor knows, such as .tex or .png');
    const st = await fsp.stat(a).catch(() => null);
    if (!st?.isFile()) throw fail(404, 'File not found');
    const there = await fsp.stat(b).catch(() => null);
    if (there && there.ino !== st.ino) throw fail(409, 'A file with that name already exists');
    await fsp.mkdir(path.dirname(b), { recursive: true });
    await fsp.rename(a, b);
    history.move(from, to);
    return { path: to };
  }

  /** Deleting moves the file to a folder of removed files, from where it can be put back. */
  async function remove({ path: rel }) {
    const full = resolve(rel);
    if (!(await fsp.stat(full).catch(() => null))?.isFile()) throw fail(404, 'File not found');
    if (text(rel)) history.record(rel, await fsp.readFile(full, 'utf8'), 'delete');
    await fsp.mkdir(trash, { recursive: true, mode: 0o700 });
    const name = `${Date.now()}-${Buffer.from(rel).toString('base64url')}`;
    await fsp.copyFile(full, path.join(trash, name));
    await fsp.rm(full);
    return { ok: true };
  }

  const removed = async () => (await fsp.readdir(trash).catch(() => []))
    .map((f) => f.match(/^(\d+)-([\w-]+)$/)).filter(Boolean)
    .map((m) => ({ id: m[0], time: +m[1], path: Buffer.from(m[2], 'base64url').toString() }))
    .sort((a, b) => b.time - a.time);

  async function restore({ id: entry }) {
    const r = (await removed()).find((x) => x.id === entry);
    if (!r) throw fail(404, 'Not found');
    const to = resolve(r.path);
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.copyFile(path.join(trash, r.id), to, fs.constants.COPYFILE_EXCL).catch(() => { throw fail(409, 'A file with that name exists again'); });
    await fsp.rm(path.join(trash, r.id));
    return { path: r.path };
  }

  return { upload, rename, remove, removed, restore };
}

/** Plain, case-insensitive search through the text files. */
export async function search(root, files, query, limit = 200) {
  const q = query.toLowerCase(), hits = [];
  if (!q) return { hits, more: false };
  for (const f of files) {
    if (f.kind !== 'text') continue;
    const full = path.join(root, f.path);
    const st = await fsp.stat(full).catch(() => null);
    if (!st || st.size > 2e6) continue;
    const lines = (await fsp.readFile(full, 'utf8')).split('\n');
    for (let i = 0; i < lines.length; i++) {
      const col = lines[i].toLowerCase().indexOf(q);
      if (col < 0) continue;
      if (hits.length >= limit) return { hits, more: true };
      const start = Math.max(0, col - 30);
      hits.push({ path: f.path, line: i + 1, col, before: lines[i].slice(start, col), match: lines[i].slice(col, col + q.length), after: lines[i].slice(col + q.length, col + q.length + 60) });
    }
  }
  return { hits, more: false };
}
