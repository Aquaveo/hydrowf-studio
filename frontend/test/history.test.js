import { test } from "node:test";
import assert from "node:assert/strict";
import * as H from "../src/history.js";

const A = { v: "a" }, B = { v: "b" }, C = { v: "c" };

test("undo walks back through the edits and redo forward again, to the same drafts", () => {
  let h = H.record(H.record(H.empty(), A), B);              // A -> B -> C (C is open)
  const back = H.undo(h, C);
  assert.equal(back.draft, B);
  const back2 = H.undo(back.history, B);
  assert.equal(back2.draft, A);
  assert.equal(H.undo(back2.history, A), null);              // nothing before A
  const fwd = H.redo(back2.history, A);
  assert.equal(fwd.draft, B);
  assert.equal(H.redo(fwd.history, B).draft, C);
  h = H.redo(fwd.history, B).history;
  assert.equal(H.redo(h, C), null);                          // nothing after C
});

test("an edit after an undo drops what could have been redone", () => {
  const back = H.undo(H.record(H.empty(), A), B);           // B undone: A open, B redoable
  const h = H.record(back.history, A);                       // A edited into something new
  assert.deepEqual(h.future, []);
  assert.equal(H.undo(h, C).draft, A);
});

test("only the last LIMIT edits are kept", () => {
  let h = H.empty();
  for (let i = 0; i < H.LIMIT + 5; i++) h = H.record(h, { v: i });
  assert.equal(h.past.length, H.LIMIT);
  assert.deepEqual(h.past[0], { v: 5 });
});
