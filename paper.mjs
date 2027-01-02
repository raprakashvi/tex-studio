// Things done with a whole paper: running LaTeX, word count, redline, submission bundle and references.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { index, parseBib } from './project.mjs';

const run = promisify(execFile);
const fail = (status, message) => Object.assign(new Error(message), { status });
const uncomment = (s) => s.replace(/(^|[^\\])%.*$/gm, '$1');
const read = (f) => fsp.readFile(f, 'utf8').catch(() => '');

const ENGINES = { pdflatex: '-pdf', xelatex: '-xelatex', lualatex: '-lualatex' };

/** Which program a paper needs: its "% !TEX program" line if it has one, otherwise what it loads. */
export function detectEngine(main, cls = '') {
  const magic = main.split('\n').slice(0, 20).join('\n').match(/^%\s*!\s*TeX\s+(?:TS-)?program\s*=\s*(\w+)/im)?.[1].toLowerCase();
  if (magic && Object.hasOwn(ENGINES, magic)) return magic;
  const code = uncomment(`${main.split('\\begin{document}')[0]}\n${cls}`);
  const uses = (names) => new RegExp(`\\\\(?:usepackage|RequirePackage)(?:\\[[^\\]]*\\])?\\{[^}]*\\b(?:${names})\\b`).test(code);
  if (uses('luacode|luatextra') || /\\directlua\b/.test(code)) return 'lualatex';
  if (uses('fontspec|unicode-math|polyglossia|xeCJK')) return 'xelatex';
  return 'pdflatex';
}

export async function engineFor(root, main) {
  const text = await read(path.join(root, main));
  const name = uncomment(text).match(/\\documentclass(?:\[[^\]]*\])?\{([^}]+)\}/)?.[1];
  const cls = name ? await read(path.join(root, path.dirname(main), `${name}.cls`)) : '';
  return detectEngine(text, cls);
}

/** Run latexmk until done. `onChild` receives the process, so that it can be stopped. */
export function latexmk({ cwd, file, outdir, engine = 'pdflatex', env = process.env, onChild }) {
  return new Promise((done) => {
    const p = spawn('latexmk', [ENGINES[engine], '-synctex=1', '-interaction=nonstopmode', '-file-line-error', `-outdir=${outdir}`, file], { cwd, detached: true, env });
    onChild?.(p);
    let tail = '', killed = false;
    const add = (d) => { tail = (tail + d).slice(-20000); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const timer = setTimeout(() => { killed = true; try { process.kill(-p.pid, 'SIGKILL'); } catch {} }, 240000);
    p.on('error', (e) => { clearTimeout(timer); done({ code: -1, tail: e.message, killed }); });
    p.on('close', (code, sig) => { clearTimeout(timer); done({ code, tail, killed: killed || !!sig }); });
  });
}

/** Look in the project root first, then next to the main file. */
export function texEnv(root, main, first = []) {
  const mainDir = path.dirname(path.join(root, main));
  const search = (dirs, old) => [...dirs, '.', root, mainDir, old ?? ''].join(':') + (old && !old.endsWith(':') ? ':' : '');
  return { ...process.env, max_print_line: '10000', TEXINPUTS: search(first, process.env.TEXINPUTS), BIBINPUTS: search([], process.env.BIBINPUTS), BSTINPUTS: search([], process.env.BSTINPUTS) };
}

/** A heading as texcount prints it, without the label and commands that trail it. */
function heading(raw) {
  let depth = 0, end = 0;
  for (; end < raw.length; end++) { if (raw[end] === '{') depth++; else if (raw[end] === '}' && !depth--) break; }
  return raw.slice(0, end).replace(/\\label\{[^}]*\}/g, '').replace(/\\\\/g, ' ').replace(/\\[a-zA-Z]+\*?|[{}]/g, '').replace(/~/g, ' ').replace(/\s+/g, ' ').trim() || '(untitled)';
}

const DEPTH = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4 };
/** Give each heading the words of everything under it, not only the text before its first subheading. */
export function rollUp(sections) {
  return sections.map((s, i) => {
    const sum = { ...s };
    if (s.level in DEPTH) for (let j = i + 1; j < sections.length && DEPTH[sections[j].level] > DEPTH[s.level]; j++) for (const k of ['text', 'headers', 'captions']) sum[k] += sections[j][k];
    return sum;
  });
}

/** Parse texcount's output: the sections of each file, or the whole file where it gives no breakdown. */
export function parseTexcount(text) {
  const files = [];
  let now = null, sum = null;
  for (const line of text.split('\n')) {
    const f = line.match(/^(?:File|Included file): (.+)$/);
    if (f) { files.push(now = { file: f[1].replace(/^\.\//, ''), text: 0, headers: 0, captions: 0, sections: [] }); continue; }
    if (/^(Sum of files|File\(s\) total)/.test(line)) { now = sum ??= { text: 0, headers: 0, captions: 0, sections: null }; continue; }
    if (!now) continue;
    const t = line.match(/^Words (in text|in headers|outside text)[^:]*: (\d+)/);
    if (t) now[{ 'in text': 'text', 'in headers': 'headers', 'outside text': 'captions' }[t[1]]] = +t[2];
    const m = now.sections && line.match(/^\s+(\d+)\+(\d+)\+(\d+) \([^)]*\) (.+)$/);
    if (!m || /^(Included )?[Ff]ile:/.test(m[4])) continue;
    const name = m[4].match(/^(Part|Chapter|Section|Subsection|Subsubsection): ?(.*)$/);
    now.sections.push({ file: now.file, level: name?.[1].toLowerCase() ?? 'top', title: name ? heading(name[2]) : 'Before the first heading', text: +m[1], headers: +m[2], captions: +m[3] });
  }
  const sections = files.flatMap((f) => (f.sections.length ? f.sections : [{ file: f.file, level: 'top', title: f.file, text: f.text, headers: f.headers, captions: f.captions }]));
  const total = sum ?? files[0] ?? { text: 0, headers: 0, captions: 0 };
  return { sections, total: { text: total.text, headers: total.headers, captions: total.captions } };
}

export async function wordCount(root, main) {
  const r = await run('texcount', ['-merge', '-sub=subsection', '-utf8', './' + path.basename(main)], { cwd: path.join(root, path.dirname(main)), maxBuffer: 16e6, timeout: 60000 })
    .catch((e) => { if (e.code === 'ENOENT') throw fail(501, 'texcount is not installed. It comes with TeX Live and MacTeX'); throw e; });
  const { sections, total } = parseTexcount(r.stdout);
  return { sections: rollUp(sections), total };
}

export async function commits(root) {
  const r = await run('git', ['log', '-n', '100', '--format=%H%x00%h%x00%cr%x00%s', '--', '.'], { cwd: root }).catch(() => null);
  return r ? r.stdout.split('\n').filter(Boolean).map((l) => { const [sha, short, when, subject] = l.split('\0'); return { sha, short, when, subject }; }) : [];
}

/** A PDF that marks what changed between a commit and the files as they are now. */
export async function redline(root, main, sha, dir) {
  if (!/^[0-9a-f]{7,40}$/.test(sha ?? '')) throw fail(400, 'Choose a commit');
  await fsp.rm(dir, { recursive: true, force: true });
  const old = path.join(dir, 'old'), out = path.join(dir, 'out');
  await fsp.mkdir(old, { recursive: true }); await fsp.mkdir(out, { recursive: true });
  // Run from the project folder, git archives only that folder.
  await run('git', ['archive', '--format=tar', '-o', path.join(dir, 'old.tar'), sha], { cwd: root });
  await run('tar', ['-xf', path.join(dir, 'old.tar'), '-C', old]);
  if (!fs.existsSync(path.join(old, main))) throw fail(404, `${main} did not exist in that commit`);
  const diff = await run('latexdiff', ['--flatten', path.join(old, main), path.join(root, main)], { maxBuffer: 64e6, timeout: 120000 })
    .catch((e) => { throw fail(500, e.code === 'ENOENT' ? 'latexdiff is not installed. It comes with TeX Live and MacTeX' : `latexdiff failed: ${String(e.stderr).slice(-400)}`); });
  const file = path.join(dir, 'changes.tex');
  await fsp.writeFile(file, diff.stdout);
  const r = await latexmk({ cwd: root, file, outdir: out, engine: await engineFor(root, main), env: texEnv(root, main) });
  const pdf = path.join(out, 'changes.pdf');
  if (!fs.existsSync(pdf)) throw fail(500, `The marked-up paper did not compile. ${r.tail.split('\n').filter((l) => /^!|:\d+:/.test(l)).slice(0, 3).join(' ')}`);
  return { ok: r.code === 0 };
}

/** Remove comments without changing how LaTeX reads the file. */
export function stripComments(text) {
  const out = [];
  let verbatim = null;
  for (const line of text.split('\n')) {
    if (verbatim) { out.push(line); if (line.includes(`\\end{${verbatim}}`)) verbatim = null; continue; }
    let cut = -1;
    for (let i = 0; i < line.length; i++) {
      // A % inside these is text, not a comment.
      const keep = line.slice(i).match(/^(?:\\(?:verb\*?|lstinline(?:\[[^\]]*\])?)([^a-zA-Z*\s{]).*?\1|\\(?:url|href|path|nolinkurl)(?:\[[^\]]*\])?\{[^}]*\}|\\.)/);
      if (keep) { i += keep[0].length - 1; continue; }
      if (line[i] === '%') { cut = i; break; }
    }
    const code = cut < 0 ? line : line.slice(0, cut);
    const v = code.match(/\\begin\{(verbatim\*?|Verbatim|lstlisting|minted|filecontents\*?)\}/)?.[1];
    if (v && !code.includes(`\\end{${v}}`)) verbatim = v;
    // A comment-only line vanishes; elsewhere a bare % stays, so no space appears.
    if (cut < 0) out.push(line); else if (code.trim()) out.push(`${code}%`);
  }
  return out.join('\n');
}

/** Zip only the files the last build read, with comments removed, and check that the result compiles by itself. */
export async function bundle(root, main, build, dir) {
  const job = path.basename(main, '.tex'), mainDir = path.dirname(main);
  const fls = await read(path.join(build, `${job}.fls`));
  if (!fls) throw fail(409, 'Compile the paper first');
  const inputs = new Set([main]);
  for (const l of fls.split('\n')) {
    if (!l.startsWith('INPUT ')) continue;
    const rel = path.relative(root, path.resolve(root, l.slice(6)));
    if (!rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(path.join(root, rel)) && fs.statSync(path.join(root, rel)).isFile()) inputs.add(rel);
  }
  await fsp.rm(dir, { recursive: true, force: true });
  const stage = path.join(dir, 'stage'), check = path.join(dir, 'check');
  await fsp.mkdir(stage, { recursive: true }); await fsp.mkdir(check, { recursive: true });
  // arXiv builds from the top of the zip, so the main file's folder becomes the top.
  const place = (rel) => (mainDir !== '.' && rel.startsWith(mainDir + path.sep) ? path.relative(mainDir, rel) : rel);
  const files = [];
  for (const rel of inputs) {
    if (/\.(aux|bbl|toc|lof|lot|out|nav|snm)$/i.test(rel)) continue;
    const to = place(rel);
    await fsp.mkdir(path.dirname(path.join(stage, to)), { recursive: true });
    if (/\.(tex|tikz)$/i.test(rel)) await fsp.writeFile(path.join(stage, to), stripComments(await read(path.join(root, rel))));
    else await fsp.copyFile(path.join(root, rel), path.join(stage, to));
    files.push(to);
  }
  const bbl = path.join(build, `${job}.bbl`);
  if (fs.existsSync(bbl)) { await fsp.copyFile(bbl, path.join(stage, `${job}.bbl`)); files.push(`${job}.bbl`); }
  await run('zip', ['-qr', path.join(dir, 'submission.zip'), '.'], { cwd: stage })
    .catch((e) => { throw fail(501, e.code === 'ENOENT' ? 'The zip program is not installed' : e.message); });
  const r = await latexmk({ cwd: stage, file: './' + place(main), outdir: check, engine: await engineFor(root, main) });
  // LaTeX can succeed while printing "?" for citations, so compare with the real build.
  const missing = async (dirOf) => new Set([...(await read(path.join(dirOf, `${job}.log`))).matchAll(/(?:Citation|Reference) [`']([^']+)' .*undefined/g)].map((m) => m[1]));
  const before = await missing(build);
  const lost = [...await missing(check)].filter((k) => !before.has(k));
  return { files: files.sort(), builds: r.code === 0 && !lost.length, size: (await fsp.stat(path.join(dir, 'submission.zip'))).size };
}

/** Citation problems that can be found without going online. */
export function checkRefs(root, main, files) {
  const { files: texs, bibs } = index(root, main, files);
  const text = texs.map((f) => uncomment(fs.readFileSync(path.join(root, f), 'utf8'))).join('\n');
  const cited = new Set();
  for (const m of text.matchAll(/\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\s*\[[^\]]*\])*\s*\{([^}]+)\}/g)) for (const k of m[1].split(',')) if (k.trim() && !k.includes('#')) cited.add(k.trim());
  const entries = bibs.flatMap((file) => parseBib(fs.readFileSync(path.join(root, file), 'utf8')).map((e) => ({ ...e, file })));
  const local = [...text.matchAll(/\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}/g)].map((m) => m[1]);
  const known = new Set([...entries.map((e) => e.key), ...local]);
  /** Where something first appears, to jump there. */
  const find = (rel, re) => { const lines = fs.readFileSync(path.join(root, rel), 'utf8').split('\n'); const i = lines.findIndex((l) => re.test(uncomment(l))); return i < 0 ? null : { path: rel, line: i + 1 }; };
  const quote = (k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const where = {};
  for (const e of entries) where[e.key] ??= find(e.file, new RegExp(`@\\w+\\s*\\{\\s*${quote(e.key)}\\s*,`));
  for (const k of cited) if (!known.has(k)) for (const t of texs) if ((where[k] ??= find(t, new RegExp(`cite[^{]*\\{[^}]*(?<![\\w:.-])${quote(k)}(?![\\w:.-])`)))) break;
  const seen = new Set(), titles = new Map(), duplicates = [], same = [];
  for (const e of entries) {
    if (seen.has(e.key)) duplicates.push(e.key);
    const t = e.title.toLowerCase().replace(/\W/g, '');
    if (t && titles.has(t) && titles.get(t) !== e.key) same.push([titles.get(t), e.key]);
    seen.add(e.key); if (t) titles.set(t, e.key);
  }
  return {
    bibs, where,
    entries: [...new Map(entries.map((e) => [e.key, { key: e.key, file: e.file }])).values()],
    undefined: [...cited].filter((k) => k !== '*' && !known.has(k)),
    uncited: cited.has('*') ? [] : [...seen].filter((k) => !cited.has(k)),
    duplicates, same,
    incomplete: entries.map((e) => ({ key: e.key, missing: ['title', 'author', 'year'].filter((f) => !e[f]) })).filter((e) => e.missing.length),
  };
}

/** Fetch the BibTeX for a DOI or arXiv ID from doi.org. */
export async function fetchBib(id, taken, get = fetch) {
  const doi = String(id).match(/10\.\d{4,9}\/[^\s"<>]+/)?.[0].replace(/[.,;]$/, '');
  const arxiv = !doi && String(id).match(/(?:^|arxiv[.:]\s*|arxiv\.org\/(?:abs|pdf)\/)(\d{4}\.\d{4,5})/i)?.[1];
  if (!doi && !arxiv) throw fail(400, 'Enter a DOI, such as 10.1038/nature14539, or an arXiv ID, such as 1706.03762');
  const url = `https://doi.org/${encodeURI(doi ?? `10.48550/arXiv.${arxiv}`)}`;
  const r = await get(url, { headers: { accept: 'application/x-bibtex; charset=utf-8', 'user-agent': 'texnook' }, signal: AbortSignal.timeout(15000) })
    .catch(() => { throw fail(502, 'Could not reach doi.org'); });
  if (!r.ok) throw fail(r.status === 404 ? 404 : 502, r.status === 404 ? 'doi.org does not know that ID' : `doi.org answered ${r.status}`);
  const bib = (await r.text()).trim();
  const e = parseBib(bib)[0];
  if (!e) throw fail(502, 'No BibTeX came back for that ID');
  // A short key in the usual author-year form, unique in this project.
  const base = `${(e.names.split(' ')[0] || 'ref').normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase()}${e.year}`;
  let key = base;
  for (let c = 97; taken.has(key); c++) key = base + String.fromCharCode(c);
  return { key, title: e.title, bib: bib.replace(/^(\s*@\w+\s*\{)\s*[^,]*,/, `$1${key},`).replace(/,\s+(?=[\w-]+=)/g, ',\n  ').replace(/\s*\}$/, '\n}') };
}
