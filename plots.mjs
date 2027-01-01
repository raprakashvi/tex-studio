// The plot builder: reads a table of data and writes pgfplots code for it.
// Each figure keeps its settings on its first line, so it can be opened and changed later.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { safePath } from './lib.mjs';
import { latexmk, texEnv, engineFor } from './paper.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const MARK = '% texnook-plot: ';
const DATA = /\.(csv|tsv|txt|dat)$/i;

/** Rows of cells from CSV, TSV or semicolon-separated text, with quoted cells. */
export function parseTable(text) {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const first = src.split('\n').find((l) => l.trim() && !l.startsWith('#')) ?? '';
  const sep = ['\t', ';', ','].map((s) => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  const end = () => { row.push(cell.trim()); cell = ''; };
  const line = () => { end(); if (row.some(Boolean) && !row[0].startsWith('#')) rows.push(row); row = []; };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) { if (c !== '"') cell += c; else if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) quoted = true;
    else if (c === sep) end();
    else if (c === '\n') line();
    else cell += c;
  }
  if (cell || row.length) line();
  if (rows.length < 2) throw fail(400, 'The data needs a header row and at least one row of values');
  if (rows.length > 5001) throw fail(400, 'Too many rows to plot in LaTeX (5000 at most). Summarise the data first');
  const columns = rows[0].map((h, i) => h || `column ${i + 1}`);
  const body = rows.slice(1).map((r) => columns.map((_, i) => r[i] ?? ''));
  const numeric = columns.map((_, i) => body.some((r) => r[i] !== '') && body.every((r) => r[i] === '' || /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(r[i])));
  return { columns, rows: body, numeric, sep };
}

const escape = (s) => s.replace(/[\\{}$&#^_%~]/g, (c) => ({ '\\': '\\textbackslash{}', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}' }[c] ?? `\\${c}`));

/** A comma-separated copy that pgfplots reads safely, or null if the original is already fine. */
export function cleanCopy(text, t) {
  if (t.sep === ',' && !/["%#\\{}&_$^~]/.test(text)) return null;
  const cell = (v, i) => { const s = t.numeric[i] ? v : escape(v); return /,/.test(s) ? `{${s}}` : s; };
  return `${[t.columns.map((_, i) => `c${i}`), ...t.rows.map((r) => r.map(cell))].map((r) => r.join(',')).join('\n')}\n`;
}

const TYPES = { line: 'mark=*, mark size=1.5pt, thick', scatter: 'only marks, mark size=1.8pt', bar: '' };

/** Check the settings and keep only what is used. */
export function readSpec(s, t) {
  const text = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ').slice(0, 300);
  const col = (v) => (Number.isInteger(v) && v >= 0 && v < t.columns.length ? v : null);
  if (!Object.hasOwn(TYPES, s.type)) throw fail(400, 'Choose a kind of plot');
  const x = col(s.x);
  if (x === null) throw fail(400, 'Choose the column for the x axis');
  const ys = (Array.isArray(s.ys) ? s.ys : []).slice(0, 8).map((y) => ({ col: col(y.col), err: col(y.err), label: text(y.label) }));
  if (!ys.length || ys.some((y) => y.col === null)) throw fail(400, 'Tick at least one column to plot');
  for (const y of ys) for (const c of [y.col, y.err]) if (c !== null && !t.numeric[c]) throw fail(400, `“${t.columns[c]}” has values that are not numbers`);
  const width = Math.min(1, Math.max(0.3, +s.width || 0.8));
  return { type: s.type, x, ys, xlabel: text(s.xlabel), ylabel: text(s.ylabel), caption: text(s.caption), width, logx: !!s.logx, logy: !!s.logy, grid: !!s.grid };
}

/** The tikzpicture. `data` is the table's path as LaTeX will read it. */
export function plotCode(spec, t, data) {
  // A bar chart, or text on the x axis, spaces the rows evenly and names each one.
  const names = spec.type === 'bar' || !t.numeric[spec.x];
  const axis = [
    `width=${spec.width}\\linewidth`, `height=${+(spec.width * 0.65).toFixed(3)}\\linewidth`,
    spec.xlabel && `xlabel={${spec.xlabel}}`, spec.ylabel && `ylabel={${spec.ylabel}}`,
    names && `table/col sep=comma, xtick=data, xticklabels from table={${data}}{[index]${spec.x}}, x tick label style={font=\\small}`,
    spec.type === 'bar' && `ybar, ${spec.logy ? 'log origin=infty' : 'ymin=0'}, bar width=${Math.max(2, Math.min(14, Math.round(160 / (t.rows.length * spec.ys.length))))}pt, enlarge x limits=${t.rows.length > 1 ? +(0.6 / t.rows.length).toFixed(3) : 0.5}`,
    spec.logx && !names && 'xmode=log', spec.logy && 'ymode=log',
    spec.grid && 'grid=major, grid style={black!12}',
    spec.ys.some((y) => y.label) && 'legend style={font=\\small, draw=none, at={(0.5,1.03)}, anchor=south}, legend columns=-1',
  ].filter(Boolean).join(',\n  ');
  const plots = spec.ys.map((y) => {
    const options = [TYPES[spec.type], y.err !== null && 'error bars/.cd, y dir=both, y explicit'].filter(Boolean).join(', ');
    const columns = [names ? 'x expr=\\coordindex' : `x index=${spec.x}`, `y index=${y.col}`, y.err !== null && `y error index=${y.err}`].filter(Boolean).join(', ');
    const legend = spec.ys.some((z) => z.label) ? `\n\\addlegendentry{${y.label}}` : '';
    return `\\addplot+[${options}]\n  table[col sep=comma, ${columns}] {${data}};${legend}`;
  });
  return `\\begin{tikzpicture}\n\\begin{axis}[\n  ${axis}]\n${plots.join('\n')}\n\\end{axis}\n\\end{tikzpicture}\n`;
}

export function createPlots({ root, cache, write, history }) {
  const inProject = (rel) => { try { return safePath(root, rel); } catch (e) { throw fail(400, e.message); } };
  const mainDir = (main) => (path.posix.dirname(main) === '.' ? '' : `${path.posix.dirname(main)}/`);

  /** The data, from a file of the project or pasted text, and where LaTeX will find it. */
  async function load({ main, name, file, data }) {
    if (!/^[\w-]{1,60}$/.test(name ?? '')) throw fail(400, 'Give the plot a short name using letters, numbers, - or _');
    let text = data, source = null;
    if (file) {
      if (!DATA.test(file)) throw fail(400, 'Choose a .csv, .tsv or .txt file');
      text = await fsp.readFile(inProject(file), 'utf8').catch(() => { throw fail(404, `${file} was not found`); });
      source = file;
    }
    if (typeof text !== 'string' || !text.trim()) throw fail(400, 'Choose a data file or paste some data');
    if (text.length > 2e6) throw fail(400, 'The data is too large to plot in LaTeX');
    const t = parseTable(text);
    const copy = cleanCopy(text, t);
    // Use the user's own file when possible, so that new data updates the figure.
    const own = source && copy === null && source.startsWith(mainDir(main));
    const saved = own ? source : `${mainDir(main)}data/${name}.csv`;
    return { t, source, save: own ? null : { path: saved, content: copy ?? `${text.replace(/\r\n?/g, '\n').trimEnd()}\n` }, latex: saved.slice(mainDir(main).length) };
  }

  async function columns(b) {
    const { t } = await load({ ...b, name: 'x' });
    return { columns: t.columns, numeric: t.numeric, rows: t.rows.length };
  }

  /** Compile the figure alone, without touching the project. */
  async function preview(b) {
    const d = await load(b), spec = readSpec(b.spec ?? {}, d.t);
    const dir = path.join(cache, 'plot');
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.mkdir(path.join(dir, 'out'), { recursive: true });
    if (d.save) { const at = path.join(dir, d.latex); await fsp.mkdir(path.dirname(at), { recursive: true }); await fsp.writeFile(at, d.save.content); }
    const file = path.join(dir, 'preview.tex');
    await fsp.writeFile(file, `\\documentclass[border=4pt]{standalone}\n\\usepackage{pgfplots}\n\\pgfplotsset{compat=newest}\n\\begin{document}\n${plotCode(spec, d.t, d.latex)}\\end{document}\n`);
    const r = await latexmk({ cwd: root, file, outdir: path.join(dir, 'out'), engine: await engineFor(root, b.main), env: texEnv(root, b.main, [dir]) });
    const pdf = path.join(dir, 'out', 'preview.pdf');
    if (r.code !== 0 || !fs.existsSync(pdf)) {
      const log = await fsp.readFile(path.join(dir, 'out', 'preview.log'), 'utf8').catch(() => r.tail);
      throw fail(422, `LaTeX could not draw this: ${log.split('\n').find((l) => /^!|\.tex:\d+:/.test(l))?.replace(/^.*?:\d+: |^! /, '') ?? 'see your labels for unmatched braces or $ signs'}`);
    }
    return { ok: true };
  }

  const figurePath = (main, name) => `${mainDir(main)}figures/${name}.tex`;
  const stored = (code) => { try { return code.startsWith(MARK) ? JSON.parse(code.slice(MARK.length, code.indexOf('\n'))) : null; } catch { return null; } };
  const render = (b, spec, d) => `${MARK}${JSON.stringify({ spec, file: d.source ?? d.save.path })}\n${plotCode(spec, d.t, d.latex)}`;

  /** Write figures/<name>.tex, its data, and load pgfplots in the main file if asked. */
  async function save(b) {
    const d = await load(b), spec = readSpec(b.spec ?? {}, d.t);
    const rel = figurePath(b.main, b.name), full = inProject(rel);
    const old = await fsp.readFile(full, 'utf8').catch(() => null);
    if (old !== null && !stored(old)) throw fail(409, `${rel} already exists and was not made here. Choose another name`);
    if (old !== null && !b.replace) throw fail(409, `A plot called ${b.name} already exists. Open it to change it, or choose another name`);
    if (d.save) {
      const at = inProject(d.save.path);
      const had = await fsp.readFile(at, 'utf8').catch(() => null);
      if (had !== null && had !== d.save.content) {
        if (!b.replace) throw fail(409, `${d.save.path} already holds different data. Choose another name`);
        history.record(d.save.path, had, 'save');
      }
      await fsp.mkdir(path.dirname(at), { recursive: true });
      await write(at, d.save.content);
    }
    if (old !== null) history.record(rel, old, 'save');
    await fsp.mkdir(path.dirname(full), { recursive: true });
    await write(full, render(b, spec, d));
    const preamble = b.addPackage ? await addPackage(b.main) : false;
    const input = rel.slice(mainDir(b.main).length);
    const block = `\\begin{figure}[t]\n  \\centering\n  \\input{${input}}\n  \\caption{${spec.caption}}\n  \\label{fig:${b.name}}\n\\end{figure}\n`;
    return { path: rel, input, block, preamble };
  }

  async function addPackage(main) {
    const full = inProject(main), text = await fsp.readFile(full, 'utf8');
    const head = text.split('\\begin{document}')[0].replace(/(^|[^\\])%.*$/gm, '$1');
    const at = text.search(/^[^%\n]*\\begin\{document\}/m);
    if (/\\(usepackage|RequirePackage)(\[[^\]]*\])?\{[^}]*\bpgfplots\b/.test(head) || at < 0) return false;
    history.record(main, text, 'save');
    await write(full, `${text.slice(0, at)}\\usepackage{pgfplots}\n\\pgfplotsset{compat=newest}\n${text.slice(at)}`);
    return true;
  }

  /** The plots made here, with whether each was since edited by hand. */
  async function list(main, files) {
    const out = [];
    for (const f of files) {
      if (!f.path.endsWith('.tex') || !f.path.startsWith(`${mainDir(main)}figures/`)) continue;
      const code = await fsp.readFile(path.join(root, f.path), 'utf8').catch(() => '');
      const m = stored(code);
      if (!m) continue;
      const name = path.posix.basename(f.path, '.tex');
      let edited = true;
      try { const d = await load({ main, name, file: m.file }); edited = plotCode(m.spec, d.t, d.latex) !== code.slice(code.indexOf('\n') + 1); } catch {}
      out.push({ name, file: m.file, spec: m.spec, edited });
    }
    return out;
  }

  return { columns, preview, save, list, pdf: () => path.join(cache, 'plot', 'out', 'preview.pdf') };
}
