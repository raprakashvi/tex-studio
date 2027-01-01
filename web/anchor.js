// Finds the text a comment was made on, even after the file has been edited around it.
const AROUND = 60;

export function anchor(text, from, to) {
  return { quote: text.slice(from, to), before: text.slice(Math.max(0, from - AROUND), from), after: text.slice(to, to + AROUND), line: text.slice(0, from).split('\n').length };
}

const tail = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; };
const head = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };

/** Returns { from, to, changed } or null if the place can no longer be found. */
export function locate(text, c) {
  if (!c.quote) return null;
  let best = null;
  for (let at = text.indexOf(c.quote); at >= 0; at = text.indexOf(c.quote, at + 1)) {
    const score = tail(text.slice(Math.max(0, at - AROUND), at), c.before) + head(text.slice(at + c.quote.length, at + c.quote.length + AROUND), c.after);
    const far = Math.abs(text.slice(0, at).split('\n').length - c.line);
    if (!best || score > best.score || (score === best.score && far < best.far)) best = { from: at, to: at + c.quote.length, score, far, changed: false };
  }
  if (best) return { from: best.from, to: best.to, changed: false };
  // The words themselves were edited: look for what stood on both sides of them.
  // Try long surroundings first, then shorter ones, in case those were edited too.
  for (const n of [30, 20, 12]) {
    const lead = c.before.slice(-n), trail = c.after.slice(0, n);
    // Near the start or end of a file there is less to go on.
    if (lead.length < 8 || trail.length < 8) return null;
    const a = text.indexOf(lead);
    if (a < 0) continue;
    const from = a + lead.length, to = text.indexOf(trail, from);
    if (to > from && to - from <= c.quote.length * 3 + 200) return { from, to, changed: true };
  }
  return null;
}
