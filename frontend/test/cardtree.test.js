import { test } from "node:test";
import assert from "node:assert/strict";
import { CARD, cardTree, openTo } from "../src/configs.js";

const VALUE = { models: ["sloth", "nom"], connections: [{ model: "cfe", from: "forcing" }], time: { step: 3600 },
                none: null, on: true, empty: {}, list: [] };
const rowsOf = (tree, title) => tree.cards.find((c) => c.title === title).rows.map((r) => [r.key, r.text, r.child?.shown]);

test("a card per shown object or list; a row per key, a plain value as it is and a nested one by its size", () => {
  const tree = cardTree(VALUE, openTo(VALUE, 1));
  assert.deepEqual(tree.cards.map((c) => c.title), ["settings", "models", "connections", "time"]);
  assert.deepEqual(rowsOf(tree, "settings"), [["models", "[2 items]", true], ["connections", "[1 item]", true],
    ["time", "{1 key}", true], ["none", "null", undefined], ["on", "true", undefined], ["empty", "{}", undefined],
    ["list", "[]", undefined]]);                                       // empty ones: no card to open
  assert.deepEqual(rowsOf(tree, "models"), [["[0]", "sloth", undefined], ["[1]", "nom", undefined]]);
  assert.deepEqual(rowsOf(tree, "connections"), [["[0]", "{2 keys}", false]]);   // depth 2: hidden to start
  assert.deepEqual(tree.links.map((l) => [l.from, l.row, l.to]),
                   [["[]", 0, '["models"]'], ["[]", 1, '["connections"]'], ["[]", 2, '["time"]']]);
});

test("opening a card shows it and its link, titled after its list; Expand all and Collapse all", () => {
  const open = openTo(VALUE, 1).add(JSON.stringify(["connections", 0]));
  const tree = cardTree(VALUE, open);
  const item = tree.cards.find((c) => c.title === "connections[0]");
  assert.deepEqual([item.depth, item.x, item.rows.map((r) => r.text)], [2, 2 * (CARD.w + CARD.gap), ["cfe", "forcing"]]);
  assert.ok(tree.links.some((l) => l.to === '["connections",0]'));
  assert.deepEqual(cardTree(VALUE, openTo(VALUE, Infinity)).cards.length, 5);
  assert.deepEqual(cardTree(VALUE, new Set()).cards.map((c) => c.title), ["settings"]);   // the root always shows
});

test("keys with dots and brackets are kept apart: paths are arrays", () => {
  const value = { "a.b": { x: 1 }, a: { b: { x: 2 } }, "c[0]": { y: 1 } };
  const tree = cardTree(value, openTo(value, Infinity));
  assert.deepEqual(tree.cards.map((c) => c.key), ['[]', '["a.b"]', '["a"]', '["a","b"]', '["c[0]"]']);
  assert.equal(tree.cards.find((c) => c.key === '["c[0]"]').title, "c[0]");
});

test("a root that isn't an object is one card; a long one stops at CARD.rows and says how many more", () => {
  assert.deepEqual(rowsOf(cardTree("plain", new Set()), "settings"), [["value", "plain", undefined]]);
  assert.deepEqual(rowsOf(cardTree([1, 2], new Set()), "settings"), [["[0]", "1", undefined], ["[1]", "2", undefined]]);
  const many = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`cat-${i}`, { k: i }]));
  const [root] = cardTree(many, openTo(many, Infinity)).cards;
  assert.equal(root.rows.length, CARD.rows + 1);
  assert.deepEqual(root.rows.at(-1), { key: "…", text: "70 more (in the text)" });
  assert.equal(cardTree(many, openTo(many, Infinity)).cards.length, 1 + CARD.rows);   // the rest aren't drawn
  assert.equal(root.h, CARD.head + (CARD.rows + 1) * CARD.row);
});

test("no two cards in a column overlap, and a parent sits level with its first child", () => {
  const value = { a: { b: { c: [1, 2, 3], d: { e: 1 } }, f: [{ g: 1 }, { h: 2 }] }, i: Array.from({ length: 30 }, (_, n) => n) };
  const { cards } = cardTree(value, openTo(value, Infinity));
  for (const card of cards) {
    for (const other of cards) {
      if (card !== other && card.x === other.x) {
        assert.ok(card.y + card.h <= other.y || other.y + other.h <= card.y, `${card.title} overlaps ${other.title}`);
      }
    }
  }
  const byKey = Object.fromEntries(cards.map((c) => [c.key, c]));
  assert.equal(byKey['["a"]'].y, byKey['["a","b"]'].y);
});
