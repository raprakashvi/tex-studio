// Search, file management, history, paper search and the Tools menu. `app` is what app.js shares.
import { comments } from './comments.js';
import { plots } from './plots.js';
export function features(app) {
  const { $, el, get, call, say } = app;
  const post = (url, body) => call('POST', `/api/${url}`, body);
  const when = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const size = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
  const main = () => $('main').value;
  const notes = comments(app);
  const mainDir = () => main().split('/').slice(0, -1).map((p) => `${p}/`).join('');

  // ---------- Dialog ----------
  const panel = $('panel');
  function show(title, ...body) {
    panel.classList.remove('wide');
    $('panel-title').textContent = title;
    $('panel-body').replaceChildren(...body);
    if (!panel.open) panel.showModal();
  }
  const close = () => panel.close();
  panel.addEventListener('close', () => { if (!panel.open) $('panel-body').replaceChildren(); });
  const note = (text, className = 'dim') => el('p', { className, textContent: text });
  /** Run a button's job, showing progress in the button and any error under it. */
  function action(label, job, busy = 'Working…') {
    const error = el('p', { className: 'bad', role: 'alert' });
    const b = el('button', { textContent: label, className: 'primary', type: 'button' });
    b.onclick = async () => {
      b.disabled = true; b.textContent = busy; error.textContent = '';
      try { await job(); } catch (e) { error.textContent = e.message; }
      b.disabled = false; b.textContent = label;
    };
    return el('div', {}, b, error);
  }

  // ---------- Search all files ----------
  let searchTimer, searchSeq = 0;
  function searching(on) {
    for (const id of ['files-head', 'files', 'outline-head', 'outline']) $(id).hidden = on;
    $('results').hidden = !on;
  }
  async function runSearch() {
    const q = $('search').value, seq = ++searchSeq;
    if (q.length < 2) return searching(false);
    searching(true);
    try {
      await app.saveAll();
      const r = await get('search', { q });
      if (seq !== searchSeq) return;
      const out = [];
      let file = null;
      for (const h of r.hits) {
        if (h.path !== file) out.push(el('div', { className: 'result-file', textContent: (file = h.path) }));
        const a = el('a', { href: '#', title: `${h.path}, line ${h.line}`, onclick: (e) => { e.preventDefault(); app.openFile(h.path, h.line); } },
          el('small', { textContent: `${h.line} ` }), h.before, el('mark', { textContent: h.match }), h.after);
        out.push(a);
      }
      if (r.more) out.push(note('More matches not shown. Type more to narrow it.', 'none'));
      $('results').replaceChildren(...(out.length ? out : [note('No matches', 'none')]));
    } catch (e) { say(e.message); }
  }
  $('search').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 200); };
  $('search').onkeydown = (e) => { if (e.key === 'Escape') { $('search').value = ''; searching(false); } };
  addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'KeyF') {
      e.preventDefault(); $('side').hidden = false; $('tab-files').click(); $('search').focus(); $('search').select();
    }
  }, true);

  // ---------- Files ----------
  const base64 = (file) => new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => fail(new Error(`Could not read ${file.name}`));
    r.readAsDataURL(file);
  });
  const isImage = (name) => /\.(png|jpe?g|pdf|eps|svg)$/i.test(name);
  const clean = (name) => name.replace(/[^\w.-]+/g, '-').replace(/^[-.]+/, '') || 'file';
  /** Add files to the project and return their new paths. Figures go in figures/. */
  async function upload(list) {
    const added = [];
    for (const f of list) {
      const path = `${mainDir()}${isImage(f.name) ? 'figures/' : ''}${clean(f.name)}`;
      try {
        if (f.size > 25e6) throw new Error(`${f.name} is over 25 MB`);
        added.push((await post('files/upload', { path, data: await base64(f) })).path);
      } catch (e) { say(e.message); }
    }
    if (added.length) { await app.refreshProject(); say(`Added ${added.join(', ')}`); }
    return added;
  }
  $('upload').onclick = () => $('upload-input').click();
  $('upload-input').onchange = async () => { await upload([...$('upload-input').files]); $('upload-input').value = ''; };
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  $('side').addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); $('side').classList.add('drop'); } });
  $('side').addEventListener('dragleave', () => $('side').classList.remove('drop'));
  $('side').addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); $('side').classList.remove('drop'); upload([...e.dataTransfer.files]); });

  /** A picture pasted or dropped into the editor becomes a figure at the cursor. */
  async function addFigures(images, at) {
    const named = images.map((f) => {
      if (f.name && f.name !== 'image.png') return f;
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
      return new File([f], `pasted-${stamp}.${f.type.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png'}`, { type: f.type });
    });
    const target = app.openPath();
    const added = await upload(named);
    if (!added.length || app.openPath() !== target) return;
    const block = added.map((p) => {
      const rel = p.slice(mainDir().length), label = rel.split('/').at(-1).replace(/\.\w+$/, '');
      return `\\begin{figure}[t]\n  \\centering\n  \\includegraphics[width=\\linewidth]{${rel}}\n  \\caption{}\n  \\label{fig:${label}}\n\\end{figure}\n`;
    }).join('\n');
    app.insert(block, at);
  }
  const pictures = (list) => [...(list ?? [])].filter((f) => /^image\/(png|jpeg)$|^application\/pdf$/.test(f.type));
  const inTex = () => /\.(tex|tikz)$/.test(app.openPath() ?? '');
  $('editor').addEventListener('paste', (e) => {
    const images = pictures(e.clipboardData?.files);
    if (images.length && inTex()) { e.preventDefault(); e.stopPropagation(); addFigures(images); }
  }, true);
  $('editor').addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); }, true);
  $('editor').addEventListener('drop', (e) => {
    const images = pictures(e.dataTransfer?.files);
    if (!images.length || !inTex()) return;
    e.preventDefault(); e.stopPropagation();
    addFigures(images, app.posAt(e.clientX, e.clientY));
  }, true);

  function fileMenu(path) {
    const name = el('input', { value: path, ariaLabel: 'New name' });
    const done = async () => { close(); await app.refreshProject(); app.mainChanged(); };
    show(path,
      el('label', {}, 'Name, including its folder', name),
      action('Rename', async () => {
        const to = name.value.trim();
        if (!to || to === path) return;
        await app.saveAll();
        await post('files/rename', { path, to });
        const wasOpen = app.forget(path);
        await done();
        if (wasOpen && /\.(tex|bib|cls|sty|tikz|bst|md|txt)$/i.test(to)) await app.openFile(to);
      }),
      note('References to this file in your LaTeX are not updated.'),
      el('button', { type: 'button', className: 'danger', textContent: 'Delete file', onclick: async () => {
        try {
          await app.saveAll();
          await post('files/delete', { path });
          const wasOpen = app.forget(path);
          await done();
          if (wasOpen) await app.openAny();
          say(`Deleted ${path}. Undo it in Tools, Deleted files.`);
        } catch (e) { say(e.message); close(); }
      } }));
  }

  async function deleted() {
    const { files } = await get('files/removed');
    show('Deleted files', ...(files.length ? files.map((f) => el('div', { className: 'line' }, el('span', { textContent: f.path }), el('small', { textContent: when(f.time) }),
      el('button', { type: 'button', textContent: 'Put back', onclick: async () => {
        try { await post('files/restore', { id: f.id }); await app.refreshProject(); await deleted(); } catch (e) { say(e.message); close(); }
      } }))) : [note('Nothing has been deleted from TeXnook.')]));
  }

  // ---------- History ----------
  const WHY = { open: 'as opened', save: 'before an edit', agent: 'before the agent', restore: 'before a restore', delete: 'before deleting' };
  async function history() {
    const path = app.openPath();
    if (!path) return;
    await app.saveAll();
    const { versions } = await get('history', { path });
    const diff = el('div', { className: 'diff history-diff' }, 'Pick a version to compare it with the file as it is now.');
    const restore = el('div', {});
    const rows = versions.map((v) => {
      const b = el('button', { type: 'button', className: 'quiet' }, el('b', { textContent: when(v.time) }), el('small', { textContent: WHY[v.why] ?? v.why }));
      b.onclick = async () => {
        for (const x of rows) x.classList.toggle('on', x === b);
        try {
          const { content } = await get('history/version', { path, id: v.id });
          const now = app.text(path);
          diff.replaceChildren(...(content === now ? ['Same as the file now.'] : app.wordDiff(now, content)));
          restore.replaceChildren(action('Restore this version', async () => { await app.restore(path, content); close(); say('Restored'); }));
        } catch (e) { diff.textContent = e.message; }
      };
      return b;
    });
    show(`History of ${path}`, versions.length ? el('div', { className: 'history' }, el('div', { className: 'history-list' }, ...rows), diff) : note('No earlier versions yet. They are kept from now on, as you edit.'), restore,
      note('Green is what restoring would add, red is what it would remove.'));
  }
  $('history').onclick = () => history().catch((e) => say(e.message));

  // ---------- Tools ----------
  async function words() {
    await app.saveAll();
    show('Word count', note('Counting…'));
    const r = await get('words', { main: main() });
    const rows = r.sections.filter((s) => s.text + s.headers + s.captions > 0).map((s) => el('tr', { className: s.level },
      el('td', { textContent: s.title, title: s.file }), el('td', { textContent: s.text }), el('td', { textContent: s.captions })));
    const all = r.total;
    show('Word count',
      el('p', {}, el('b', { textContent: `${all.text.toLocaleString()} words` }), ` in the text, ${all.headers} in headings, ${all.captions} in captions and footnotes.`),
      el('table', { className: 'words' }, el('tr', {}, el('th', { textContent: 'Section' }), el('th', { textContent: 'Text' }), el('th', { textContent: 'Captions' })), ...rows),
      note('Each heading includes everything under it. Counted by texcount; math, tables and the bibliography are left out.'));
  }

  async function references() {
    await app.saveAll();
    const r = await get('refs', { main: main() });
    const jump = (key) => (r.where[key] ? el('button', { type: 'button', textContent: 'Go to', onclick: () => { close(); app.openFile(r.where[key].path, r.where[key].line); } }) : '');
    const row = (title, detail, ...buttons) => el('div', { className: 'line' }, el('span', {}, el('b', { textContent: title }), detail ? el('small', { textContent: detail }) : ''), ...buttons);
    const group = (title, rows) => (rows.length ? el('details', { open: true }, el('summary', { textContent: `${title} (${rows.length})` }), ...rows) : '');
    const fileOf = new Map(r.entries.map((e) => [e.key, e.file]));
    const drop = (key) => el('button', { type: 'button', textContent: 'Remove', onclick: async () => {
      if (!confirm(`Remove ${key} from ${fileOf.get(key)}?`)) return;
      try { await app.saveAll(); await post('refs/remove', { file: fileOf.get(key), key }); await app.afterDiskChange(); await references(); say(`Removed ${key}. History has the old file.`); } catch (e) { say(e.message); }
    } });
    const summary = el('p', { role: 'status' }), checked = el('div', {});
    const fix = async (key, changes) => {
      await app.saveAll();
      await post('refs/fix', { file: fileOf.get(key), key, changes });
      await app.afterDiskChange();
    };
    /** One entry the online check has something to say about. */
    const result = (v) => {
      if (v.status !== 'differs') return row(v.key, v.note, jump(v.key), v.title ? el('button', { type: 'button', textContent: 'Find paper', onclick: () => papers(v.title) }) : '');
      const picks = v.changes.map((c) => {
        const box = el('input', { type: 'checkbox', checked: !v.guessed && c.field !== 'title' });
        return { c, box, row: el('label', { className: 'check' }, box, el('span', {}, `${c.field}: `, c.from === null ? '' : el('del', { textContent: c.from }), ' ', el('ins', { textContent: c.to }))) };
      });
      const card = el('div', { className: 'fix-card' });
      const apply = el('button', { type: 'button', textContent: 'Apply ticked', onclick: async () => {
        try { await fix(v.key, Object.fromEntries(picks.filter((p) => p.box.checked).map((p) => [p.c.field, p.c.to]))); card.replaceChildren(row(v.key, 'Updated')); } catch (e) { say(e.message); }
      } });
      card.append(row(v.key, v.title, jump(v.key), apply), v.guessed ? note('Found by its title. Check that it is the same paper and version, then tick what to change.') : '', ...picks.map((p) => p.row));
      return card;
    };
    const verifyAll = action(`Check ${r.entries.length} entries against published records`, async () => {
      checked.replaceChildren(); let good = 0, n = 0;
      for (const e of r.entries) {
        if (!checked.isConnected) return; // the dialog was closed
        summary.textContent = `Checking ${++n} of ${r.entries.length}: ${e.key}`;
        const v = await post('refs/verify', { file: e.file, key: e.key }).catch((x) => ({ key: e.key, status: 'unchecked', note: x.message }));
        if (v.status === 'ok') good++; else checked.append(result(v));
      }
      summary.textContent = `${good} of ${r.entries.length} match the published record.${good < r.entries.length ? ' The rest are below.' : ''}`;
    }, 'Checking…');
    const none = !r.undefined.length && !r.uncited.length && !r.duplicates.length && !r.same.length && !r.incomplete.length;
    show('Check references',
      r.entries.length ? el('div', {}, verifyAll, note('Sends each title or DOI to OpenAlex, Crossref and doi.org. Finds wrong years, missing DOIs and pages, and papers that may not exist.'), summary, checked) : '',
      none ? note('Every citation has an entry, and every entry is cited and complete.') : '',
      group('Cited but not in any .bib', r.undefined.map((k) => row(k, '', jump(k), el('button', { type: 'button', textContent: 'Find paper', onclick: () => papers(k.replace(/([a-z])(\d)/i, '$1 $2').replace(/[_:-]/g, ' ')) })))),
      group('In .bib but never cited', r.uncited.map((k) => row(k, '', jump(k), drop(k)))),
      group('Key used twice', r.duplicates.map((k) => row(k, '', jump(k)))),
      group('Same title under two keys', r.same.map((p) => row(p.join(' and '), '', jump(p[0]), jump(p[1])))),
      group('Missing fields', r.incomplete.map((e) => row(e.key, `No ${e.missing.join(', ')}`, jump(e.key)))));
  }

  // ---------- Find papers ----------
  let query = '', found = null;
  const picked = new Set();
  async function papers(search) {
    if (typeof search === 'string') { query = search; found = null; picked.clear(); }
    await app.saveAll();
    const { bibs } = await get('index', { main: main() });
    const all = bibs.length ? bibs : app.files().filter((f) => f.path.endsWith('.bib')).map((f) => f.path);
    const input = el('input', { value: query, placeholder: 'Title, author, topic, DOI or arXiv ID', ariaLabel: 'Search for papers' });
    const list = el('div', { className: 'papers' });
    const file = el('select', { ariaLabel: 'Add to' }, ...all.map((b) => el('option', { textContent: b })));
    const status = el('div', { role: 'status' });
    const chosen = () => [...picked].map((i) => found.results[i]);
    const copy = el('button', { type: 'button', className: 'primary' });
    const add = el('button', { type: 'button' });
    const label = () => {
      copy.textContent = picked.size ? `Copy BibTeX (${picked.size})` : 'Copy BibTeX';
      add.textContent = picked.size ? `Add ${picked.size} to .bib` : 'Add to .bib';
      copy.disabled = !picked.size; add.disabled = !picked.size || !all.length;
    };
    const draw = () => {
      list.replaceChildren(...(found?.results ?? []).map((p, i) => {
        const box = el('input', { type: 'checkbox', checked: picked.has(i) });
        box.onchange = () => { if (box.checked) picked.add(i); else picked.delete(i); label(); };
        const who = p.authors.length > 3 ? `${p.authors.slice(0, 3).join(', ')} et al.` : p.authors.join(', ');
        return el('label', { className: 'paper' }, box, el('span', {}, el('b', { textContent: p.title }),
          el('small', { textContent: [who, p.year, p.venue, p.cited === null ? '' : `cited ${p.cited.toLocaleString()}`].filter(Boolean).join(' · ') }),
          p.key ? el('small', { className: 'have', textContent: `Already in your .bib as ${p.key}` }) : '',
          p.doi ? el('a', { href: `https://doi.org/${encodeURI(p.doi)}`, target: '_blank', rel: 'noreferrer', textContent: p.doi }) : ''));
      }));
      if (found) list.prepend(note(found.results.length ? `From ${found.source}` : 'Nothing found', 'dim'));
      label();
    };
    const look = async () => {
      query = input.value; status.replaceChildren(note('Searching…'));
      try {
        found = await post('papers/search', { query, main: main() });
        picked.clear(); status.replaceChildren(); draw();
      } catch (e) { status.replaceChildren(note(e.message, 'bad')); }
    };
    const fetchChosen = async (button, then) => {
      button.disabled = true; status.replaceChildren(note('Fetching BibTeX…'));
      try {
        const r = await post('papers/bib', { main: main(), papers: chosen() });
        const problems = r.failed.map((f) => note(f, 'bad'));
        if (r.entries.length) await then(r.entries, problems); else status.replaceChildren(...problems);
      } catch (e) { status.replaceChildren(note(e.message, 'bad')); }
      label();
    };
    const keys = (entries) => `\\cite{${entries.map((e) => e.key).join(',')}}`;
    copy.onclick = () => fetchChosen(copy, async (entries, problems) => {
      const text = entries.map((e) => e.bib).join('\n\n');
      const ok = await navigator.clipboard.writeText(`${text}\n`).then(() => true, () => false);
      status.replaceChildren(note(ok ? `Copied ${entries.length} ${entries.length > 1 ? 'entries' : 'entry'}.` : 'Your browser blocked copying. Select the text below.'), ...problems, el('pre', { textContent: text }));
    });
    add.onclick = () => fetchChosen(add, async (entries, problems) => {
      await app.saveAll();
      await post('refs/add', { file: file.value, bib: entries.map((e) => e.bib).join('\n\n') });
      await app.afterDiskChange();
      picked.clear(); draw();
      const cite = keys(entries);
      const ok = await navigator.clipboard.writeText(cite).then(() => true, () => false);
      status.replaceChildren(note(`Added to ${file.value}. ${ok ? `${cite} is copied.` : `Cite with ${cite}`}`), ...problems);
    });
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); look(); } };
    show('Find papers',
      el('div', { className: 'search-row' }, input, el('button', { type: 'button', textContent: 'Search', onclick: look })),
      list,
      el('div', { className: 'paper-actions' }, copy, add, all.length ? file : note('Create a .bib file to add entries.')),
      status,
      note('Your search words go to OpenAlex and Crossref, and DOIs to doi.org. Check each entry before you cite it.'));
    draw();
    input.focus();
    if (typeof search === 'string') await look();
  }
  addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyP' && main()) { e.preventDefault(); papers().catch((x) => say(x.message)); }
  }, true);

  async function changes() {
    const { commits } = await get('commits');
    const pick = el('select', { ariaLabel: 'Compare with' }, ...commits.map((c) => el('option', { value: c.sha, textContent: `${c.short} · ${c.when} · ${c.subject}` })));
    const out = el('div', {});
    show('Changes PDF', commits.length ? el('div', {},
      note('Marks what was added and removed since a commit, for co-authors or a response to reviewers.'),
      el('label', {}, 'Compare the paper now with ', pick),
      action('Make PDF', async () => {
        out.replaceChildren();
        await app.saveAll();
        const r = await post('redline', { main: main(), sha: pick.value });
        out.replaceChildren(el('p', {}, el('a', { href: `/api/redline.pdf?${new URLSearchParams({ main: main() })}`, target: '_blank', textContent: 'Open the marked-up PDF' })),
          r.ok ? '' : note('LaTeX reported errors, so check the PDF. Changes inside tables and math can confuse latexdiff.'));
      }, 'Building…'), out) : note('This needs a git repository with at least one commit.'));
  }

  function submission() {
    const out = el('div', {});
    show('Submission zip',
      note('Only the files the paper uses, with comments removed and the .bbl included, as arXiv expects.'),
      action('Make zip', async () => {
        out.replaceChildren();
        await app.saveAll();
        const r = await post('bundle', { main: main() });
        out.replaceChildren(
          el('p', { className: r.builds ? '' : 'bad', textContent: r.builds ? 'Checked: these files compile on their own.' : 'Warning: these files did not compile on their own. Check the zip before submitting it.' }),
          el('p', {}, el('a', { href: `/api/bundle.zip?${new URLSearchParams({ main: main() })}`, textContent: `Download submission.zip (${size(r.size)})` })),
          el('details', {}, el('summary', { textContent: `${r.files.length} files` }), ...r.files.map((f) => el('div', { textContent: f }))));
      }, 'Building…'), out);
  }

  const TOOLS = { plot: plots(app, { show, note, action }), papers, words, references, changes, submission, deleted };
  for (const b of document.querySelectorAll('[data-tool]')) {
    b.onclick = async () => {
      $('tools').open = false;
      if (b.dataset.tool !== 'deleted' && !main()) return say('No file with \\documentclass found');
      try { await TOOLS[b.dataset.tool](); } catch (e) { show(b.querySelector('b').textContent, note(e.message, 'bad')); }
    };
  }
  addEventListener('pointerdown', (e) => { if (!$('tools').contains(e.target)) $('tools').open = false; });

  return { fileMenu, refresh: notes.refresh, mark: notes.mark, reveal: notes.reveal, compose: notes.compose, preview: notes.preview };
}
