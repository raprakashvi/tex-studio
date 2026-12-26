import test from 'node:test';
import assert from 'node:assert/strict';
import { hunks, undo } from '../review.mjs';

const before = 'a\nb\nc\nd\ne\nf\n', after = 'a\nB\nc\ne\nf\nnew\n'; // change, delete, add

test('undoing every hunk, in any order, restores the original', () => {
  for (const order of [[0, 1, 2], [2, 1, 0], [1, 2, 0], [1, 0, 2]]) {
    const h = hunks(before, after);
    assert.equal(h.length, 3);
    let cur = after;
    for (const i of order) { cur = undo(after, cur, h[i]); assert.notEqual(cur, null, `order ${order}`); }
    assert.equal(cur, before);
  }
});
test('later edits elsewhere are kept', () => {
  const h = hunks(before, after);
  assert.equal(undo(after, 'mine\n' + after, h[0]), 'mine\na\nb\nc\ne\nf\nnew\n');
});
test('refuses when the changed text was edited since', () => {
  const h = hunks(before, after);
  assert.equal(undo(after, after.replace('B', 'BB'), h[0]), null);
  assert.equal(undo(after, after.replace('B\n', ''), h[0]), null);
});
test('handles repeated lines and a missing final newline', () => {
  const b = 'x\nx\nx', a = 'x\ny\nx\nx';
  const h = hunks(b, a);
  assert.equal(h.reduce((c, k) => undo(a, c, k), a), b);
});
