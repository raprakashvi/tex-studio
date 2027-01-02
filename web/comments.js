// Comments in the left bar, and the highlights in the editor.
import { anchor, locate } from './anchor.js';

export function comments(app) {
  const { $, el, get, call, say } = app;
  const post = (url, body) => call('POST', `/api/comments${url}`, body);
  const when = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  let all = [], drawn = '';
  const roots = () => all.filter((c) => !c.parent);

  function show(on) {
    if (on) $('side').hidden = false;
    $('side').classList.toggle('comments', on);
    $('tab-comments').setAttribute('aria-selected', String(on));
    $('tab-files').setAttribute('aria-selected', String(!on));
  }
  $('tab-files').onclick = () => show(false);
  $('tab-comments').onclick = () => { show(true); refresh(); };

  /** Highlight the open file's unresolved comments. */
  function mark() {
    const path = app.openPath();
    if (!path) return;
    preview();
    const text = app.docText();
    app.mark(roots().filter((c) => c.file === path && !c.resolved).map((c) => ({ ...locate(text, c), id: c.id })).filter((r) => r.to > r.from));
  }

  async function refresh() {
    try { all = (await get('comments')).comments; } catch (e) { return say(e.message); }
    const open = roots().filter((c) => !c.resolved).length;
    $('tab-comments').textContent = open ? `Comments (${open})` : 'Comments';
    mark();
    draw();
  }

  async function jump(c) {
    await app.openFile(c.file);
    if (app.openPath() !== c.file) return;
    const at = locate(app.docText(), c);
    if (at) app.select(at.from, at.to); else say('The text this comment was about is gone');
  }

  const act = (job) => async () => { try { await job(); await refresh(); } catch (e) { say(e.message); } };
  const message = (m) => el('div', { className: 'message' }, el('b', { textContent: m.author }), el('small', { textContent: ` ${when(m.time)}` }), el('p', { textContent: m.text }));

  function thread(c) {
    const replies = all.filter((m) => m.parent === c.id);
    const reply = el('textarea', { rows: 1, placeholder: 'Reply', ariaLabel: 'Reply' });
    const send = act(async () => { if (reply.value.trim()) { await post('', { parent: c.id, text: reply.value }); reply.value = ''; } });
    reply.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } };
    return el('div', { className: `thread${c.resolved ? ' resolved' : ''}`, id: `c-${c.id}` },
      el('button', { className: 'quote', title: `${c.file}, line ${c.line}`, textContent: c.quote.length > 120 ? `${c.quote.slice(0, 120)}…` : c.quote, onclick: () => jump(c) }),
      message(c), ...replies.map(message), c.resolved ? '' : reply,
      el('div', { className: 'thread-foot' },
        el('button', { textContent: c.resolved ? 'Reopen' : 'Resolve', onclick: act(() => post('/resolve', { id: c.id, resolved: !c.resolved })) }),
        c.resolved ? '' : el('button', { textContent: 'Ask agent', title: 'Ask the agent to address this comment', onclick: async () => {
          await jump(c);
          app.askAgent(`Address this comment on ${c.file}. The commented text is:\n"${c.quote}"\n\nComments:\n${[c, ...replies].map((m) => `${m.author}: ${m.text}`).join('\n')}`);
        } }),
        el('button', { className: 'quiet', textContent: 'Delete', onclick: () => { if (confirm('Delete this comment and its replies?')) act(() => post('/delete', { id: c.id }))(); } })));
  }

  function draw() {
    const key = JSON.stringify(all);
    if (key === drawn) return;
    drawn = key;
    // A refresh must not throw away a half-written reply.
    const drafts = new Map([...$('comment-list').querySelectorAll('.thread textarea')].filter((t) => t.value).map((t) => [t.closest('.thread').id, t.value]));
    const byPlace = (a, b) => a.file.localeCompare(b.file) || a.line - b.line;
    const open = roots().filter((c) => !c.resolved).sort(byPlace), done = roots().filter((c) => c.resolved).sort(byPlace);
    const out = [];
    let file = null;
    for (const c of open) { if (c.file !== file) out.push(el('div', { className: 'result-file', textContent: (file = c.file) })); out.push(thread(c)); }
    if (!open.length) out.push(el('p', { className: 'none', textContent: 'To comment, select text and press Comment. Sync shares comments with co-authors.' }));
    if (done.length) out.push(el('details', {}, el('summary', { textContent: `Resolved (${done.length})` }), ...done.map(thread)));
    $('comment-list').replaceChildren(...out);
    for (const [id, value] of drafts) { const t = document.querySelector(`#${CSS.escape(id)} textarea`); if (t) t.value = value; }
  }

  async function add() {
    const path = app.openPath(), text = $('comment-text').value.trim();
    if (!path || !text) return;
    const doc = app.docText();
    let { from, to } = app.selection();
    if (from === to) ({ from, to } = app.lineAt(from));
    if (!doc.slice(from, to).trim()) return say('Select the text to comment on');
    try {
      await app.saveAll();
      await post('', { file: path, text, ...anchor(doc, from, Math.min(to, from + 2000)) });
      $('comment-text').value = '';
      await refresh();
    } catch (e) { say(e.message); }
  }
  $('comment-form').onsubmit = (e) => { e.preventDefault(); add(); };
  $('comment-text').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); add(); } };

  /** Show what a comment would be attached to right now. */
  function preview() {
    if (!$('side').classList.contains('comments')) return;
    const { from, to } = app.selection();
    $('comment-on').textContent = app.docText().slice(from, to).trim() || app.lineAt(from).text.trim();
  }
  function compose() {
    show(true); refresh(); preview();
    $('comment-text').focus();
  }
  $('comment-text').onfocus = preview;
  addEventListener('keydown', (e) => { if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyM') { e.preventDefault(); compose(); } }, true);
  addEventListener('focus', () => refresh());

  /** Clicking highlighted text shows its thread. */
  function reveal(id) {
    show(true);
    document.getElementById(`c-${id}`)?.scrollIntoView({ block: 'nearest' });
  }

  return { refresh, mark, reveal, compose, preview };
}
