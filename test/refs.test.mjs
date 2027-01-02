import test from 'node:test';
import assert from 'node:assert/strict';
import { bibEntry, setFields, removeEntry, verify, usedIn } from '../refs.mjs';
import { titlesMatch } from '../papers.mjs';

const bib = '% my refs\n@article{a,\n  title = {A {Great} Study},\n  author = "Li, Bo",\n  year = 2019,\n  doi = {10.1000/x}\n}\n\n@book{b, title={Other}}\n';

test('entries are edited in place', () => {
  assert.equal(bibEntry(bib, 'a').fields.title.value, 'A {Great} Study');
  const next = setFields(bib, 'a', { year: '2020', pages: '1--2', evil: 'x' });
  assert.equal(next, bib.replace('year = 2019', 'year = {2020}').replace('doi = {10.1000/x}', 'doi = {10.1000/x},\n  pages={1--2}'));
  assert.equal(setFields(bib, 'b', { year: '1999' }), bib.replace('title={Other}', 'title={Other},\n  year={1999}'));
  assert.equal(removeEntry(bib, 'a'), '% my refs\n\n@book{b, title={Other}}\n');
  assert.equal(setFields(bib, 'nope', {}), null);
});

test('verify reports differences, wrong DOIs and papers that cannot be found', async () => {
  const record = (title) => ` @article{Li_2020, title={${title}}, year={2020}, DOI={10.1000/x}, volume={7}, pages={3–9}, journal={J} }`;
  const doi = (title) => async (url) => (url.startsWith('https://doi.org/') ? { ok: true, text: async () => record(title) } : { ok: true, json: async () => ({ results: [], message: { items: [] } }) });
  const r = await verify(bib, 'a', doi('A great study'));
  assert.equal(r.status, 'differs');
  assert.deepEqual(r.changes.map((c) => [c.field, c.to]), [['year', '2020'], ['volume', '7'], ['pages', '3--9'], ['journal', 'J']]);
  assert.equal((await verify(bib, 'a', doi('Something unrelated'))).status, 'wrong');
  assert.equal((await verify(bib, 'b', doi('x'))).status, 'not-found');
});

test('a commented-out line does not corrupt an entry', () => {
  const t = '@article{a,\n title={T},\n % isbn = {123},\n year={2000}\n}\n@book{b, title={B}}\n';
  assert.equal(removeEntry(t, 'a'), '@book{b, title={B}}\n');
  assert.equal(setFields(t, 'a', { year: '2001' }), t.replace('year={2000}', 'year={2001}'));
  const last = '@misc{m,\n year = 2000\n % note }\n}\n';
  assert.equal(setFields(last, 'm', { pages: '1' }), last.replace('year = 2000', 'year = 2000,\n  pages={1}'));
});

test('what cannot be read completely is left alone', () => {
  assert.equal(setFields('@article{a, title={T} junk junk, year={2000}}\n', 'a', { year: '2001' }), null);
  assert.equal(removeEntry('@article{a, title={T},\n@book{b, title={B}}\n', 'a'), null);
});

/** Stand-ins for doi.org and the two search services. */
const services = (hits, record) => async (url) => {
  if (url.startsWith('https://doi.org/')) { services.asked = url; return { ok: true, text: async () => record }; }
  return { ok: true, json: async () => ({ results: hits, message: { items: [] } }) };
};
const hit = (title, author, year, doi) => ({ title, publication_year: year, doi, authorships: [{ author: { display_name: author } }] });

test('a published paper is not swapped for its preprint', async () => {
  const t = '@article{a, title={A Long Enough Title}, author={Li, Bo}, journal={Nature}, year={2019}, eprint={1701.00001}, archivePrefix={arXiv}}';
  const r = await verify(t, 'a', services([hit('A Long Enough Title', 'Bo Li', 2017, 'https://doi.org/10.48550/arxiv.1701.00001')], ''));
  assert.equal(r.status, 'not-found');
  assert.equal((await verify('@misc{b, archiveprefix={arXiv}}', 'b', services([], ''))).status, 'unchecked');
});

test('another paper with the same title is not offered, and a title match is never pre-trusted', async () => {
  const t = '@article{a, title={Deep learning}, author={Smith, Ann}, year={2001}}';
  assert.equal((await verify(t, 'a', services([hit('Deep learning', 'Yann LeCun', 2015, '10.1000/x')], ''))).status, 'unsure');
  const same = await verify(t, 'a', services([hit('Deep learning', 'Ann Smith', 2001, '10.1000/y')], '@article{S, title={Deep learning}, year={2001}, volume={3}}'));
  assert.deepEqual([same.status, same.guessed], ['differs', true]);
});

test('accents, subtitles and escaped DOIs do not raise false alarms', async () => {
  assert.ok(titlesMatch('Schr{\\"o}dinger operators', 'Schrödinger operators'));
  assert.ok(titlesMatch('S{\\o}rensen and {\\LaTeX}', 'Sørensen and LaTeX'));
  assert.ok(titlesMatch('Attention mechanisms', 'Attention mechanisms: a survey'));
  assert.ok(!titlesMatch('Attention mechanisms', 'Attention mechanisms in vision'));
  const t = '@article{a, title={Schr{\\"o}dinger operators}, doi={https://doi.org/10.1007/978-3\\_5}, year={2000}}';
  const r = await verify(t, 'a', services([], '@article{S, title={Schrödinger operators}, DOI={10.1007/978-3_5}, year={2000}}'));
  assert.equal(services.asked, 'https://doi.org/10.1007/978-3_5');
  assert.deepEqual([r.status, r.changes], ['ok', []]);
});

test('a key still in use anywhere is found', () => {
  const files = [{ path: 'm.tex', text: '% \\cite{old}\n' }, { path: 'two.tex', text: '\\textcites{a}{old}' }, { path: 'r.bib', text: '@book{old, title={x}}\n@inbook{c, crossref = {parent}}' }];
  assert.equal(usedIn(files, 'old'), 'two.tex');
  assert.equal(usedIn(files, 'parent'), 'r.bib');
  assert.equal(usedIn(files, 'nobody'), null);
});
