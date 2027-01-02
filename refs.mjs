// Compares .bib entries with the published record, and corrects them on request.
import { fetchBib } from './paper.mjs';
import { searchPapers, sameTitle, titlesMatch } from './papers.mjs';

const FIELDS = ['title', 'year', 'doi', 'volume', 'number', 'pages', 'journal'];

/** The index of the brace that closes the one at `open`, ignoring comment lines. */
function closing(text, open) {
  for (let i = open, depth = 0; i < text.length; i++) {
    const c = text[i], starts = () => /\n[ \t]*$/.test(text.slice(Math.max(0, i - 80), i));
    if (c === '\\') i++;
    else if (c === '%' && starts()) i = (text.indexOf('\n', i) + 1 || text.length) - 1;
    else if (c === '@' && starts()) return -1; // ran into the next entry
    else if (c === '{') depth++;
    else if (c === '}' && !--depth) return i;
  }
  return -1;
}

/** Whether a value is braced text, quoted text, a number or a name, possibly joined with #. */
function wellFormed(raw) {
  let i = 0;
  for (;;) {
    if (raw[i] === '{' || raw[i] === '"') {
      const quoted = raw[i] === '"';
      let depth = quoted ? 0 : 1;
      for (i++; i < raw.length; i++) {
        if (raw[i] === '\\') i++;
        else if (raw[i] === '{') depth++;
        else if (raw[i] === '}') { if (!--depth && !quoted) break; }
        else if (quoted && raw[i] === '"' && !depth) break;
      }
      if (i >= raw.length) return false;
      i++;
    } else {
      const word = /^[\w:.+/-]+/.exec(raw.slice(i));
      if (!word) return false;
      i += word[0].length;
    }
    const joint = /^\s*#\s*/.exec(raw.slice(i));
    if (!joint) return i === raw.length;
    i += joint[0].length;
  }
}

/**
 * Where one entry and each of its fields sit in the file. Returns null if the entry has no clear end.
 * `clean` is false when part of it could not be read, and then it must not be edited.
 */
export function bibEntry(text, key) {
  const head = new RegExp(`^[ \\t]*@(\\w+)\\s*\\{\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*,`, 'm').exec(text);
  if (!head) return null;
  const start = head.index + head[0].indexOf('@');
  const close = closing(text, text.indexOf('{', start));
  if (close < 0) return null;
  const fields = {}, body = text.slice(0, close);
  let sound = true;
  const gap = /(?:[\s,]|%[^\n]*)*/y, name = /([\w:.+-]+)\s*=\s*/y;
  let i = head.index + head[0].length;
  for (;;) {
    gap.lastIndex = i; gap.exec(body); i = gap.lastIndex;
    name.lastIndex = i;
    const m = name.exec(body);
    if (!m) break;
    const from = (i = name.lastIndex);
    let depth = 0, quoted = false;
    for (; i < body.length; i++) {
      const c = body[i];
      if (c === '\\') { i++; continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '"' && !depth) quoted = !quoted;
      else if (!depth && !quoted && (c === ',' || (c === '%' && /\n[ \t]*$/.test(body.slice(from, i))))) break;
    }
    const raw = body.slice(from, i).trimEnd();
    if (!wellFormed(raw)) sound = false;
    fields[m[1].toLowerCase()] = { from, to: from + raw.length, value: raw.replace(/^[{"]([^]*)[}"]$/, '$1') };
  }
  return { type: head[1].toLowerCase(), start, end: close + 1, fields, clean: sound && i >= close };
}

const value = (v) => String(v).replace(/[{}]/g, '').replace(/(?<!\\)([&%#])/g, '\\$1');

/** Replace or add fields of one entry, leaving the rest of the file as it was. */
export function setFields(text, key, changes) {
  const e = bibEntry(text, key);
  if (!e?.clean) return null;
  const edits = [], added = [];
  for (const [name, v] of Object.entries(changes)) {
    if (!FIELDS.includes(name)) continue;
    const f = e.fields[name];
    if (f) edits.push({ from: f.from, to: f.to, text: `{${value(v)}}` }); else added.push(`  ${name}={${value(v)}}`);
  }
  if (added.length) {
    const last = Math.max(0, ...Object.values(e.fields).map((f) => f.to));
    const at = last || text.indexOf(',', e.start) + 1;
    edits.push({ from: at, to: at, text: `${last ? ',' : ''}\n${added.join(',\n')}` });
  }
  return edits.sort((a, b) => b.from - a.from).reduce((s, x) => s.slice(0, x.from) + x.text + s.slice(x.to), text);
}

export function removeEntry(text, key) {
  const e = bibEntry(text, key);
  return e && `${text.slice(0, e.start).replace(/\n+$/, '\n\n')}${text.slice(e.end).replace(/^\s*\n/, '')}`.replace(/^\n+/, '');
}

export const bareDoi = (s) => String(s ?? '').replace(/[{}\\]/g, '').replace(/^\s*(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '').trim();
const norm = (s) => String(s ?? '').replace(/[{}\\]/g, '').replace(/-+|–|—/g, '-').trim().toLowerCase();

/** What differs between an entry and the record for it. */
export function compare(mine, theirs, type) {
  const changes = [];
  const add = (field, to) => changes.push({ field, from: mine[field]?.value ?? null, to });
  for (const field of FIELDS) {
    let to = theirs[field]?.value;
    if (field === 'doi' && to && bareDoi(mine.doi?.value).toLowerCase() === bareDoi(to).toLowerCase()) continue;
    if (!to || (field === 'journal' && type !== 'article')) continue;
    if (field === 'pages') to = to.replace(/\s*(–|—|-+)\s*/g, '--');
    const have = mine[field]?.value;
    if (!have) { if (field !== 'title') add(field, to); continue; }
    // Titles and journal names are written many ways; only a different title or year is worth raising.
    if (field === 'title') { if (!titlesMatch(have, to)) add(field, to); } else if (field !== 'journal' && norm(have) !== norm(to)) add(field, to);
  }
  return changes;
}

/** The last word of the first author's surname, without accents. */
const surname = (author) => {
  const first = String(author ?? '').split(/\s+and\s+/)[0];
  return sameTitle((first.includes(',') ? first.split(',')[0] : first).trim().split(/[\s~]+/).at(-1));
};
const ARXIV = /^10\.48550\//i;

/** Check one entry against doi.org, finding the DOI by title first if it has none. */
export async function verify(text, key, get = fetch) {
  const mine = bibEntry(text, key);
  if (!mine) return { key, status: 'unchecked', note: 'This entry could not be read' };
  if (!mine.clean) return { key, status: 'unchecked', note: 'Part of this entry could not be read, so it was left alone' };
  const at = (name) => mine.fields[name]?.value ?? '';
  const title = at('title').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  // A published paper may also list its preprint, which must not stand in for it.
  const venue = at('journal') || at('booktitle');
  const preprint = !venue || /arxiv|corr\b|preprint/i.test(venue);
  const source = [at('eprint'), at('url'), at('journal')].join(' ');
  const arxiv = preprint && /arxiv/i.test(`${at('archiveprefix')} ${source}`) ? source.match(/\d{4}\.\d{4,5}/)?.[0] : null;
  let doi = bareDoi(at('doi')) || (arxiv ? `10.48550/arXiv.${arxiv}` : '');
  const had = !!doi;
  if (!had) {
    if (!title) return { key, status: 'unchecked', note: 'It has no title or DOI to look up' };
    const who = surname(at('author') || at('editor'));
    const { results } = await searchPapers(`${title} ${who}`, get);
    const named = results.filter((p) => titlesMatch(p.title, at('title')) && (preprint || !ARXIV.test(p.doi)));
    if (!named.length) return { key, title, status: 'not-found', note: 'No paper with this title was found. Check that it exists; books and reports are often not listed' };
    const year = +at('year');
    const hit = named.find((p) => (!who || p.authors.some((a) => surname(a) === who)) && (!year || !p.year || Math.abs(p.year - year) <= 1));
    if (!hit) return { key, title, status: 'unsure', note: 'A paper with this title was found, but its authors or year differ, so nothing is suggested' };
    if (!hit.doi) return { key, title, status: 'ok' };
    doi = hit.doi;
  }
  let record;
  try { record = await fetchBib(doi, new Set(), get); } catch (e) {
    if (e.status === 404) return { key, title, status: 'not-found', note: `The DOI ${doi} does not exist` };
    return { key, title, status: 'unchecked', note: e.message };
  }
  const theirs = bibEntry(record.bib, record.key)?.fields ?? {};
  if (had && title && theirs.title && !titlesMatch(at('title'), theirs.title.value)) {
    return { key, title, status: 'wrong', note: `Its DOI belongs to “${theirs.title.value.replace(/[{}]/g, '')}”` };
  }
  const changes = compare(mine.fields, theirs, mine.type);
  // Found by its title, it may be another version of the paper: the reader decides.
  return { key, title, doi, guessed: !had, status: changes.length ? 'differs' : 'ok', changes };
}

/** The first file that still uses a key: any .tex file, or another entry that builds on it. */
export function usedIn(files, key) {
  const k = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cited = new RegExp(`[{,]\\s*${k}\\s*[,}]`), parent = new RegExp(`\\b(crossref|xdata|related|entryset|xref)\\s*=\\s*[{"][^}"]*(?<![\\w:.-])${k}(?![\\w:.-])`, 'i');
  return files.find((f) => (f.path.endsWith('.bib') ? parent.test(f.text) : cited.test(f.text.replace(/(^|[^\\])%.*$/gm, '$1'))))?.path ?? null;
}
