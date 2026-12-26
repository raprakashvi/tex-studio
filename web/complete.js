// Suggestions while typing LaTeX.
const ENVS = 'abstract align align* aligned algorithm algorithmic array bmatrix cases center description document enumerate equation equation* figure figure* flushleft flushright gather gather* itemize matrix minipage multline pmatrix proof quote split subequations subfigure table table* tabular tabularx theorem verbatim'.split(' ');
const CMDS = 'alpha approx bar begin beta bf bibliography bibliographystyle caption cdot cdots centering chi cite citep citet clearpage cref Cref delta Delta documentclass dots emph end epsilon eqref eta exp footnote forall frac gamma Gamma geq gets hat hline hspace in includegraphics infty input int item kappa label lambda Lambda ldots left leq lim linewidth log mathbb mathbf mathcal mathrm max min mu nabla neq newcommand noindent nu omega Omega overline pageref paragraph partial phi Phi pi Pi pm prod propto psi Psi quad qquad ref rho right rightarrow section sigma Sigma sim sqrt subsection subsubsection sum tau text textbf textit textsuperscript textsubscript texttt textwidth theta Theta tilde times underline url usepackage varepsilon vec vspace xi zeta'.split(' ');

/** Every typed word must appear somewhere; matches at the start of the name come first. */
function search(items, query, name, text) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.map((it) => {
    const n = name(it).toLowerCase(), all = `${n} ${text(it).toLowerCase()}`;
    if (!words.every((w) => all.includes(w))) return null;
    return [it, !words.length ? 0 : n.startsWith(words[0]) ? 0 : n.includes(words[0]) ? 1 : 2];
  }).filter(Boolean).sort((a, b) => a[1] - b[1]).slice(0, 60).map((x) => x[0]);
}

function chooseEnv(view, completion, from, to) {
  const env = completion.label, after = view.state.sliceDoc(to, view.state.doc.lineAt(to).to);
  if (!/^\}?\s*$/.test(after)) return view.dispatch({ changes: { from, to, insert: env }, selection: { anchor: from + env.length } });
  const indent = view.state.doc.lineAt(from).text.match(/^\s*/)[0];
  const head = `${env}}\n${indent}  `;
  view.dispatch({ changes: { from, to: to + (after[0] === '}' ? 1 : 0), insert: `${head}\n${indent}\\end{${env}}` }, selection: { anchor: from + head.length }, userEvent: 'input.complete' });
}

export function completions(index, files, open) {
  return (ctx) => {
    const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 1500), ctx.pos);
    const line = ctx.state.doc.lineAt(ctx.pos);
    if (/(^|[^\\])%/.test(line.text.slice(0, ctx.pos - line.from))) return null;
    const arg = before.match(/\\([a-zA-Z]+)\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}\\]*)$/);
    if (arg) {
      const [, cmd, inside] = arg;
      const many = /cite|cref$/i.test(cmd);
      const query = many ? inside.slice(inside.lastIndexOf(',') + 1).trimStart() : inside;
      const from = ctx.pos - query.length;
      const list = (options) => (options.length ? { from, options, filter: false } : null);
      if (/cite/i.test(cmd)) {
        return list(search(index().cites, query, (c) => c.key, (c) => `${c.title} ${c.names} ${c.year}`)
          .map((c) => ({ label: c.key, detail: [c.author, c.year].filter(Boolean).join(', '), info: [c.title, c.venue].filter(Boolean).join('\n'), type: 'text' })));
      }
      if (/ref$/i.test(cmd) && cmd !== 'href') {
        // Labels in the open file come from the editor, so unsaved ones appear too.
        const here = open(), text = ctx.state.doc.toString();
        const saved = new Map(index().labels.map((l) => [l.label, l]));
        for (const m of text.matchAll(/\\label\{([^}]+)\}/g)) if (!saved.has(m[1])) saved.set(m[1], { label: m[1], near: '', file: here });
        return list(search([...saved.values()], query, (l) => l.label, (l) => l.near)
          .map((l) => ({ label: l.label, detail: l.near.length > 45 ? `${l.near.slice(0, 45)}…` : l.near, type: 'text' })));
      }
      if (cmd === 'begin') return list(search(ENVS, query, (e) => e, () => '').map((label) => ({ label, apply: chooseEnv, type: 'keyword' })));
      if (cmd === 'end') {
        const stack = [];
        for (const m of ctx.state.sliceDoc(0, line.from).replace(/(^|[^\\])%.*$/gm, '$1').matchAll(/\\(begin|end)\{([^}]+)\}/g)) if (m[1] === 'begin') stack.push(m[2]); else stack.pop();
        return list(search(stack.slice(-1), query, (e) => e, () => '').map((label) => ({ label, type: 'keyword' })));
      }
      const kind = cmd === 'includegraphics' ? (f) => f.kind === 'image' : /^(input|include|subfile)$/.test(cmd) ? (f) => f.path.endsWith('.tex') : null;
      return kind && list(search(files().filter(kind), query, (f) => f.path, () => '').map((f) => ({ label: f.path, type: 'text' })));
    }
    const c = ctx.matchBefore(/\\[a-zA-Z]+$/);
    if (!c) return null;
    const own = index().commands;
    return { from: c.from, validFor: /^\\[a-zA-Z]*$/, options: [...own.map((x) => ({ label: `\\${x}`, detail: 'yours', boost: 1, type: 'function' })), ...CMDS.filter((x) => !own.includes(x)).map((x) => ({ label: `\\${x}`, type: 'function' }))] };
  };
}
