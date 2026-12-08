import { test } from "node:test";
import assert from "node:assert/strict";
import { asShown } from "../src/logs.js";

test("a progress bar shows its last drawing; other lines are as written", () => {
  assert.equal(asShown("start\n10%\r20%\r30%\ndone"), "start\n30%\ndone");
  assert.equal(asShown("a\r\nb\r\n"), "a\nb\n");                       // CRLF endings
  assert.equal(asShown("50%\r\r100%\r"), "100%");                      // several "\r", one trailing
  assert.equal(asShown(null), "");
});
