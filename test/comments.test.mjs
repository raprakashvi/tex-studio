import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { anchor, locate } from '../web/anchor.js';
import { createComments } from '../comments.mjs';
import { searchPapers, bibFor, merge } from '../papers.mjs';

const doc = 'Intro line.\nThe model is fast and accurate in all our tests.\nThe end.\nfast and accurate\n';
const from = doc.indexOf('fast and accurate'), c = anchor(doc, from, from + 'fast and accurate'.length);

test('a comment follows its text, picks the right repeat and survives rewording', () => {
  const moved = `New first line.\n${doc}`;
  assert.equal(locate(moved, c).from, from + 16);
  const reworded = doc.replace('fast and accurate in', 'quick and exact in');
  const r = locate(reworded.replace('\nfast and accurate\n', '\n'), c);
  assert.deepEqual([reworded.slice(r.from, r.to), r.changed], ['quick and exact', true]);
  assert.equal(locate('Something else entirely.', c), null);
});

test('comments are one file each, with replies, and broken files are skipped', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tn-notes-')));
  const notes = createComments(root, async () => 'Ann');
  const { id } = await notes.add({ file: 'm.tex', text: 'Why?', ...c });
  await notes.add({ parent: id, text: 'Because.' });
  await notes.resolve({ id, resolved: true });
  await notes.moved('m.tex', 'n.tex');
  const dir = path.join(root, '.texnook', 'comments');
  fs.writeFileSync(path.join(dir, '1700000000000-deadbeef.json'), '<<<<<<< HEAD');
  assert.deepEqual((await notes.all()).map((m) => [m.author, m.text, m.file, m.resolved]), [['Ann', 'Why?', 'n.tex', true], ['Ann', 'Because.', undefined, undefined]]);
  await assert.rejects(notes.remove({ id: '../../x' }), /Bad comment id/);
  await notes.remove({ id });
  assert.equal((await notes.all()).length, 0);
});

test('paper search survives one service failing, and BibTeX keys never collide', async () => {
  const asked = [];
  const get = async (url) => {
    asked.push(new URL(url).host);
    if (url.includes('openalex')) return { ok: false, status: 429 };
    return { ok: true, json: async () => ({ message: { items: [{ DOI: '10.1/x', title: ['A <i>Study</i>'], author: [{ given: 'Bo', family: 'Li' }], issued: { 'date-parts': [[2020]] } }] } }) };
  };
  const r = await searchPapers('a study', get, {});
  assert.deepEqual(asked, ['api.openalex.org', 'api.crossref.org']);
  assert.deepEqual([r.source, r.results[0].title, r.results[0].authors[0]], ['Crossref', 'A Study', 'Bo Li']);
  const p = { title: 'R&D 100%', authors: ['Bo Li'], year: 2020, doi: '', venue: '' };
  const made = await bibFor([p, p], ['li2020'], get);
  assert.deepEqual(made.entries.map((e) => e.key), ['li2020a', 'li2020b']);
  assert.match(made.entries[0].bib, /title=\{\{R\\&D 100\\%\}\}/);
});

test('merging keeps each service\'s best hit near the top and joins repeats', () => {
  const p = (title, doi = '', cited = 0) => ({ title, doi, cited, year: 2000, venue: '' });
  const r = merge([[p('Other'), p('Shared', '10.1/s')], [p('Famous', '10.1/f', 9), p('SHARED.', '10.1/S', 5)]]);
  assert.deepEqual(r.map((x) => x.title), ['Shared', 'Famous', 'Other']);
  assert.equal(r[0].cited, 5);
});
