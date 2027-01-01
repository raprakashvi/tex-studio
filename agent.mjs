// Runs the installed `claude` or `codex` program on the project and keeps a reviewable record of what each turn changed.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { hunks, splices, undo } from './review.mjs';

const RULES = `You are helping edit a LaTeX project from inside an editor app. The user sees the source and PDF and reviews each of your changes, accepting or rejecting them one by one.
- When asked for a change, edit the files directly. Keep edits minimal and leave unrelated text exactly as it is.
- Do not commit, push, or run git commands that change anything. Do not delete or rename files unless asked.
- Do not compile; the app does that when you finish.
- Never invent citations, data or results.
- Reply briefly in plain language, as plain text without Markdown. The app already shows your edits, so do not repeat them.`;

export const COMMANDS = {
  // No shell for Claude: it can only read, search and edit files.
  claude: (session, dir) => ['-p', '--append-system-prompt', RULES, '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits',
    '--tools', 'Read,Edit,Write,Glob,Grep,WebSearch', '--strict-mcp-config', ...(dir ? ['--add-dir', dir] : []), ...(session ? ['--resume', session] : [])],
  // Approval behaviour comes from the user's own Codex settings.
  codex: (session) => ['exec', '--json', '--skip-git-repo-check', '-s', 'workspace-write', ...(session ? ['resume', session] : []), '-'],
};

/** Translate one JSON line from either program into { session, text, step, error }. */
export function readEvent(agent, e, root) {
  const short = (f) => (f && path.isAbsolute(f) ? path.relative(root, f) || '.' : f ?? '');
  if (agent === 'claude') {
    if (e.type === 'system' && e.subtype === 'init') return [{ session: e.session_id, commands: e.slash_commands }];
    if (e.type === 'result' && e.is_error) return [{ error: e.result || e.errors?.join('\n') || 'Claude stopped with an error' }];
    // Commands such as /usage answer only in the final event.
    if (e.type === 'result' && typeof e.result === 'string' && e.result.trim()) return [{ final: e.result }];
    if (e.type !== 'assistant' || e.parent_tool_use_id) return [];
    return (e.message?.content ?? []).flatMap((c) => {
      if (c.type === 'text' && c.text.trim()) return [{ text: c.text }];
      if (c.type !== 'tool_use') return [];
      const i = c.input ?? {};
      const step = { Read: `Reading ${short(i.file_path)}`, Edit: `Editing ${short(i.file_path)}`, Write: `Writing ${short(i.file_path)}`, Grep: `Searching for “${i.pattern}”`, Glob: `Looking for ${i.pattern}`, WebSearch: `Searching the web for “${i.query}”` }[c.name];
      return [{ step: step ?? c.name }];
    });
  }
  if (e.type === 'thread.started') return [{ session: e.thread_id }];
  if (e.type === 'turn.failed' || e.type === 'error') return [{ error: e.error?.message ?? e.message ?? 'Codex stopped with an error' }];
  const it = e.item;
  if (e.type === 'item.completed' && it?.type === 'agent_message' && it.text?.trim()) return [{ text: it.text }];
  if (e.type === 'item.started' && it?.type === 'command_execution') return [{ step: `Running ${it.command.replace(/^\S*sh -l?c /, '').slice(0, 200)}` }];
  if (e.type === 'item.completed' && it?.type === 'file_change') return [{ step: `Editing ${(it.changes ?? []).map((c) => short(c.path)).join(', ')}` }];
  if (e.type === 'item.started' && it?.type === 'web_search') return [{ step: 'Searching the web' }];
  return [];
}

export function createAgent({ root, cache, tree, write, resolve, history }) {
  const STORE = path.join(cache, 'agent.json');
  let state = { sessions: {}, turns: [] };
  try { state = JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch {}
  for (const t of state.turns) if (t.status === 'running') t.status = 'stopped';
  let child = null, before = null;
  const persist = () => { state.turns = state.turns.slice(-30); fs.writeFileSync(STORE, JSON.stringify(state), { mode: 0o600 }); };
  const fail = (status, msg) => Object.assign(new Error(msg), { status });

  async function snapshot() {
    const m = new Map();
    for (const f of await tree()) {
      const full = path.join(root, f.path);
      try {
        const st = await fsp.stat(full);
        let text = null;
        if (f.kind === 'text') try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await fsp.readFile(full)); } catch {}
        m.set(f.path, { text, mark: `${st.size}:${st.mtimeMs}` });
      } catch {}
    }
    return m;
  }

  function compare(a, b) {
    const files = [];
    for (const p of new Set([...a.keys(), ...b.keys()])) {
      const x = a.get(p), y = b.get(p);
      if (x && y && (x.text !== null && y.text !== null ? x.text === y.text : x.mark === y.mark)) continue;
      const kind = !x ? 'created' : !y ? 'deleted' : 'changed';
      const text = (x ? x.text !== null : true) && (y ? y.text !== null : true);
      files.push({ path: p, kind, status: 'pending', reviewable: text, before: x?.text ?? null, after: y?.text ?? null, hunks: kind === 'changed' && text ? hunks(x.text, y.text) : [] });
    }
    return files;
  }

  async function start({ agent, text, context }) {
    if (!Object.hasOwn(COMMANDS, agent)) throw fail(400, 'Unknown agent');
    if (typeof text !== 'string' || !text.trim()) throw fail(400, 'Write a message first');
    if (before) throw fail(409, 'The agent is still working');
    before = new Map(); // claims the slot while the snapshot is read
    try { before = await snapshot(); } catch (e) { before = null; throw e; }
    const session = state.sessions[agent];
    const turn = { id: Date.now(), agent, text, selection: context?.selection ? { path: context.path, from: context.from, to: context.to } : null, status: 'running', items: [], files: [] };
    state.turns.push(turn);
    const about = [];
    if (context?.main) about.push(`Main file being compiled: ${context.main}`);
    if (context?.path) about.push(`File open in the editor: ${context.path} (cursor on line ${context.line})`);
    if (context?.selection) about.push(`Selected text, lines ${context.from} to ${context.to}:\n<selection>\n${context.selection}\n</selection>`);
    if (context?.problems?.length) about.push(`Problems from the last compile:\n${context.problems.map((p) => `- ${p.level}: ${p.message}${p.file ? ` (${p.file}${p.line ? `, line ${p.line}` : ''})` : ''}`).join('\n')}`);
    if (context?.log) about.push(`Full LaTeX log of that compile: ${context.log}`);
    if (context?.pageImage) about.push(`The user is looking at page ${context.page} of ${context.pages} in the PDF. A picture of that page: ${context.pageImage}`);
    if (context?.pdf) about.push(`The last compiled PDF${context.pages ? `, ${context.pages} pages` : ''}: ${context.pdf}`);
    // Claude only recognises a command when it is the whole message.
    const command = agent === 'claude' && /^\/[\w:-]+(\s|$)/.test(text.trim());
    const prompt = command ? text.trim() : [session || agent === 'claude' ? '' : RULES, about.join('\n'), `Request:\n${text}`].filter(Boolean).join('\n\n');

    const env = { ...process.env };
    for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID']) delete env[k];
    const p = child = spawn(agent, COMMANDS[agent](session, context?.dir), { cwd: root, detached: true, env });
    let buf = '', err = '', finished = false;
    const add = (o) => {
      if (o.session) state.sessions[agent] = o.session;
      if (Array.isArray(o.commands)) state.commands = o.commands;
      if (o.final && !turn.items.some((i) => i.kind === 'text')) turn.items.push({ kind: 'text', text: o.final });
      if (o.text) turn.items.push({ kind: 'text', text: o.text });
      if (o.step) turn.items.push({ kind: 'step', text: o.step });
      if (o.error) { turn.error = o.error; }
    };
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      buf += d;
      const parts = buf.split('\n'); buf = parts.pop();
      for (const l of parts) { let e; try { e = JSON.parse(l); } catch { continue; } readEvent(agent, e, root).forEach(add); }
    });
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.stdin.on('error', () => {});
    p.stdin.end(prompt);
    const finish = async (code, message) => {
      if (finished) return; finished = true;
      clearTimeout(timer);
      try { turn.files = compare(before, await snapshot()); } catch (e) { turn.error = `Could not list the changes: ${e.message}`; }
      if (turn.status === 'running') turn.status = code === 0 && !turn.error ? 'done' : 'failed';
      if (turn.status === 'failed') {
        turn.error ??= message ?? (err.trim() || `${agent} stopped unexpectedly`);
        if (session && !turn.items.length) delete state.sessions[agent]; // a lost session must not block the next message
      }
      // Keep what the agent replaced, so it can be found in the history later.
      for (const f of turn.files) if (f.before !== null) history?.record(f.path, f.before, 'agent');
      before = null; child = null; persist();
    };
    const timer = setTimeout(stop, 30 * 60e3);
    p.on('error', (e) => finish(-1, e.code === 'ENOENT' ? `${agent} is not installed or not on the PATH` : e.message));
    p.on('close', (code) => finish(code));
    return { id: turn.id };
  }

  function stop() {
    const t = state.turns.at(-1);
    if (child && t?.status === 'running') { t.status = 'stopped'; try { process.kill(-child.pid, 'SIGTERM'); } catch {} }
    return { ok: true };
  }

  /** The user typed in the editor while the agent worked: count that as theirs, not the agent's. */
  function userEdit(rel, old, next) {
    const snap = before?.get(rel);
    if (snap?.text == null || old === null) { if (before && old === null) before.set(rel, { text: next, mark: '' }); return; }
    for (const h of hunks(old, next)) {
      const r = undo(old, snap.text, { b0: h.a0, b1: h.a1, oldText: h.newText, newText: h.oldText });
      if (r !== null) snap.text = r;
    }
  }

  async function decide({ turn, file, hunk, accept }) {
    if (before) throw fail(409, 'Wait for the agent to finish');
    const f = state.turns.find((t) => t.id === turn)?.files.find((x) => x.path === file);
    if (!f) throw fail(404, 'Change not found');
    if (accept) {
      if (Number.isInteger(hunk)) { if (f.hunks[hunk]?.status === 'pending') f.hunks[hunk].status = 'accepted'; } else { f.status = 'accepted'; for (const h of f.hunks) if (h.status === 'pending') h.status = 'accepted'; }
      persist(); return { ok: true };
    }
    if (!f.reviewable) throw fail(400, 'This kind of file cannot be undone here');
    const full = resolve(f.path);
    const cur = await fsp.readFile(full, 'utf8').catch(() => null);
    if (f.kind === 'created') {
      if (cur !== null) {
        if (cur !== f.after) throw fail(409, 'You have edited this file since, so it was left alone');
        const bin = path.join(cache, 'removed'); await fsp.mkdir(bin, { recursive: true });
        await fsp.rename(full, path.join(bin, `${Date.now()}-${path.basename(full)}`));
      }
      f.status = 'rejected';
    } else if (f.kind === 'deleted') {
      if (cur !== null) throw fail(409, 'A file with this name exists again, so it was left alone');
      await write(full, f.before); f.status = 'rejected';
    } else {
      if (cur === null) throw fail(409, 'This file no longer exists');
      const list = Number.isInteger(hunk) ? [f.hunks[hunk]] : f.hunks;
      let text = cur; const done = []; let missed = 0;
      for (const h of list) {
        if (h?.status !== 'pending') continue;
        const r = undo(f.after, text, h);
        if (r === null) missed++; else { text = r; done.push(h); }
      }
      if (text !== cur) await write(full, text);
      for (const h of done) h.status = 'rejected';
      if (missed) { persist(); throw fail(409, `${missed === 1 ? 'A change was' : `${missed} changes were`} edited since, so ${missed === 1 ? 'it was' : 'they were'} left alone`); }
    }
    persist(); return { ok: true };
  }

  /** Commands that continue each chat in a normal terminal. */
  const terminal = () => {
    const cd = `cd '${root.replaceAll("'", "'\\''")}' && `, s = state.sessions;
    return { claude: `${cd}claude${s.claude ? ` --resume ${s.claude}` : ''}`, codex: `${cd}codex${s.codex ? ` resume ${s.codex}` : ''}` };
  };
  const view = () => ({ running: !!before, commands: state.commands ?? [], terminal: terminal(), turns: state.turns.map((t) => ({ ...t, files: t.files.map(({ before: b, after: a, ...f }) => ({ ...f, preview: f.kind === 'created' ? a?.slice(0, 1500) : undefined })) })) });
  const reset = () => { if (before) throw fail(409, 'The agent is still working'); state = { sessions: {}, turns: [], commands: state.commands }; persist(); return { ok: true }; };
  return { start, stop, decide, view, reset, userEdit };
}
