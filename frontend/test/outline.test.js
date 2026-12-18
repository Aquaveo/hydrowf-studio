import { test } from "node:test";
import assert from "node:assert/strict";
import { OUTLINE_ROWS, openTo, outlineRows } from "../src/configs.js";

const VALUE = { models: ["sloth", "nom"], connections: [{ model: "cfe", from: "forcing" }], time: { step: 3600 },
                none: null, on: true, empty: {}, list: [] };
const shown = (rows) => rows.map((r) => [r.key, r.text, r.path]);

test("a row per key: a plain value as it is, an object or list by its size and the path that opens it", () => {
  assert.deepEqual(shown(outlineRows(VALUE)), [["models", "[2 items]", ["models"]], ["connections", "[1 item]", ["connections"]],
    ["time", "{1 key}", ["time"]], ["none", "null", null], ["on", "true", null], ["empty", "{}", null], ["list", "[]", null]]);
  assert.deepEqual(shown(outlineRows(VALUE.connections, ["connections"])), [["[0]", "{2 keys}", ["connections", 0]]]);
  assert.deepEqual(shown(outlineRows(VALUE.connections[0], ["connections", 0])), [["model", "cfe", null], ["from", "forcing", null]]);
});

test("keys with dots and brackets stay whole: paths are arrays", () => {
  const value = { "a.b": { x: 1 }, "c[0]": { y: 1 } };
  assert.deepEqual(outlineRows(value).map((r) => r.path), [["a.b"], ["c[0]"]]);
  assert.ok(openTo(value, Infinity).has(JSON.stringify(["c[0]"])));
});

test("openTo opens every object or list down to a depth (the root is 0)", () => {
  assert.deepEqual([...openTo(VALUE, 1)].sort(), ['["connections"]', '["empty"]', '["list"]', '["models"]', '["time"]', "[]"].sort());
  assert.ok(!openTo(VALUE, 1).has(JSON.stringify(["connections", 0])));
  assert.ok(openTo(VALUE, 2).has(JSON.stringify(["connections", 0])));
});

test("a plain root is one row; a long one stops at OUTLINE_ROWS and says how many more", () => {
  assert.deepEqual(shown(outlineRows("plain")), [["value", "plain", null]]);
  const many = Object.fromEntries(Array.from({ length: OUTLINE_ROWS + 20 }, (_, i) => [`cat-${i}`, { k: i }]));
  const rows = outlineRows(many);
  assert.equal(rows.length, OUTLINE_ROWS + 1);
  assert.deepEqual(shown([rows.at(-1)]), [["…", "20 more (in the text)", null]]);
  const opened = openTo(many, Infinity);                                       // only what is drawn is opened
  assert.ok(opened.has(JSON.stringify([`cat-${OUTLINE_ROWS - 1}`])) && !opened.has(JSON.stringify([`cat-${OUTLINE_ROWS}`])));
});
