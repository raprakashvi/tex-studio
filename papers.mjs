// Paper search across OpenAlex and Crossref. BibTeX comes from doi.org.
import { fetchBib } from './paper.mjs';
import { parseBib } from './project.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const tidy = (s) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const bare = (doi) => String(doi ?? '').replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
const LETTERS = { 'ø': 'o', 'ł': 'l', 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'đ': 'd', 'ı': 'i' };
/** A title reduced to plain letters, so that LaTeX and Unicode spellings of it compare equal. */
export const sameTitle = (s) => tidy(s)
  .replace(/\\((?:La|Bib)?TeX)(?![a-zA-Z])/g, '$1')
  .replace(/\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L|i|j)(?![a-zA-Z])\s*/g, '$1')
  .replace(/\\(?:["'`^~=.]|[cvuHrkdbt](?![a-zA-Z]))\s*/g, '')
  .replace(/\\[a-zA-Z]+\s*/g, '')
  .normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[øłßæœđı]/g, (c) => LETTERS[c]).replace(/[^\p{L}\p{N}]/gu, '');
/** Equal, or one of them leaves out the subtitle. */
export function titlesMatch(a, b) {
  const x = sameTitle(a), y = sameTitle(b), main = (s) => sameTitle(String(s).split(/:\s/)[0]);
  return x === y || (x.length >= 12 && main(b) === x) || (y.length >= 12 && main(a) === y);
}

const SOURCES = [
  {
    name: 'OpenAlex',
    url: (q, env) => `https://api.openalex.org/works?${new URLSearchParams({ search: q, 'per-page': '15', select: 'doi,title,publication_year,cited_by_count,authorships,primary_location', ...(env.OPENALEX_API_KEY ? { api_key: env.OPENALEX_API_KEY } : {}) })}`,
    read: (d) => d.results.map((w) => ({ title: tidy(w.title), authors: (w.authorships ?? []).map((a) => tidy(a.author?.display_name)).filter(Boolean), year: w.publication_year ?? '', venue: tidy(w.primary_location?.source?.display_name), doi: bare(w.doi), cited: w.cited_by_count ?? 0 })),
  },
  {
    name: 'Crossref',
    url: (q) => `https://api.crossref.org/works?${new URLSearchParams({ 'query.bibliographic': q, rows: '15', select: 'DOI,title,author,issued,container-title,is-referenced-by-count' })}`,
    read: (d) => d.message.items.map((w) => ({ title: tidy(w.title?.[0]), authors: (w.author ?? []).map((a) => tidy([a.given, a.family].filter(Boolean).join(' ') || a.name)).filter(Boolean), year: w.issued?.['date-parts']?.[0]?.[0] ?? '', venue: tidy(w['container-title']?.[0]), doi: bare(w.DOI), cited: w['is-referenced-by-count'] ?? 0 })),
  },
];

/**
 * Merge ranked lists. A paper scores by how high each service put it, so one that either
 * service is sure of stays near the top, and one that both return rises above it.
 */
export function merge(lists, limit = 20) {
  const byKey = new Map(), out = [];
  for (const list of lists) {
    const counted = new Set();
    list.forEach((p, rank) => {
      const keys = [p.doi && p.doi.toLowerCase(), `${sameTitle(p.title)}|${p.year}`].filter(Boolean);
      let m = keys.map((k) => byKey.get(k)).find(Boolean);
      if (!m) out.push(m = { ...p, score: 0 });
      for (const k of keys) byKey.set(k, m);
      if (counted.has(m)) return;
      counted.add(m);
      m.score += 1 / (rank + 3);
      m.cited = Math.max(m.cited, p.cited);
      m.doi ||= p.doi; m.venue ||= p.venue;
    });
  }
  return out.sort((a, b) => b.score - a.score || b.cited - a.cited).slice(0, limit).map(({ score, ...p }) => p);
}

/** Search by title, author or keywords. Only the search words are sent. */
export async function searchPapers(query, get = fetch, env = process.env) {
  const q = String(query ?? '').trim().slice(0, 300);
  if (q.length < 3) throw fail(400, 'Type a few words from the title, or an author and a topic');
  // A DOI or arXiv ID names one paper, so ask doi.org for exactly that.
  if (/^(https?:\/\/\S*(doi\.org|arxiv\.org)\/\S+|(doi:\s*)?10\.\d{4,9}\/\S+|(arxiv:\s*)?\d{4}\.\d{4,5}(v\d+)?)$/i.test(q)) {
    const r = await fetchBib(q, new Set(), get), e = parseBib(r.bib)[0];
    return { source: 'doi.org', results: [{ title: e.title, authors: e.surnames, year: e.year, venue: e.venue, doi: e.doi || q.match(/10\.\d{4,9}\/\S+/)?.[0] || `10.48550/arXiv.${q.match(/\d{4}\.\d{4,5}/)?.[0]}`, cited: null }] };
  }
  const answers = await Promise.all(SOURCES.map(async (s) => {
    try {
      const r = await get(s.url(q, env), { headers: { 'user-agent': 'texnook' }, signal: AbortSignal.timeout(15000) });
      return r.ok ? { name: s.name, list: s.read(await r.json()).filter((p) => p.title) } : null;
    } catch { return null; }
  }));
  const found = answers.filter(Boolean);
  if (!found.length) throw fail(502, 'Neither OpenAlex nor Crossref answered. Check your connection and try again');
  return { source: found.map((f) => f.name).join(' and '), results: merge(found.map((f) => f.list)) };
}

/** An entry built from the search result, for papers that have no DOI. */
function plainBib(p, taken) {
  const clean = (s) => tidy(s).replace(/[{}\\]/g, '').replace(/([&%#_$])/g, '\\$1');
  const base = `${(p.authors?.[0]?.split(' ').at(-1) ?? 'ref').normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase()}${p.year || ''}`;
  let key = base;
  for (let c = 97; taken.has(key); c++) key = base + String.fromCharCode(c);
  const fields = { title: `{${clean(p.title)}}`, author: (p.authors ?? []).map(clean).join(' and '), howpublished: clean(p.venue), year: String(p.year || '') };
  return { key, title: p.title, bib: `@misc{${key},\n${Object.entries(fields).filter(([, v]) => v && v !== '{}').map(([k, v]) => `  ${k}={${v}}`).join(',\n')}\n}` };
}

/** BibTeX for several chosen papers, with keys that do not collide. */
export async function bibFor(papers, taken, get = fetch) {
  if (!Array.isArray(papers) || !papers.length || papers.length > 20) throw fail(400, 'Choose between 1 and 20 papers');
  const used = new Set(taken), entries = [], failed = [];
  for (const p of papers) {
    try {
      const e = p.doi ? await fetchBib(p.doi, used, get) : plainBib(p, used);
      used.add(e.key); entries.push(e);
    } catch (err) { failed.push(`${tidy(p.title) || p.doi}: ${err.message}`); }
  }
  return { entries, failed };
}
