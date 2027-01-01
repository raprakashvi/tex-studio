// Comments live in the project, so that Sync carries them to co-authors.
// Each message is its own file: two people commenting at once never makes a merge conflict.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { safePath } from './lib.mjs';

export const COMMENTS = '.texnook/comments';
const fail = (status, message) => Object.assign(new Error(message), { status });
const ID = /^\d{13}-[0-9a-f]{8}$/;
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

export function createComments(root, author) {
  const dir = () => { try { return safePath(root, COMMENTS); } catch (e) { throw fail(400, e.message); } };
  const file = (id) => { if (!ID.test(id ?? '')) throw fail(400, 'Bad comment id'); return path.join(dir(), `${id}.json`); };
  const save = (m) => fsp.writeFile(file(m.id), `${JSON.stringify(m, null, 2)}\n`);

  async function all() {
    const out = [];
    for (const f of await fsp.readdir(dir()).catch(() => [])) {
      const id = f.replace(/\.json$/, '');
      if (!ID.test(id)) continue;
      try {
        const st = fs.lstatSync(file(id));
        if (!st.isFile() || st.size > 100e3) continue;
        const m = JSON.parse(await fsp.readFile(file(id), 'utf8'));
        out.push({ ...m, id });
      } catch {} // a half-merged or hand-edited file is skipped, not fatal
    }
    return out.sort((a, b) => a.id.localeCompare(b.id));
  }

  async function add(b) {
    const text = str(b.text, 5000).trim();
    if (!text) throw fail(400, 'Write the comment first');
    const id = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    let m = { id, author: await author(), time: Date.now(), text };
    if (b.parent) {
      if (!(await all()).some((c) => c.id === b.parent && !c.parent)) throw fail(404, 'That comment no longer exists');
      m.parent = b.parent;
    } else {
      if (!str(b.file, 500) || !str(b.quote, 2000)) throw fail(400, 'Select some text to comment on');
      m = { ...m, file: str(b.file, 500), quote: str(b.quote, 2000), before: str(b.before, 100), after: str(b.after, 100), line: +b.line || 1, resolved: false };
    }
    await fsp.mkdir(dir(), { recursive: true });
    await save(m);
    return { id };
  }

  async function resolve({ id, resolved }) {
    const m = (await all()).find((c) => c.id === id && !c.parent);
    if (!m) throw fail(404, 'That comment no longer exists');
    await save({ ...m, resolved: resolved === true });
    return { ok: true };
  }

  async function remove({ id }) {
    file(id);
    for (const m of await all()) if (m.id === id || m.parent === id) await fsp.rm(file(m.id), { force: true });
    return { ok: true };
  }

  /** Keep comments with their file when it is renamed. */
  async function moved(from, to) { for (const m of await all()) if (m.file === from) await save({ ...m, file: to }); }

  return { all, add, resolve, remove, moved };
}
