// Buttons that appear beside selected text, in the editor and in the PDF.
import { StateField } from '@codemirror/state';
import { EditorView, showTooltip } from '@codemirror/view';

const button = (label, title, run) => {
  const b = document.createElement('button');
  Object.assign(b, { type: 'button', textContent: label, title });
  b.onmousedown = (e) => e.preventDefault(); // keep the selection
  b.onclick = run;
  return b;
};
const bar = (items) => {
  const d = document.createElement('div');
  d.className = 'selbar';
  d.setAttribute('role', 'toolbar');
  d.append(...items.map(([label, title, run]) => button(label, title, run)));
  return d;
};

/** `actions(tex)` lists [label, title, run] for the editor. */
export function selectionBar(actions, tex) {
  const make = (state) => {
    const s = state.selection.main;
    if (s.empty || !state.sliceDoc(s.from, s.to).trim()) return null;
    return { pos: s.from, above: true, create: () => ({ dom: bar(actions(tex)) }) };
  };
  return [
    StateField.define({ create: make, update: (v, tr) => (tr.selection || tr.docChanged ? make(tr.state) : v), provide: (f) => showTooltip.from(f) }),
    // Not while the mouse is still dragging.
    EditorView.domEventHandlers({ mousedown: (e, view) => { if (e.button === 0) { view.dom.classList.add('selecting'); addEventListener('mouseup', () => view.dom.classList.remove('selecting'), { once: true }); } } }),
  ];
}

/** The same for text selected in the PDF. */
export function pdfSelectionBar(pane, actions) {
  let open = null;
  const close = () => { open?.remove(); open = null; };
  pane.addEventListener('mousedown', (e) => { if (!open?.contains(e.target)) close(); });
  pane.addEventListener('mouseup', (e) => setTimeout(() => {
    if (open?.contains(e.target)) return;
    const s = getSelection(), text = s.toString().trim();
    if (!text || !s.rangeCount || !e.target.closest('.page')) return;
    const r = s.getRangeAt(0).getBoundingClientRect(), box = pane.getBoundingClientRect(), at = { target: e.target, clientX: r.left + 2, clientY: r.top + r.height / 2 };
    close();
    open = bar(actions(text, at).map(([label, title, run]) => [label, title, () => { close(); run(); }]));
    open.classList.add('floating');
    pane.append(open);
    Object.assign(open.style, { left: `${Math.max(4, Math.min(r.left - box.left, box.width - open.offsetWidth - 4))}px`, top: `${Math.max(38, r.top - box.top - open.offsetHeight - 6)}px` });
  }));
  pane.addEventListener('scroll', close, true);
}
