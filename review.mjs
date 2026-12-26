// Compare text before and after an agent turn, and undo single changes later.
import { diffLines } from 'diff';

const lines = (s) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** Changed regions as line ranges: before[a0,a1) became after[b0,b1). */
export function splices(before, after) {
  const out = [];
  let a = 0, b = 0, cur = null;
  for (const p of diffLines(before, after)) {
    const n = lines(p.value).length;
    if (!p.added && !p.removed) { a += n; b += n; cur = null; continue; }
    if (!cur) out.push(cur = { a0: a, a1: a, b0: b, b1: b });
    if (p.removed) cur.a1 = a += n; else cur.b1 = b += n;
  }
  return out;
}

export function hunks(before, after) {
  const A = lines(before), B = lines(after);
  return splices(before, after).map((s) => ({ ...s, oldText: A.slice(s.a0, s.a1).join(''), newText: B.slice(s.b0, s.b1).join(''), line: s.b0 + 1, status: 'pending' }));
}

/** Undo one hunk in `current`, which may have changed since `after`. Returns null if that exact text was edited since. */
export function undo(after, current, h) {
  let shift = 0;
  for (const s of splices(after, current)) {
    if (s.a1 <= h.b0 && !(s.a0 === h.b0 && s.a1 === h.b0 && h.b0 === h.b1)) shift += (s.b1 - s.b0) - (s.a1 - s.a0);
    else if (s.a0 < h.b1 || s.a0 === h.b0) return null;
  }
  const C = lines(current);
  if (C.slice(h.b0 + shift, h.b1 + shift).join('') !== h.newText) return null;
  C.splice(h.b0 + shift, h.b1 - h.b0, ...lines(h.oldText));
  return C.join('');
}
