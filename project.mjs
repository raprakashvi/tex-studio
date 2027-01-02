// Reads the project to feed autocomplete: citations, labels, commands and files used by one main document.
import fs from 'node:fs';
import path from 'node:path';

const strip = (s) => s.replace(/(^|[^\\])%.*$/gm, '$1');
const plain = (s) => s.replace(/\\((?:La|Bib)?TeX)\b\s*/g, '$1').replace(/\\["'`^~=.][{]?([a-zA-Z])[}]?/g, '$1').replace(/\\[a-zA-Z]+\s*/g, '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();

/** Parse BibTeX entries, tolerating nested braces and quoted values. */
export function parseBib(text) {
  const out = [];
  for (const m of text.matchAll(/@(\w+)\s*\{\s*([^\s,{}]+)\s*,/g)) {
    if (/^(comment|string|preamble)$/i.test(m[1])) continue;
    let i = m.index + m[0].length;
    const f = {};
    for (;;) {
      const k = /^(?:[\s,]|%[^\n]*\n)*([\w-]+)\s*=\s*/.exec(text.slice(i, i + 600));
      if (!k) break;
      i += k[0].length;
      const start = i;
      if (text[i] === '{' || text[i] === '"') {
        const quoted = text[i] === '"';
        let depth = quoted ? 0 : 1; i++;
        while (i < text.length && !(quoted ? text[i] === '"' && depth === 0 : depth === 0)) {
          if (text[i] === '\\') { i += 2; continue; }
          if (text[i] === '{') depth++; else if (text[i] === '}') depth--;
          i++;
        }
        if (quoted) i++;
        f[k[1].toLowerCase()] = text.slice(start + 1, i - 1);
      } else {
        while (i < text.length && !/[,}\n]/.test(text[i])) i++;
        f[k[1].toLowerCase()] = text.slice(start, i).trim();
      }
    }
    const names = plain(f.author ?? f.editor ?? '').split(/\s+and\s+/).filter(Boolean).map((n) => (n.includes(',') ? n.split(',')[0] : n.split(' ').at(-1)).trim());
    out.push({ key: m[2], title: plain(f.title ?? ''), names: names.join(' '), surnames: names, author: names.length > 2 ? `${names[0]} et al.` : names.join(' and '), year: plain(f.year ?? f.date ?? '').slice(0, 4), venue: plain(f.journal ?? f.journaltitle ?? f.booktitle ?? ''), doi: (f.doi ?? '').replace(/\\/g, '').trim().toLowerCase() });
  }
  return out;
}

/** Labels, each with the nearest caption or heading before it. */
export function parseLabels(text, file) {
  const out = []; let near = '', at = -99;
  strip(text).split('\n').forEach((l, i) => {
    const h = l.match(/\\(?:caption|(?:sub)*section|chapter)\*?(?:\[[^\]]*\])?\{(.*)/);
    if (h) { near = plain(h[1]).slice(0, 90); at = i; }
    for (const m of l.matchAll(/\\label\{([^}]+)\}/g)) out.push({ label: m[1], file, line: i + 1, near: i - at < 12 ? near : '' });
  });
  return out;
}

const cache = new Map(); // file -> { mark, value }
function cached(full, kind, make) {
  const st = fs.statSync(full), mark = `${st.size}:${st.mtimeMs}`, k = kind + full;
  if (cache.get(k)?.mark !== mark) cache.set(k, { mark, value: make(fs.readFileSync(full, 'utf8')) });
  return cache.get(k).value;
}

export function index(root, main, files) {
  const known = new Set(files.map((f) => f.path));
  const dirs = new Set(['', path.dirname(main) === '.' ? '' : path.dirname(main)]);
  const find = (name, ext) => {
    const n = name.trim().replace(/^"|"$/g, '');
    for (const d of dirs) for (const c of [n, n + ext]) { const p = path.normalize(path.join(d, c)); if (known.has(p) && p.endsWith(ext)) return p; }
    return null;
  };
  const texs = [], bibs = new Set(), commands = new Set();
  const visit = (rel) => {
    if (texs.includes(rel)) return;
    texs.push(rel);
    const t = cached(path.join(root, rel), 'tex', strip);
    for (const m of t.matchAll(/\\(?:def\\input@path|graphicspath)\s*\{((?:\{[^}]*\}\s*)+)\}/g)) for (const d of m[1].matchAll(/\{([^}]*)\}/g)) dirs.add(d[1]);
    for (const m of t.matchAll(/\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|DeclareMathOperator)\*?\s*\{?\\([a-zA-Z]+)|\\def\\([a-zA-Z]+)/g)) commands.add(m[1] ?? m[2]);
    for (const m of t.matchAll(/\\(?:bibliography|addbibresource)(?:\[[^\]]*\])?\{([^}]+)\}/g)) for (const b of m[1].split(',')) { const f = find(b, '.bib'); if (f) bibs.add(f); }
    for (const m of t.matchAll(/\\(?:input|include|subfile)\s*\{([^}]+)\}/g)) { const f = find(m[1], '.tex'); if (f) visit(f); }
  };
  if (known.has(main)) visit(main);
  if (!bibs.size) for (const f of known) if (f.endsWith('.bib') && !/^archive\//.test(f)) bibs.add(f);
  const cites = new Map();
  for (const b of bibs) for (const e of cached(path.join(root, b), 'bib', parseBib)) if (!cites.has(e.key)) cites.set(e.key, { ...e, file: b });
  return {
    cites: [...cites.values()],
    labels: texs.flatMap((f) => cached(path.join(root, f), 'lab', (t) => parseLabels(t, f))),
    commands: [...commands],
    files: texs,
    bibs: [...bibs],
  };
}
