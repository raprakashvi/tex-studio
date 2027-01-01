// The plot builder dialog.
export function plots(app, { show, note, action }) {
  const { $, el, get, call, say } = app;
  const post = (url, body) => call('POST', `/api/plot/${url}`, body);
  const field = (label, control) => el('label', {}, label, control);
  const input = (value = '', placeholder = '') => el('input', { value, placeholder });
  const select = (options, value) => { const s = el('select', {}, ...options.map(([v, t]) => el('option', { value: v, textContent: t }))); if (value !== undefined) s.value = value; return s; };
  const check = (text, on) => { const box = el('input', { type: 'checkbox', checked: on }); return { box, row: el('label', { className: 'check' }, box, text) }; };

  return async function open() {
    await app.saveAll();
    const main = $('main').value;
    const { plots: made } = await get('plot/list', { main });
    const dataFiles = app.files().filter((f) => /\.(csv|tsv|txt|dat)$/i.test(f.path)).map((f) => f.path);
    const pasteValue = '__paste__';

    const existing = select([['', 'A new plot'], ...made.map((p, i) => [i, p.name])]);
    const source = select([...dataFiles.map((f) => [f, f]), [pasteValue, 'Paste data…']]);
    const paste = el('textarea', { rows: 5, placeholder: 'x,accuracy,error\n1,0.62,0.03\n2,0.71,0.02', ariaLabel: 'Data' });
    const name = input('', 'accuracy');
    const type = select([['line', 'Line'], ['scatter', 'Scatter'], ['bar', 'Bar']]);
    const x = el('select', {});
    const series = el('div', { className: 'series' });
    const xlabel = input(), ylabel = input(), caption = input();
    const width = select([['0.5', 'Half the text width'], ['0.8', 'Most of it'], ['1', 'Full width']], '0.8');
    const logx = check('Log x', false), logy = check('Log y', false), grid = check('Grid', true);
    const pkg = check('Load pgfplots in the main file if needed', true);
    const insert = check('Insert the figure at the cursor', true);
    const canvas = el('canvas', { className: 'plot-canvas' });
    const status = el('p', { className: 'dim', role: 'status', textContent: 'Choose data to see a preview.' });
    let info = null, current = null, timer, seq = 0;

    const from = () => (source.value === pasteValue ? { data: paste.value } : { file: source.value });
    const spec = () => ({
      type: type.value, x: +x.value, width: +width.value, xlabel: xlabel.value, ylabel: ylabel.value, caption: caption.value, logx: logx.box.checked, logy: logy.box.checked, grid: grid.box.checked,
      ys: [...series.querySelectorAll('.y')].filter((r) => r.querySelector('input[type=checkbox]').checked).map((r) => ({ col: +r.dataset.col, label: r.querySelector('input:not([type])').value, err: r.querySelector('select').value === '' ? null : +r.querySelector('select').value })),
    });
    const request = () => ({ main, name: name.value.trim() || 'plot', ...from(), spec: spec() });

    function later() { clearTimeout(timer); timer = setTimeout(preview, 600); }
    async function preview() {
      const mine = ++seq;
      if (!info) return;
      status.textContent = 'Drawing…'; status.className = 'dim';
      try {
        await post('preview', request());
        if (mine !== seq || !canvas.isConnected) return;
        await app.drawPdf(`/api/plot.pdf?t=${Date.now()}`, canvas);
        status.textContent = 'Preview';
      } catch (e) { if (mine === seq) { status.textContent = e.message; status.className = 'bad'; } }
    }

    function drawSeries(chosen) {
      const numbers = info.columns.map((c, i) => [i, c]).filter(([i]) => info.numeric[i]);
      series.replaceChildren(...numbers.filter(([i]) => i !== +x.value).map(([i, c], n) => {
        const was = chosen?.find((y) => y.col === i);
        const on = el('input', { type: 'checkbox', checked: chosen ? !!was : n === 0 });
        const label = input(was?.label ?? '', 'Legend name');
        label.ariaLabel = `Legend name for ${c}`;
        const err = select([['', 'No error bars'], ...numbers.filter(([j]) => j !== i).map(([j, d]) => [j, `± ${d}`])], was?.err ?? '');
        err.ariaLabel = `Error bars for ${c}`;
        return el('div', { className: 'y' }, el('label', { className: 'check' }, on, c), label, err);
      }));
      [...series.children].forEach((r, n) => { r.dataset.col = numbers.filter(([i]) => i !== +x.value)[n][0]; });
    }

    async function readData(saved) {
      paste.hidden = source.value !== pasteValue;
      info = null; x.replaceChildren(); series.replaceChildren();
      if (source.value === pasteValue && !paste.value.trim()) return;
      try { info = await post('columns', { main, ...from() }); } catch (e) { status.textContent = e.message; status.className = 'bad'; return; }
      x.replaceChildren(...info.columns.map((c, i) => el('option', { value: i, textContent: c })));
      x.value = saved?.x ?? 0;
      drawSeries(saved?.ys);
      later();
    }

    existing.onchange = async () => {
      const p = made[existing.value];
      current = p ?? null;
      name.value = p?.name ?? ''; name.disabled = !!p;
      insert.box.checked = !p;
      if (p) {
        const s = p.spec;
        type.value = s.type; width.value = String(s.width); xlabel.value = s.xlabel; ylabel.value = s.ylabel; caption.value = s.caption;
        logx.box.checked = s.logx; logy.box.checked = s.logy; grid.box.checked = s.grid;
        source.value = p.file;
      }
      status.className = 'dim';
      await readData(p?.spec);
      if (p?.edited) { status.textContent = 'This figure was changed by hand, or its data is gone. Saving replaces it.'; status.className = 'bad'; clearTimeout(timer); }
    };
    source.onchange = () => readData();
    let pasteTimer;
    paste.oninput = () => { clearTimeout(pasteTimer); pasteTimer = setTimeout(() => readData(), 500); };
    x.onchange = () => { drawSeries(spec().ys); later(); };
    for (const c of [type, width, logx.box, logy.box, grid.box]) c.addEventListener('change', later);
    for (const c of [xlabel, ylabel]) c.addEventListener('input', later);
    series.addEventListener('input', later);

    const save = action('Save figure', async () => {
      const path = app.openPath();
      const r = await post('save', { ...request(), name: name.value.trim(), replace: !!current, addPackage: pkg.box.checked });
      await app.refreshProject();
      await app.checkDisk();
      if (insert.box.checked && /\.tex$/.test(path ?? '') && app.openPath() === path) app.insert(r.block);
      $('panel').close();
      say(`Saved ${r.path}${r.preamble ? ' and added pgfplots to the main file' : ''}`);
      await app.saveAll();
      app.compile();
    }, 'Saving…');

    show('Plot builder', el('div', { className: 'plot' },
      el('div', { className: 'plot-form' },
        made.length ? field('Open', existing) : '',
        field('Data', source), paste,
        field('Name', name), field('Kind', type), field('X axis', x),
        el('div', {}, 'Columns to plot', series),
        field('X label', xlabel), field('Y label', ylabel), field('Caption', caption), field('Size', width),
        el('div', { className: 'search-row' }, logx.row, logy.row, grid.row)),
      el('div', { className: 'plot-side' }, status, canvas, insert.row, pkg.row, save,
        note('Labels are LaTeX, so $\\alpha$ works and a literal % or _ needs a backslash. Data you paste is saved in data/.'))));
    $('panel').classList.add('wide');
    await readData();
  };
}
