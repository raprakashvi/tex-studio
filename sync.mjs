// The Sync button: commit the chosen files, bring in GitHub's changes, push. Stops without damage if there is a conflict.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function createSync(root) {
  const git = (...args) => new Promise((done) => {
    execFile('git', args, { cwd: root, maxBuffer: 64e6, timeout: 120000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', GIT_EDITOR: 'true', LC_ALL: 'C' } },
      (e, out, err) => done({ ok: !e, out: String(out), err: String(err || e?.message || '').trim() }));
  });
  const stop = (msg, status = 409) => { throw Object.assign(new Error(msg), { status }); };

  async function status() {
    const s = await git('status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', '.');
    if (!s.ok) return { repo: false };
    // The project may be a folder inside a larger repository; git lists paths from the top.
    const prefix = (await git('rev-parse', '--show-prefix')).out.trim();
    const files = s.out.split('\0').filter(Boolean).map((l) => ({ path: l.slice(3 + prefix.length), kind: l.startsWith('??') ? 'new' : l.slice(0, 2).includes('D') ? 'deleted' : 'changed' }));
    const branch = (await git('branch', '--show-current')).out.trim();
    const up = await git('rev-parse', '--abbrev-ref', '@{u}');
    const n = up.ok ? (await git('rev-list', '--count', '@{u}..HEAD')).out.trim() : '0';
    const dir = path.resolve(root, (await git('rev-parse', '--git-dir')).out.trim());
    const busy = ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD'].some((f) => fs.existsSync(path.join(dir, f)));
    return { repo: true, files, branch, upstream: up.ok ? up.out.trim() : null, ahead: +n, busy };
  }

  let running = false;
  async function sync({ message, paths }) {
    if (running) stop('Already syncing');
    running = true;
    try {
      const s = await status();
      if (!s.repo) stop('This folder is not a git repository');
      if (s.busy) stop('A merge or rebase is already in progress. Finish it in a terminal first');
      if (!s.upstream) stop('This branch is not linked to GitHub yet. Run "git push -u origin HEAD" once in a terminal');
      const chosen = s.files.map((f) => f.path).filter((p) => paths?.includes(p));
      if (chosen.length) {
        if (!message?.trim()) stop('Write a short message first', 400);
        const a = await git('add', '-A', '--', ...chosen);
        if (!a.ok) stop(`Could not add the files: ${a.err}`);
        const c = await git('commit', '-m', message.trim(), '--only', '--', ...chosen);
        if (!c.ok) stop(`Could not commit: ${c.err || c.out.trim()}`);
      }
      const saved = chosen.length ? 'Your work is committed on this server. ' : '';
      const f = await git('fetch');
      if (!f.ok) stop(`${saved}Could not reach GitHub: ${explain(f.err)}`);
      const behind = +(await git('rev-list', '--count', 'HEAD..@{u}')).out.trim();
      if (behind) {
        const m = await git('merge', '--no-edit', '@{u}');
        if (!m.ok) {
          const bad = (await git('diff', '--name-only', '--diff-filter=U')).out.trim().split('\n').filter(Boolean);
          if ((await status()).busy) await git('merge', '--abort');
          stop(`${saved}Nothing was pushed. ${bad.length ? `GitHub has different edits to the same lines in: ${bad.join(', ')}. Your files are unchanged` : m.err || m.out.trim()}`);
        }
      }
      const ahead = +(await git('rev-list', '--count', '@{u}..HEAD')).out.trim();
      if (ahead) {
        const p = await git('push');
        if (!p.ok) stop(`${saved}Could not push: ${explain(p.err)}`);
      }
      return { ok: true, pulled: behind, pushed: ahead };
    } finally { running = false; }
  }
  const explain = (e) => (/could not read|Authentication|terminal prompts|Permission denied|askpass|ECONNREFUSED|ENOENT/i.test(e) ? 'GitHub sign-in failed. In a Cursor terminal, run "tex-studio stop" and then "tex-studio"' : e.split('\n').slice(-3).join(' '));
  return { status, sync };
}
