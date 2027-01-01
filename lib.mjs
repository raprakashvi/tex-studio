// Pure helpers, kept separate from the server so they can be tested.
import path from 'node:path';
import fs from 'node:fs';

export const TEXT_EXT = new Set(['.tex', '.bib', '.cls', '.sty', '.bst', '.md', '.txt', '.tikz', '.bbx', '.cbx', '.def', '.cfg', '.py', '.csv', '.tsv', '.dat', '.json', '.yml', '.yaml']);
export const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.pdf', '.eps', '.svg']);

const inside = (root, p) => p === root || p.startsWith(root + path.sep);

/** Resolve a project-relative path, refusing anything outside the project or inside .git. */
export function safePath(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) throw new Error('Bad path');
  const full = path.resolve(root, rel);
  if (!inside(root, full) || full === root) throw new Error('Path is outside the project');
  if (path.relative(root, full).split(path.sep).some((p) => p.toLowerCase() === '.git')) throw new Error('.git is off limits');
  // Follow symlinks on the deepest part that exists.
  let probe = full;
  while (!fs.existsSync(probe)) probe = path.dirname(probe);
  if (!inside(root, fs.realpathSync(probe))) throw new Error('Path is outside the project');
  return full;
}

/** Turn a LaTeX log into a list of problems. Assumes -file-line-error and unwrapped lines. */
export function parseLog(log, root) {
  const out = [];
  const stack = [];
  const clean = (f) => {
    const rel = path.relative(root, path.resolve(root, f.replace(/^"|"$/g, '')));
    return rel.startsWith('..') ? null : rel;
  };
  const current = () => [...stack].reverse().find((f) => f && clean(f)) ?? null;
  const lines = log.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = line.match(/^(.+?\.\w+):(\d+): (.+)$/))) {
      const file = clean(m[1]);
      // Errors raised inside an installed package have no line in the project to jump to, so name the package.
      out.push({ level: 'error', file, line: file ? +m[2] : null, message: file ? m[3] : `${m[3]} (in ${path.basename(m[1])})` });
      continue;
    }
    if (line.startsWith('! ')) {
      const at = lines.slice(i + 1, i + 12).map((l) => l.match(/^l\.(\d+)/)).find(Boolean);
      const f = current();
      out.push({ level: 'error', file: f && clean(f), line: at ? +at[1] : null, message: line.slice(2) });
      continue;
    }
    if ((m = line.match(/^(?:LaTeX|Package|Class|pdfTeX)\b.*?Warning: (.+)$/))) {
      const at = line.match(/on input line (\d+)/);
      const f = current();
      out.push({ level: 'warning', file: f && clean(f), line: at ? +at[1] : null, message: m[1].replace(/ on input line \d+\.?$/, '') });
      continue;
    }
    if ((m = line.match(/^(Overfull|Underfull) \\[hv]box (\(.+?\)).*?(?:at lines? (\d+))?/))) {
      const at = line.match(/lines? (\d+)/);
      const f = current();
      out.push({ level: 'box', file: f && clean(f), line: at ? +at[1] : null, message: `${m[1]} box ${m[2]}` });
      continue;
    }
    // Track which file TeX is reading: "(path" opens, ")" closes.
    for (const t of line.matchAll(/\((\.?\/?(?:[^()\s"]|"[^"]*")*\.\w+)?|\)/g)) {
      if (t[0] === ')') stack.pop();
      else stack.push(t[1] ?? null);
    }
  }
  const seen = new Set();
  return out.filter((p) => {
    const k = `${p.level}|${p.file}|${p.line}|${p.message}`;
    return !seen.has(k) && seen.add(k);
  });
}

export function parseSynctex(text) {
  const get = (k) => text.match(new RegExp(`^${k}:(.*)$`, 'm'))?.[1];
  return { page: +get('Page'), x: +get('h'), y: +get('v'), w: +get('W'), h: +get('H'), input: get('Input'), line: +get('Line') };
}
