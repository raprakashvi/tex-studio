import { basicSetup } from 'codemirror';
import { Annotation, EditorSelection, EditorState, StateEffect, StateField, Prec } from '@codemirror/state';
import { EditorView, ViewPlugin, MatchDecorator, keymap, Decoration } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { StreamLanguage, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { tags as t } from '@lezer/highlight';
import { diffWordsWithSpace } from 'diff';
import { acceptCompletion } from '@codemirror/autocomplete';
import { completions } from './complete.js';
import { features } from './features.js';
import { selectionBar, pdfSelectionBar } from './selection.js';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { EventBus, PDFFindController, PDFLinkService, PDFViewer } from 'pdfjs-dist/legacy/web/pdf_viewer.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

async function call(method, url, body) {
  const r = await fetch(url, { method, headers: body && { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw Object.assign(new Error(data.error), { status: r.status });
  return data;
}
const get = (path, q = {}) => call('GET', `/api/${path}?${new URLSearchParams(q)}`);

let project, store;
const remember = (k, v) => localStorage.setItem(store + k, v);
const recall = (k) => localStorage.getItem(store + k);
const say = (msg) => { $('save-state').textContent = msg; };

// ---------- Editor ----------
const flash = StateEffect.define();
const flashField = StateField.define({
  create: () => Decoration.none,
  update(d, tr) {
    d = d.map(tr.changes);
    for (const e of tr.effects) if (e.is(flash)) d = e.value === null ? Decoration.none : Decoration.set([Decoration.line({ class: 'cm-flash' }).range(e.value)]);
    return d;
  },
  provide: (f) => EditorView.decorations.from(f),
});
// Commented text. The marks move with edits until they are next worked out.
const setMarks = StateEffect.define();
const markField = StateField.define({
  create: () => Decoration.none,
  update(d, tr) {
    d = d.map(tr.changes);
    for (const e of tr.effects) if (e.is(setMarks)) d = Decoration.set(e.value.map((m) => Decoration.mark({ class: 'cm-comment', attributes: { 'data-comment': m.id } }).range(m.from, m.to)), true);
    return d;
  },
  provide: (f) => EditorView.decorations.from(f),
});
const colors = HighlightStyle.define([
  { tag: [t.tagName, t.keyword], color: '#1f5f8b' },
  { tag: t.comment, color: '#71808e', fontStyle: 'italic' },
  { tag: [t.atom, t.string], color: '#8a3b12' },
  { tag: t.number, color: '#2f6f44' },
  { tag: t.bracket, color: '#6b7785' },
  { tag: t.invalid, color: 'inherit' },
]);

// Spellcheck prose only: skip commands, math, and arguments that are keys or file names.
const notProse = new MatchDecorator({
  regexp: /\\(?:[a-zA-Z]*cite[a-zA-Z]*|[a-zA-Z]*ref|label|includegraphics|input|include|begin|end|usepackage|documentclass|bibliography(?:style)?|url)\*?(?:\[[^\]]*\])*\{[^}]*\}|\\[a-zA-Z@]+\*?|\$[^$]+\$|%.*/g,
  decoration: Decoration.mark({ attributes: { spellcheck: 'false' } }),
});
const skipSpelling = ViewPlugin.define((v) => ({ deco: notProse.createDeco(v), update(u) { this.deco = notProse.updateDeco(u, this.deco); } }), { decorations: (v) => v.deco });

let projectIndex = { cites: [], labels: [], commands: [] };
const complete = completions(() => projectIndex, () => project.files, () => open);
async function refreshIndex() {
  const main = $('main').value;
  if (main) projectIndex = await get('index', { main });
}

const docs = new Map(); // path -> { state, version, dirty, conflict, scroll }
let open = null;
let extra; // search, file management and tools, from features.js
let saveTimer, autoTimer, outlineTimer;

const view = new EditorView({ parent: $('editor'), state: EditorState.create({ extensions: [EditorState.readOnly.of(true)] }) });

// Text size is about the reader, not the paper, so every project shares it.
const FONT = 14;
let fontSize = FONT;
function setFont(px) {
  fontSize = Math.min(32, Math.max(10, px || FONT));
  localStorage.setItem('texnook:font', fontSize);
  $('editor').style.setProperty('--editor-font', `${fontSize}px`);
  view.requestMeasure();
}
setFont(+localStorage.getItem('texnook:font'));
$('font-up').onclick = () => setFont(fontSize + 1);
$('font-down').onclick = () => setFont(fontSize - 1);
for (const id of ['font-up', 'font-down']) $(id).onmousedown = (e) => e.preventDefault(); // keep the cursor in the editor

/** Wrap each selection in \cmd{...}, or unwrap it if it already is. Paragraphs are wrapped one by one, as LaTeX requires. */
function wrap(cmd) {
  if (!/\.(tex|tikz)$/.test(open ?? '')) return false;
  const pre = `\\${cmd}{`, s = view.state;
  view.dispatch(s.changeByRange((r) => {
    const text = s.sliceDoc(r.from, r.to);
    if (s.sliceDoc(Math.max(0, r.from - pre.length), r.from) === pre && s.sliceDoc(r.to, r.to + 1) === '}') {
      const from = r.from - pre.length;
      return { changes: [{ from, to: r.from }, { from: r.to, to: r.to + 1 }], range: EditorSelection.range(from, from + text.length) };
    }
    if (text.startsWith(pre) && text.endsWith('}') && !/[{}]/.test(text.slice(pre.length, -1))) {
      const inner = text.slice(pre.length, -1);
      return { changes: { from: r.from, to: r.to, insert: inner }, range: EditorSelection.range(r.from, r.from + inner.length) };
    }
    if (!/\n\s*\n/.test(text)) return { changes: [{ from: r.from, insert: pre }, { from: r.to, insert: '}' }], range: EditorSelection.range(r.from + pre.length, r.to + pre.length) };
    const insert = text.split(/(\n\s*\n)/).map((p) => (p.trim() ? p.replace(/^(\s*)([^]*?)(\s*)$/, (_, a, b, c) => `${a}${pre}${b}}${c}`) : p)).join('');
    return { changes: { from: r.from, to: r.to, insert }, range: EditorSelection.range(r.from, r.from + insert.length) };
  }), { userEvent: 'input', scrollIntoView: true });
  return true;
}

const shortcuts = Prec.highest(keymap.of([
  { key: 'Tab', run: acceptCompletion },
  // Ctrl works on a Mac too, for people used to it.
  ...['Mod-b', 'Ctrl-b'].map((key) => ({ key, run: () => wrap('textbf'), preventDefault: true })),
  ...['Mod-i', 'Ctrl-i'].map((key) => ({ key, run: () => wrap('textit'), preventDefault: true })),
  { key: 'Mod-s', run: () => (compile(), true), preventDefault: true },
  { key: 'Mod-Enter', run: () => (compile(), true) },
  { key: 'Mod-k', run: () => (focusAgent(), true), preventDefault: true },
  { key: 'Mod-j', run: () => (showInPdf(), true), preventDefault: true },
]));

function makeState(path, content) {
  // Keep Windows line endings if the whole file uses them.
  const crlf = /\r\n/.test(content) && !/[^\r]\n/.test(content);
  return EditorState.create({
    doc: content,
    extensions: [
      crlf ? EditorState.lineSeparator.of('\r\n') : [],
      shortcuts, basicSetup, skipSpelling,
      /\.(tex|tikz|cls|sty)$/.test(path) ? EditorState.languageData.of(() => [{ autocomplete: complete }]) : [], keymap.of([indentWithTab]), EditorView.lineWrapping, flashField, markField,
      selectionBar((tex) => [
        ['Comment', 'Comment on this', () => extra.compose()],
        ['Ask agent', 'Ask about or change this', focusAgent],
        ['Fix writing', 'The agent fixes grammar and wording; you accept or reject', () => askAgent('Fix grammar, spelling and awkward wording in the selected text. Keep the meaning and the LaTeX commands.')],
        ...(tex ? [['B', 'Bold', () => wrap('textbf')], ['I', 'Italic', () => wrap('textit')]] : []),
        ['PDF →', 'Show in the PDF', showInPdf],
      ], /\.(tex|tikz)$/.test(path)),
      EditorView.domEventHandlers({ click: (e) => { const id = e.target.closest?.('[data-comment]')?.dataset.comment; if (id) extra.reveal(id); } }),
      /\.(tex|cls|sty|tikz|bib|def|cfg|bbx|cbx)$/.test(path) ? StreamLanguage.define(stex) : [],
      syntaxHighlighting(colors),
      EditorView.contentAttributes.of({ spellcheck: 'true', 'aria-label': 'Source editor' }),
      EditorView.updateListener.of((u) => {
        if (u.selectionSet || u.docChanged) drawContext();
        if (!u.docChanged || u.transactions.some((x) => x.annotation(fromDisk))) return;
        const d = docs.get(path);
        d.dirty = true;
        say('Editing…');
        clearTimeout(saveTimer); saveTimer = setTimeout(() => save(path), 700);
        clearTimeout(outlineTimer); outlineTimer = setTimeout(drawOutline, 400);
        clearTimeout(autoTimer);
        if ($('auto').checked) autoTimer = setTimeout(compile, 2000);
      }),
    ],
  });
}
const fromDisk = Annotation.define();

const stateOf = (path) => (path === open ? view.state : docs.get(path).state);

let saving = Promise.resolve();
function save(path = open) {
  // One save at a time, so versions stay in order.
  saving = saving.then(async () => {
    const d = docs.get(path);
    if (!d?.dirty || d.conflict) return !d?.conflict;
    const doc = stateOf(path).doc;
    try {
      d.version = (await call('PUT', '/api/file', { path, content: stateOf(path).sliceDoc(), version: d.version })).version;
      if (stateOf(path).doc.eq(doc)) { d.dirty = false; say('Saved'); refreshIndex().catch(() => {}); }
      return true;
    } catch (e) {
      if (e.status === 409) { d.conflict = true; drawBanner(); say('Not saved'); } else say(`Not saved: ${e.message}`);
      return false;
    }
  });
  return saving;
}

/** Put new text in the editor by changing only the part that differs, so the cursor stays put. */
function applyDisk(path, { content, version }) {
  const d = docs.get(path);
  const next = makeState(path, content).doc.toString();
  const cur = view.state.doc.toString();
  let a = 0, b = 0;
  while (a < cur.length && a < next.length && cur[a] === next[a]) a++;
  while (b < cur.length - a && b < next.length - a && cur[cur.length - 1 - b] === next[next.length - 1 - b]) b++;
  view.dispatch({ changes: { from: a, to: cur.length - b, insert: view.state.toText(next.slice(a, next.length - b)) }, annotations: fromDisk.of(true) });
  Object.assign(d, { version, dirty: false, conflict: false });
  drawBanner(); drawOutline(); extra.mark();
}

async function checkDisk() {
  const path = open, d = docs.get(path);
  if (!d || d.conflict || document.hidden) return;
  await saving;
  const { version } = await get('version', { path });
  if (path !== open || version === d.version) return;
  if (d.dirty || version === null) { d.conflict = true; drawBanner(); return; }
  const disk = await get('file', { path });
  if (path === open && !d.dirty) { applyDisk(path, disk); say('Updated from disk'); }
}
setInterval(() => checkDisk().catch(() => say('Server not reachable')), 2000);

function drawBanner() {
  const b = $('banner'), path = open, d = docs.get(path);
  b.hidden = !d?.conflict;
  if (b.hidden) return;
  b.replaceChildren('This file changed on disk while you were editing.',
    el('button', { textContent: 'Load disk version', onclick: async () => {
      try { applyDisk(path, await get('file', { path })); say('Updated from disk'); view.focus(); } catch (e) { say(e.message); }
    } }),
    el('button', { textContent: 'Keep mine', onclick: async () => {
      d.version = (await get('version', { path })).version; d.conflict = false; d.dirty = true; drawBanner(); save(path); view.focus();
    } }));
}

async function openFile(path, line) {
  const from = open;
  if (path !== open) {
    try {
      if (open) { save(open); const d = docs.get(open); d.state = view.state; d.scroll = view.scrollDOM.scrollTop; }
      if (!docs.has(path)) {
        const f = await get('file', { path });
        docs.set(path, { state: makeState(path, f.content), version: f.version, dirty: false, conflict: false, scroll: 0 });
      }
    } catch (e) { return say(e.message); }
    // The user may have typed in the old file while the new one loaded.
    if (open) docs.get(open).state = view.state;
    open = path;
    const d = docs.get(path);
    view.setState(d.state);
    requestAnimationFrame(() => { if (!line) view.scrollDOM.scrollTop = d.scroll; });
    if (!tabs.includes(path)) tabs.splice(tabs.indexOf(from) + 1, 0, path);
    drawTabs();
    remember('open', path);
    // Opening a paper makes it the one to compile and show.
    if (project.files.some((f) => f.path === path && f.main) && $('main').value !== path) { $('main').value = path; $('main').onchange(); }
    drawFiles(); drawOutline(); drawBanner(); drawContext();
    extra.mark();
    checkDisk().catch(() => {});
  }
  if (line) {
    const l = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)));
    view.dispatch({ selection: { anchor: l.from }, effects: [EditorView.scrollIntoView(l.from, { y: 'center' }), flash.of(l.from)] });
    setTimeout(() => view.dispatch({ effects: flash.of(null) }), 1500);
  }
  view.focus();
}

// ---------- Tabs ----------
let tabs = [];
function drawTabs() {
  remember('tabs', JSON.stringify(tabs));
  const base = (p) => p.split('/').at(-1);
  $('tabs').replaceChildren(...tabs.map((p) => {
    // Show the folder when two open files share a name.
    const label = tabs.some((q) => q !== p && base(q) === base(p)) && p.includes('/') ? p.split('/').slice(-2).join('/') : base(p);
    const t = el('div', { className: `tab${p === open ? ' on' : ''}`, title: p },
      el('button', { className: 'tab-name', textContent: label, role: 'tab', ariaSelected: String(p === open), onclick: () => openFile(p) }));
    if (tabs.length > 1) t.append(el('button', { className: 'tab-close', textContent: '×', title: `Close ${base(p)}`, ariaLabel: `Close ${base(p)}`, onclick: () => closeTab(p) }));
    t.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); closeTab(p); } };
    return t;
  }));
  $('tabs').querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
async function closeTab(p) {
  if (tabs.length < 2) return;
  if (docs.has(p) && !(await save(p))) return say('Not closed: this file has unsaved changes');
  const i = tabs.indexOf(p);
  if (i < 0) return;
  if (p === open) { await openFile(tabs[i + 1] ?? tabs[i - 1]); if (p === open) return; }
  tabs = tabs.filter((x) => x !== p);
  if (!docs.get(p)?.dirty) docs.delete(p);
  drawTabs();
}
addEventListener('keydown', (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey) return;
  const size = { Equal: fontSize + 1, NumpadAdd: fontSize + 1, Minus: fontSize - 1, NumpadSubtract: fontSize - 1, Digit0: FONT }[e.code];
  if (size) { e.preventDefault(); return setFont(size); }
  const n = e.code.match(/^Digit([1-9])$/)?.[1];
  const step = { BracketLeft: -1, BracketRight: 1 }[e.code];
  const to = n ? tabs[n - 1] : step ? tabs[(tabs.indexOf(open) + step + tabs.length) % tabs.length] : null;
  if (n || step) e.preventDefault();
  if (to) openFile(to);
}, true);

// ---------- Files and outline ----------
const openDirs = new Set();
function drawFiles() {
  const root = { dirs: new Map(), files: [] };
  for (const f of project.files) {
    const parts = f.path.split('/'); let n = root;
    for (const p of parts.slice(0, -1)) { if (!n.dirs.has(p)) n.dirs.set(p, { dirs: new Map(), files: [] }); n = n.dirs.get(p); }
    n.files.push({ ...f, name: parts.at(-1) });
  }
  const draw = (n, depth, prefix) => {
    const out = [];
    for (const [name, sub] of n.dirs) {
      const dir = `${prefix}${name}/`;
      const s = el('summary', { textContent: `${name}/` }); s.style.setProperty('--depth', depth);
      const d = el('details', { open: openDirs.has(dir) || !!open?.startsWith(dir) }, s);
      const fill = () => { if (d.childElementCount === 1) d.append(...draw(sub, depth + 1, dir)); };
      if (d.open) fill();
      d.ontoggle = () => { if (d.open) { openDirs.add(dir); fill(); } else openDirs.delete(dir); };
      out.push(d);
    }
    for (const f of n.files) {
      const a = el('a', { textContent: f.name, title: f.path, className: f.path === open ? 'on' : '', href: `/api/raw?${new URLSearchParams({ path: f.path })}` });
      a.style.setProperty('--depth', depth);
      if (f.kind === 'text') a.onclick = (e) => { e.preventDefault(); openFile(f.path); };
      else a.target = '_blank';
      const more = el('button', { className: 'file-more', textContent: '⋯', title: `Rename or delete ${f.name}`, ariaLabel: `Rename or delete ${f.name}`, onclick: () => extra.fileMenu(f.path) });
      a.oncontextmenu = (e) => { e.preventDefault(); extra.fileMenu(f.path); };
      out.push(el('div', { className: 'file-row' }, a, more));
    }
    return out;
  };
  const top = $('files').scrollTop;
  $('files').replaceChildren(...draw(root, 0, ''));
  $('files').scrollTop = top;
}

function drawOutline() {
  const levels = { part: 0, chapter: 0, section: 1, subsection: 2, subsubsection: 3 };
  const items = [];
  const doc = view.state.doc;
  for (let i = 1; i <= doc.lines; i++) {
    const m = doc.line(i).text.match(/^[^%]*?\\(part|chapter|section|subsection|subsubsection)\*?(?:\[[^\]]*\])?\{(.*)/);
    if (!m || /^#\d/.test(m[2])) continue; // "#1" means a macro definition, not a heading
    let depth = 1, end = 0;
    for (; end < m[2].length; end++) { if (m[2][end] === '{') depth++; else if (m[2][end] === '}' && !--depth) break; }
    const title = m[2].slice(0, end).replace(/\\label\{[^}]*\}/g, '').replace(/\\[a-zA-Z]+\*?|[{}]/g, '').trim();
    const a = el('a', { textContent: title || '(untitled)', href: '#', onclick: (e) => { e.preventDefault(); openFile(open, i); } });
    a.style.setProperty('--depth', levels[m[1]]);
    items.push(a);
  }
  $('outline').replaceChildren(...(items.length ? items : [el('div', { className: 'none', textContent: 'No sections in this file' })]));
}

async function refreshProject() {
  project = await get('project');
  // Most recently edited paper first; archived copies last.
  const old = (f) => /(^|\/)(archive|old|backup)/i.test(f.path);
  const mains = project.files.filter((f) => f.main).sort((a, b) => old(a) - old(b) || b.edited - a.edited).map((f) => f.path);
  const cur = $('main').value || recall('main');
  $('main').replaceChildren(...mains.map((m) => el('option', { value: m, textContent: m })));
  if (mains.includes(cur)) $('main').value = cur;
  $('draft-box').hidden = !project.draft;
  refreshIndex().catch(() => {});
  drawFiles();
  extra.refresh();
}

$('new-file').onclick = async () => {
  const path = prompt('New file path, for example sections/methods.tex')?.trim();
  if (!path) return;
  try {
    await call('PUT', '/api/file', { path, content: '', version: null });
    await refreshProject(); await openFile(path);
  } catch (e) { say(e.status === 409 ? 'That file already exists' : e.message); }
};

// ---------- Compile ----------
let compiling = false, again = false;
async function compile() {
  clearTimeout(autoTimer);
  if (compiling) { again = true; return; }
  const main = $('main').value;
  if (!main) return say('No file with \\documentclass found');
  compiling = true;
  const btn = $('compile');
  btn.textContent = 'Stop'; btn.classList.add('busy');
  try {
    for (const p of docs.keys()) if (!(await save(p))) throw new Error('Save conflict: resolve it, then compile');
    say('Compiling…');
    const r = await call('POST', '/api/compile', { main, draft: $('draft').checked && !$('draft-box').hidden });
    if (main === $('main').value) {
      drawProblems(r);
      if (r.id) await loadPdf(main, r.id);
    }
    say(r.ok ? `Compiled in ${(r.ms / 1000).toFixed(1)} s${r.engine === 'pdflatex' ? '' : ` with ${r.engine}`}` : r.fresh ? 'Compiled with errors' : 'Compile failed');
  } catch (e) { say(e.message); }
  compiling = false;
  btn.textContent = 'Compile'; btn.classList.remove('busy');
  if (again) { again = false; compile(); }
}
$('compile').onclick = () => {
  if (!compiling) return compile();
  again = false;
  call('POST', '/api/stop', { main: $('main').value });
};

function drawProblems(r) {
  const errors = r.problems.filter((p) => p.level === 'error');
  const warnings = r.problems.filter((p) => p.level === 'warning');
  const boxes = r.problems.filter((p) => p.level === 'box');
  $('show-problems').classList.toggle('has-errors', errors.length > 0);
  $('show-problems').textContent = errors.length ? `${errors.length} error${errors.length > 1 ? 's' : ''}` : warnings.length ? `${warnings.length} warning${warnings.length > 1 ? 's' : ''}` : 'No problems';
  const fix = (p) => el('button', { className: 'fix', textContent: 'Fix with agent', onclick: async () => {
    if (p.file) await openFile(p.file, p.line ?? undefined);
    askAgent(`Fix this compile error${p.file ? ` in ${p.file}${p.line ? `, line ${p.line}` : ''}` : ''}: ${p.message}`);
  } });
  const withFix = (p) => (p.level === 'error' ? el('div', { className: 'problem' }, row(p), fix(p)) : row(p));
  const row = (p) => el('button', { className: `row ${p.level}`, onclick: () => p.file && openFile(p.file, p.line) },
    el('b', { textContent: p.level === 'error' ? 'Error: ' : p.level === 'warning' ? 'Warning: ' : '' }), p.message,
    el('span', { className: 'where', textContent: p.file ? `${p.file}${p.line ? `, line ${p.line}` : ''}` : '' }));
  $('problems').replaceChildren(el('div', { className: 'problems-head' }, el('b', { textContent: 'Problems' }), el('button', { className: 'quiet', id: 'hide-problems', textContent: 'Minimize', onclick: () => showProblems(false) })), ...[...errors, ...warnings].map(withFix),
    el('details', {}, el('summary', { textContent: `Layout notes (${boxes.length})` }), ...boxes.map(row)),
    el('details', {}, el('summary', { textContent: 'Raw log' }), el('pre', { textContent: r.log })));
  // Once you minimize or open the panel it stays that way. Until then it opens only for errors.
  const choice = recall('problems');
  $('problems').hidden = choice ? choice === 'min' : !errors.length;
}
function showProblems(on) { $('problems').hidden = !on; remember('problems', on ? 'open' : 'min'); }
$('show-problems').onclick = () => { if ($('problems').childElementCount) showProblems($('problems').hidden); };

// ---------- PDF ----------
let pdf = null; // { main, id, box, viewer, task }
let loadSeq = 0;
async function loadPdf(main, id) {
  if (pdf?.main === main && pdf.id === id) return;
  const seq = ++loadSeq;
  const url = `/api/pdf?${new URLSearchParams({ main, id })}`;
  // Fetch only the parts needed for visible pages: matters for big PDFs over SSH.
  const task = pdfjs.getDocument({ url, disableAutoFetch: true, disableStream: true, rangeChunkSize: 262144, cMapUrl: '/cmaps/', cMapPacked: true, standardFontDataUrl: '/standard_fonts/' });
  const doc = await task.promise;
  if (seq !== loadSeq) return void task.destroy();
  const old = pdf;
  const inner = el('div', { className: 'pdfViewer' });
  const box = el('div', { className: 'view' }, inner);
  box.style.visibility = 'hidden';
  $('pdf').append(box);
  const eventBus = new EventBus();
  const linkService = new PDFLinkService({ eventBus, externalLinkTarget: 2 });
  const findController = new PDFFindController({ eventBus, linkService });
  const viewer = new PDFViewer({ container: box, viewer: inner, eventBus, linkService, findController, removePageBorders: true });
  const count = ({ matchesCount: m }) => { if (pdf?.box === box) $('find-count').textContent = $('find').value ? (m.total ? `${m.current} of ${m.total}` : 'No matches') : ''; };
  eventBus.on('updatefindmatchescount', count); eventBus.on('updatefindcontrolstate', count);
  linkService.setViewer(viewer);
  const next = { main, id, box, viewer, task, eventBus };
  // Build the new view behind the old one and swap once it has drawn, so there is no flash.
  await new Promise((done) => {
    eventBus.on('pagesinit', () => {
      const keep = old?.main === main;
      viewer.currentScaleValue = keep ? old.viewer.currentScaleValue : recall('zoom') ?? 'page-width';
      if (keep) { box.scrollTop = old.box.scrollTop; box.scrollLeft = old.box.scrollLeft; }
    });
    eventBus.on('pagerendered', done, { once: true });
    setTimeout(done, 8000);
    viewer.setDocument(doc); linkService.setDocument(doc);
  });
  if (seq !== loadSeq) { box.remove(); return void task.destroy(); }
  if (old?.main === main) box.scrollTop = old.box.scrollTop;
  box.style.visibility = '';
  pdf = next;
  if (old) { old.box.remove(); old.task.destroy(); }
  $('pdf-empty').hidden = true;
  $('open-pdf').hidden = false; $('open-pdf').href = url;
  const info = () => { $('page-info').textContent = `Page ${viewer.currentPageNumber} of ${doc.numPages}`; };
  eventBus.on('pagechanging', info); info();
  box.addEventListener('dblclick', (e) => showInSource(e, next));
}

function findInPdf(again, back) {
  if (!pdf) return;
  pdf.eventBus.dispatch('find', { source: window, type: again ? 'again' : '', query: $('find').value, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: back, matchDiacritics: false });
  if (!$('find').value) $('find-count').textContent = '';
}
$('find').oninput = () => findInPdf(false, false);
$('find').onkeydown = (e) => {
  if (e.key === 'Enter') { e.preventDefault(); findInPdf(true, e.shiftKey); }
  if (e.key === 'Escape') { $('find').value = ''; findInPdf(false, false); }
};

async function showInSource(e, p) {
  const page = e.target.closest('.page'); if (!page) return false;
  const n = +page.dataset.pageNumber, pv = p.viewer.getPageView(n - 1);
  const r = page.getBoundingClientRect();
  const [x, y] = pv.viewport.convertToPdfPoint(e.clientX - r.left, e.clientY - r.top);
  const [x0, , , y1] = pv.viewport.viewBox;
  try {
    const s = await get('synctex/edit', { main: p.main, id: p.id, page: n, x: x - x0, y: y1 - y });
    getSelection().removeAllRanges();
    await openFile(s.path, s.line);
    return open === s.path;
  } catch (err) { say(err.message); return false; }
}

pdfSelectionBar($('pdf-pane'), (text, at) => {
  const source = async () => !!pdf && showInSource(at, pdf);
  return [
    ['Comment', 'Comment on the source of this', async () => { if (await source()) { const l = view.state.doc.lineAt(view.state.selection.main.head); view.dispatch({ selection: { anchor: l.from, head: l.to } }); extra.compose(); } }],
    ['Go to source', 'Show where this is written', source],
    ['Copy', 'Copy the text', () => navigator.clipboard.writeText(text)],
  ];
});

async function showInPdf() {
  if (!pdf || !open) return say('Compile first');
  const p = pdf;
  try {
    const s = await get('synctex/view', { main: p.main, id: p.id, path: open, line: view.state.doc.lineAt(view.state.selection.main.head).number });
    const pv = p.viewer.getPageView(s.page - 1), k = pv.viewport.scale;
    const div = pv.div;
    // Figures report their unscaled size, so keep the highlight inside the page.
    const h = s.h * k > 60 ? 12 : Math.max(s.h * k, 12);
    const top = Math.max(0, s.y * k - h), left = Math.max(0, s.x * k);
    p.box.scrollTop = div.offsetTop + top - p.box.clientHeight / 3;
    const mark = el('div', { className: 'mark' });
    Object.assign(mark.style, { left: `${left}px`, top: `${top}px`, width: `${Math.min(Math.max(s.w * k, 40), div.clientWidth - left)}px`, height: `${h}px` });
    div.append(mark); setTimeout(() => mark.remove(), 2300);
  } catch (e) { say(e.message); }
}
$('to-pdf').onclick = showInPdf;

const zoom = (v) => { if (!pdf) return; if (typeof v === 'string') pdf.viewer.currentScaleValue = v; else pdf.viewer.currentScale = Math.min(6, Math.max(0.2, pdf.viewer.currentScale * v)); remember('zoom', pdf.viewer.currentScaleValue); };
$('zoom-in').onclick = () => zoom(1.15);
$('zoom-out').onclick = () => zoom(1 / 1.15);
$('zoom-fit').onclick = () => zoom('page-width');
let fitTimer;
new ResizeObserver(() => { clearTimeout(fitTimer); fitTimer = setTimeout(() => { if (pdf?.viewer.currentScaleValue === 'page-width') pdf.viewer.currentScaleValue = 'page-width'; }, 120); }).observe($('pdf'));

async function loadLatest() {
  const main = $('main').value; if (!main) return;
  const { id } = await get('latest', { main });
  if (id) await loadPdf(main, id);
  else {
    loadSeq++;
    if (pdf) { pdf.box.remove(); pdf.task.destroy(); pdf = null; }
    $('pdf-empty').hidden = false; $('open-pdf').hidden = true; $('page-info').textContent = '';
  }
}
$('main').onchange = () => { remember('main', $('main').value); $('problems').hidden = true; $('problems').replaceChildren(); $('show-problems').textContent = 'Problems'; $('show-problems').classList.remove('has-errors'); refreshIndex().catch(() => {}); loadLatest().catch((e) => say(e.message)); };

// ---------- Layout ----------
for (const d of document.querySelectorAll('.divider')) {
  const pane = $(d.dataset.for);
  const dir = d.dataset.side === 'right' ? -1 : 1;
  d.onpointerdown = (e) => {
    const x0 = e.clientX, w0 = pane.offsetWidth;
    d.setPointerCapture(e.pointerId); d.classList.add('drag');
    d.onpointermove = (m) => { pane.style.width = `${Math.max(140, w0 + dir * (m.clientX - x0))}px`; };
    d.onpointerup = () => { d.onpointermove = null; d.classList.remove('drag'); remember(`w-${pane.id}`, pane.style.width); };
  };
}
$('toggle-side').onclick = () => { $('side').hidden = !$('side').hidden; };
$('draft').onchange = () => { remember('draft', $('draft').checked ? '1' : ''); compile(); };
$('auto').onchange = () => remember('auto', $('auto').checked ? '1' : '');
addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'Enter') && !e.defaultPrevented) { e.preventDefault(); compile(); }
});
addEventListener('beforeunload', (e) => { if ([...docs.values()].some((d) => d.dirty)) { save(open); e.preventDefault(); } });
addEventListener('focus', () => { if (project) { refreshProject().catch(() => {}); checkDisk().catch(() => {}); } });

// ---------- Sync ----------
async function openSync() {
  $('sync-error').textContent = ''; $('sync-files').replaceChildren(); $('sync-go').disabled = true;
  $('sync-info').textContent = 'Checking…';
  if (!$('sync-dialog').open) $('sync-dialog').showModal();
  try {
    for (const p of docs.keys()) if (!(await save(p))) throw new Error('Resolve the save conflict first');
    const s = await get('sync');
    if (!s.repo) throw new Error('This folder is not a git repository');
    $('sync-info').textContent = (s.files.length ? `Commit the ticked files to “${s.branch}”, then pull and push.` : 'No changed files. Sync will pull and push.') + (s.ahead ? ` ${s.ahead} earlier commit${s.ahead > 1 ? 's' : ''} will also be pushed.` : '');
    $('sync-files').replaceChildren(...s.files.map((f) => el('label', {}, el('input', { type: 'checkbox', value: f.path, checked: true }), ` ${f.path} `, el('small', { textContent: f.kind }))));
    $('sync-label').hidden = !s.files.length;
    if (!$('sync-message').value) $('sync-message').value = `Edit ${(open ?? 'paper').split('/').at(-1)}`;
    $('sync-go').disabled = false;
    if (s.files.length) $('sync-message').select();
  } catch (e) { $('sync-info').textContent = ''; $('sync-error').textContent = e.message; }
}
$('sync').onclick = openSync;
$('sync-cancel').onclick = () => $('sync-dialog').close();
$('sync-dialog').querySelector('form').onsubmit = async (e) => {
  e.preventDefault();
  if ($('sync-go').disabled) return;
  $('sync-go').disabled = true; $('sync-go').textContent = 'Syncing…'; $('sync-error').textContent = '';
  try {
    const paths = [...$('sync-files').querySelectorAll('input:checked')].map((i) => i.value);
    const r = await call('POST', '/api/sync', { message: $('sync-message').value, paths });
    $('sync-dialog').close(); $('sync-message').value = '';
    say(r.pushed || r.pulled ? `Synced: ${r.pushed} sent, ${r.pulled} received` : 'Already up to date');
    if (r.pulled) { await refreshProject(); await checkDisk(); compile(); }
  } catch (err) { $('sync-error').textContent = err.message; }
  $('sync-go').disabled = false; $('sync-go').textContent = 'Sync';
};

// ---------- Agent ----------
const mod = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';
const KEYS = [['S', 'Compile'], ['B', 'Bold'], ['I', 'Italic'], ['/', 'Comment or uncomment lines'], ['F', 'Find and replace'], ['J', 'Show this line in the PDF'], ['Shift+F', 'Search all files'], ['K', 'Ask the agent'], ['Z', 'Undo']];
const alt = mod === '⌘' ? '⌥' : 'Alt+';
$('help-keys').replaceChildren(...[...KEYS.map(([k, d]) => [mod + k, d]), ['Tab', 'Accept a suggestion'], [`${alt}1 to ${alt}9`, 'Go to a file tab'], [`${alt}[ and ${alt}]`, 'Previous or next file tab'], [`${alt}+ and ${alt}−`, 'Larger or smaller editor text'], [`${alt}0`, 'Reset the editor text size'], [`${alt}M`, 'Comment on the selection'], [`${alt}P`, 'Find papers'], ['Double-click the PDF', 'Go to the source'], ['/ in the agent box', 'Claude commands'], ['↑ in the agent box', 'Earlier messages'], ['Esc in the agent box', 'Stop the agent']].map(([k, d]) => el('tr', {}, el('th', { textContent: k }), el('td', { textContent: d }))));
$('font-up').title = `Larger text (${alt}+)`; $('font-down').title = `Smaller text (${alt}−)`;
$('help').onclick = () => $('help-dialog').showModal();
for (const b of document.querySelectorAll('[data-key]')) b.title = `${b.textContent.trim()} (${mod}${b.dataset.key})`;

function showAgent(on) {
  document.body.classList.toggle('with-agent', on);
  remember('agent-open', on ? '1' : '0');
}
function focusAgent() { showAgent(true); $('ask-text').focus(); }
$('toggle-agent').onclick = () => (document.body.classList.contains('with-agent') ? showAgent(false) : focusAgent());
$('agent-name').onchange = () => remember('agent', $('agent-name').value);

function selected() {
  const s = view.state.selection.main;
  if (s.empty) return null;
  return { from: view.state.doc.lineAt(s.from).number, to: view.state.doc.lineAt(s.to).number, selection: view.state.sliceDoc(s.from, s.to) };
}
function drawContext() {
  if (!open) return;
  extra?.preview();
  const s = selected(), name = open.split('/').at(-1);
  $('ask-context').textContent = s ? `Selected: ${name}, ${s.from === s.to ? `line ${s.from}` : `lines ${s.from}–${s.to}`}` : `Open file: ${name}`;
  $('ask-context').classList.toggle('on', !!s);
}

let agentView = { running: false, turns: [] }, agentTimer, drawn = '';
const note = (m) => { $('ask-note').textContent = m; };

async function pollAgent() {
  clearTimeout(agentTimer);
  const was = agentView.running;
  try { agentView = await get('agent'); drawChat(); } catch (e) { note(e.message); }
  if (agentView.running) agentTimer = setTimeout(pollAgent, 700);
  else if (was) {
    note('');
    await refreshProject().catch(() => {});
    await checkDisk().catch(() => {});
    if (agentView.turns.at(-1)?.files.length) compile();
  }
}

/** A picture of the PDF page on screen, so the agent can see layout and figures. */
async function pageContext() {
  if (!pdf) return {};
  const doc = pdf.viewer.pdfDocument, out = { page: pdf.viewer.currentPageNumber, pages: doc.numPages };
  if (!$('ask-page').checked) return out;
  const page = await doc.getPage(out.page);
  const viewport = page.getViewport({ scale: Math.min(2, 1400 / page.getViewport({ scale: 1 }).width) });
  const canvas = el('canvas', { width: viewport.width, height: viewport.height });
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  return { ...out, pageImage: canvas.toDataURL('image/png').split(',')[1] };
}
function askAgent(text) {
  showAgent(true);
  if (agentView.running) return note('The agent is still working');
  $('ask-text').value = text;
  send();
}

async function send() {
  const text = $('ask-text').value.trim();
  if (!text || agentView.running) return;
  $('ask-menu').hidden = true; historyAt = -1;
  if (/^\/(clear|new)$/.test(text)) { $('ask-text').value = ''; return $('agent-reset').onclick(); }
  try {
    for (const p of docs.keys()) if (!(await save(p))) throw new Error('Resolve the save conflict first');
    const line = view.state.doc.lineAt(view.state.selection.main.head).number;
    await call('POST', '/api/agent', { agent: $('agent-name').value, text, context: { main: $('main').value, path: open, line, ...selected(), ...(await pageContext()) } });
    $('ask-text').value = ''; note('');
    await pollAgent();
    $('chat').scrollTop = $('chat').scrollHeight;
  } catch (e) { note(e.message); }
}
$('ask').onsubmit = (e) => { e.preventDefault(); if (agentView.running) call('POST', '/api/agent/stop', {}).catch((x) => note(x.message)); else send(); };
// Type / for Claude's own commands. The list comes from Claude after its first reply.
let menuAt = 0, historyAt = -1;
const commandList = () => ($('agent-name').value === 'claude' ? agentView.commands ?? [] : []).concat('clear').filter((c, i, a) => a.indexOf(c) === i);
function drawMenu() {
  const m = $('ask-text').value.match(/^\/(\S*)$/), q = m?.[1].toLowerCase();
  const hits = m ? commandList().filter((c) => c.toLowerCase().includes(q)).sort((a, b) => b.toLowerCase().startsWith(q) - a.toLowerCase().startsWith(q)).slice(0, 50) : [];
  $('ask-menu').hidden = !hits.length;
  menuAt = Math.min(menuAt, Math.max(0, hits.length - 1));
  $('ask-menu').replaceChildren(...hits.map((c, i) => el('div', { role: 'option', className: i === menuAt ? 'on' : '', textContent: `/${c}`, onmousedown: (e) => { e.preventDefault(); pickCommand(c); } })));
  $('ask-menu').querySelector('.on')?.scrollIntoView({ block: 'nearest' });
}
function pickCommand(c) { $('ask-text').value = `/${c} `; menuAt = 0; drawMenu(); }
$('ask-text').oninput = () => { menuAt = 0; historyAt = -1; drawMenu(); };
$('ask-text').onblur = () => { $('ask-menu').hidden = true; };
$('ask-text').addEventListener('keydown', (e) => {
  const box = $('ask-text');
  if (!$('ask-menu').hidden) {
    const hits = [...$('ask-menu').children], stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { stop(); menuAt = (menuAt + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; return drawMenu(); }
    if (e.key === 'Tab' || (e.key === 'Enter' && hits[menuAt].textContent !== box.value)) { stop(); return pickCommand(hits[menuAt].textContent.slice(1)); }
    if (e.key === 'Escape') { stop(); $('ask-menu').hidden = true; return; }
  }
  // Up and down step through earlier messages, as in a terminal.
  const past = agentView.turns.map((t) => t.text).reverse();
  if ((e.key === 'ArrowUp' && (!box.value || historyAt >= 0) && historyAt < past.length - 1) || (e.key === 'ArrowDown' && historyAt >= 0)) {
    e.preventDefault(); historyAt += e.key === 'ArrowUp' ? 1 : -1; box.value = past[historyAt] ?? '';
  }
  if (e.key === 'Escape' && agentView.running) call('POST', '/api/agent/stop', {}).catch((x) => note(x.message));
});
$('agent-terminal').onclick = async () => {
  const c = agentView.terminal?.[$('agent-name').value];
  if (!c) return;
  try { await navigator.clipboard.writeText(c); note('Copied. Paste it into a terminal to continue there.'); } catch { prompt('Run this in a terminal to continue there:', c); }
};

$('ask-text').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.stopPropagation(); send(); } };
$('agent-reset').onclick = async () => {
  if (agentView.turns.length && !confirm('Start a new chat? This clears the messages and the accept/reject list. Your files stay as they are.')) return;
  try { await call('POST', '/api/agent/reset', {}); await pollAgent(); } catch (e) { note(e.message); }
};

let recompileTimer;
async function decide(turn, file, hunk, accept) {
  try {
    if (!accept) for (const p of docs.keys()) if (!(await save(p))) throw new Error('Resolve the save conflict first');
    await call('POST', '/api/agent/decide', { turn, file, hunk, accept });
    note('');
  } catch (e) { note(e.message); }
  await pollAgent();
  if (!accept) {
    await refreshProject().catch(() => {}); await checkDisk().catch(() => {});
    clearTimeout(recompileTimer); recompileTimer = setTimeout(compile, 1500);
  }
}

/** Word-level view of a change, with long unchanged stretches shortened. */
function wordDiff(a, b) {
  const parts = diffWordsWithSpace(a, b);
  return parts.map((p, i) => {
    if (p.added) return el('ins', { textContent: p.value });
    if (p.removed) return el('del', { textContent: p.value });
    if (p.value.length < 140) return p.value;
    return (i ? p.value.slice(0, 50) : '') + ' … ' + (i < parts.length - 1 ? p.value.slice(-50) : '');
  });
}

const DONE = { accepted: 'Accepted', rejected: 'Rejected' };
function choice(t, f, k, status) {
  if (DONE[status]) return el('span', { className: 'decided', textContent: DONE[status] });
  const row = el('span', { className: 'choice' }, el('button', { textContent: 'Accept', onclick: () => decide(t.id, f.path, k, true) }));
  if (f.reviewable) row.append(el('button', { textContent: 'Reject', className: 'no', onclick: () => decide(t.id, f.path, k, false) }));
  return row;
}

function drawFile(t, f) {
  const left = f.hunks.filter((h) => h.status === 'pending').length;
  const head = el('div', { className: 'file-head' }, el('b', { textContent: f.path.split('/').at(-1), title: f.path }));
  const box = el('div', { className: 'file' }, head);
  if (f.kind !== 'changed' || !f.reviewable) {
    head.append(el('span', { className: 'decided', textContent: f.kind === 'created' ? 'New file' : f.kind === 'deleted' ? 'Deleted' : 'Changed' }), choice(t, f, null, f.status));
    if (f.preview) box.append(el('div', { className: 'hunk' }, el('div', { className: 'diff' }, el('ins', { textContent: f.preview }))));
    return box;
  }
  if (left > 1) head.append(el('span', { className: 'choice' }, el('button', { textContent: 'Accept all', onclick: () => decide(t.id, f.path, null, true) }), el('button', { textContent: 'Reject all', className: 'no', onclick: () => decide(t.id, f.path, null, false) })));
  f.hunks.forEach((h, k) => box.append(el('div', { className: `hunk ${h.status}` },
    el('div', { className: 'diff' }, ...wordDiff(h.oldText, h.newText)),
    el('div', { className: 'hunk-foot' }, el('button', { className: 'quiet', textContent: `Line ${h.line}`, title: 'Show in the editor', onclick: () => openFile(f.path, h.line) }), choice(t, f, k, h.status)))));
  return box;
}

function drawChat() {
  $('ask-send').textContent = agentView.running ? 'Stop' : 'Send';
  $('ask-send').classList.toggle('busy', agentView.running);
  const key = JSON.stringify(agentView);
  if (key === drawn) return;
  drawn = key;
  const c = $('chat'), stick = c.scrollHeight - c.scrollTop - c.clientHeight < 60, top = c.scrollTop;
  const name = { claude: 'Claude', codex: 'Codex' };
  c.replaceChildren(...agentView.turns.flatMap((t) => {
    const steps = t.items.filter((i) => i.kind === 'step'), live = t.status === 'running';
    const out = [el('div', { className: 'you' }, t.selection ? el('small', { textContent: `${t.selection.path.split('/').at(-1)}, ${t.selection.from === t.selection.to ? `line ${t.selection.from}` : `lines ${t.selection.from}–${t.selection.to}`}` }) : '', t.text)];
    const reply = el('div', { className: 'reply' }, el('b', { textContent: name[t.agent] }));
    if (steps.length && !live) reply.append(el('details', {}, el('summary', { textContent: `${steps.length} step${steps.length > 1 ? 's' : ''}` }), ...steps.map((s) => el('div', { className: 'step', textContent: s.text }))));
    for (const i of t.items) if (i.kind === 'text') reply.append(el('p', { textContent: i.text }));
    if (live) reply.append(el('div', { className: 'step live', textContent: `${steps.at(-1)?.text ?? 'Starting'}…` }));
    if (t.status === 'stopped') reply.append(el('div', { className: 'step', textContent: 'Stopped' }));
    if (t.status === 'failed') reply.append(el('div', { className: 'bad', textContent: t.error }));
    reply.append(...t.files.map((f) => drawFile(t, f)));
    return [...out, reply];
  }));
  if (!agentView.turns.length) c.append(el('div', { className: 'none', textContent: 'Select text in the editor and ask for a change, such as “tighten this paragraph”. You accept or reject each edit here.' }));
  c.scrollTop = stick ? c.scrollHeight : top;
}

// ---------- Shared with features.js ----------
async function saveAll() { for (const p of docs.keys()) if (!(await save(p))) throw new Error('Resolve the save conflict first'); }
/** Drop a file that no longer has this name. Returns whether it was the one open. */
function forget(path) {
  const was = path === open;
  tabs = tabs.filter((t) => t !== path);
  docs.delete(path);
  if (was) { open = null; view.setState(EditorState.create({ extensions: [EditorState.readOnly.of(true)] })); }
  drawTabs();
  return was;
}
const openAny = async () => { const next = tabs.at(-1) ?? $('main').value; if (next) await openFile(next); else drawFiles(); };
async function afterDiskChange() { await refreshProject(); await checkDisk(); compile(); }
async function restore(path, content) {
  await openFile(path);
  const d = docs.get(path);
  if (!(await save(path))) throw new Error('Resolve the save conflict first');
  const r = await call('PUT', '/api/file', { path, content, version: d.version, restore: true });
  applyDisk(path, { content, version: r.version });
}
function insert(text, at = view.state.selection.main.head) {
  const line = view.state.doc.lineAt(at);
  const from = line.text.trim() ? line.to : line.from;
  view.dispatch({ changes: { from, insert: `${line.text.trim() ? '\n' : ''}${text}` }, scrollIntoView: true, userEvent: 'input' });
  view.focus();
}
/** Draw the first page of a PDF into a canvas. */
async function drawPdf(url, canvas) {
  const task = pdfjs.getDocument({ url, cMapUrl: '/cmaps/', cMapPacked: true, standardFontDataUrl: '/standard_fonts/' });
  const page = await (await task.promise).getPage(1);
  const natural = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(3, 900 / natural.width) });
  Object.assign(canvas, { width: viewport.width, height: viewport.height });
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  task.destroy();
}
extra = features({
  drawPdf, checkDisk, compile,
  $, el, get, call, say, openFile, refreshProject, saveAll, wordDiff, askAgent, forget, openAny, restore, insert, afterDiskChange,
  openPath: () => open, files: () => project.files, docText: () => view.state.doc.toString(),
  mark: (ranges) => view.dispatch({ effects: setMarks.of(ranges) }),
  selection: () => view.state.selection.main,
  lineAt: (pos) => view.state.doc.lineAt(pos),
  select: (from, to) => { view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) }); view.focus(); }, text: (path) => stateOf(path).sliceDoc(),
  posAt: (x, y) => view.posAtCoords({ x, y }) ?? undefined, mainChanged: () => $('main').onchange(),
});

(async () => {
  const p = await get('project');
  store = `texnook:${p.root}:`; project = p;
  $('project').textContent = p.name; $('project').title = p.root; document.title = p.name;
  for (const id of ['side', 'edit-pane', 'agent-pane']) if (recall(`w-${id}`)) $(id).style.width = recall(`w-${id}`);
  $('auto').checked = !!recall('auto');
  $('draft').checked = !!recall('draft');
  if (recall('agent')) $('agent-name').value = recall('agent');
  showAgent(recall('agent-open') !== '0' && (recall('agent-open') === '1' || innerWidth >= 1300));
  pollAgent();
  await refreshProject();
  const first = recall('open');
  try { tabs = JSON.parse(recall('tabs') ?? '[]').filter((t) => p.files.some((f) => f.path === t)); } catch { tabs = []; }
  const start = p.files.some((f) => f.path === first) ? first : $('main').value;
  if (start) await openFile(start);
  await loadLatest();
})().catch((e) => say(e.message));
