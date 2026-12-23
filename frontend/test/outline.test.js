import { test } from "node:test";
import assert from "node:assert/strict";
import { OUTLINE_ROWS, SEARCH_ROWS, TABLE_COLUMNS, crumbs, focusable, jsonLines, openTo, outlineRows, pathAtLine, pathLabel, searchRows, siblingTable, tableable, valueAt, widenTo } from "../src/configs.js";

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
  assert.deepEqual(shown([rows.at(-1)]), [["…", "20 more", null]]);
  assert.equal(rows.at(-1).more, 20);
  const opened = openTo(many, Infinity);                                       // only what is drawn is opened
  assert.ok(opened.has(JSON.stringify([`cat-${OUTLINE_ROWS - 1}`])) && !opened.has(JSON.stringify([`cat-${OUTLINE_ROWS}`])));
});

test("each row has its own path, a plain value's too; a plain root is at the root", () => {
  assert.deepEqual(outlineRows(VALUE.connections[0], ["connections", 0]).map((r) => r.at), [["connections", 0, "model"], ["connections", 0, "from"]]);
  assert.deepEqual(outlineRows("plain")[0].at, []);
});

test("jsonLines puts each setting on the lines JSON.stringify(value, null, 2) writes it on", () => {
  const lines = JSON.stringify(VALUE, null, 2).split("\n");
  const spans = jsonLines(VALUE);
  assert.deepEqual(spans.get("[]"), [1, lines.length]);
  for (const [key, [first, last]] of spans) {
    const path = JSON.parse(key);
    if (!path.length) continue;
    const k = path.at(-1);
    const opening = typeof k === "number" ? lines[first - 1].trim() : lines[first - 1].trim().replace(/^"[^"]*": /, "");
    const value = path.reduce((v, step) => v[step], VALUE);
    if (typeof k === "string") assert.ok(lines[first - 1].trim().startsWith(JSON.stringify(k) + ":"), `${key} starts on its key`);
    assert.equal(opening.replace(/,$/, ""), (JSON.stringify(value, null, 2).split("\n")[0]), `${key} starts with its value`);
    assert.equal(last - first + 1, JSON.stringify(value, null, 2).split("\n").length, `${key} spans its lines`);
  }
});

test("pathAtLine finds the innermost setting a line belongs to, its closing bracket included", () => {
  const spans = jsonLines(VALUE);
  const lineOf = (path) => spans.get(JSON.stringify(path));
  assert.deepEqual(pathAtLine(spans, lineOf(["connections", 0, "from"])[0]), ["connections", 0, "from"]);
  assert.deepEqual(pathAtLine(spans, lineOf(["connections", 0])[1]), ["connections", 0]);   // its "}"
  assert.deepEqual(pathAtLine(spans, lineOf(["time"])[0]), ["time"]);
  assert.deepEqual(pathAtLine(spans, 1), []);
  assert.deepEqual(pathAtLine(jsonLines("plain"), 1), []);
});

test("valueAt follows a path; focusable is an object or list with something in it", () => {
  assert.equal(valueAt(VALUE, ["connections", 0, "model"]), "cfe");
  assert.equal(valueAt(VALUE, ["time", "step", "deeper"]), undefined);
  assert.deepEqual([VALUE.time, VALUE.models, VALUE.empty, VALUE.list, 3, null].map(focusable), [true, true, false, false, false, false]);
});

test("the breadcrumb is All and each level of the selection; the focus is the current one", () => {
  const trail = (c) => c.map((x) => [x.label, x.focusable, x.current]);
  assert.deepEqual(trail(crumbs(VALUE, [], ["connections", 0, "model"])),
    [["All", true, true], ["connections", true, false], ["[0]", true, false], ["model", false, false]]);
  assert.deepEqual(trail(crumbs(VALUE, ["connections"], ["connections", 0])),
    [["All", true, false], ["connections", true, true], ["[0]", true, false]]);
  assert.deepEqual(crumbs(VALUE, ["connections"], ["time"]).map((x) => x.label), ["All", "connections"], "a selection outside the focus: the focus's path");
  assert.deepEqual(crumbs(VALUE, [], null).map((x) => x.label), ["All"]);
});

test("search finds keys and plain values in any case, in the text's order, with their paths", () => {
  const found = (q) => searchRows(VALUE, q).rows.map((r) => [r.at, r.key, r.text]);
  assert.deepEqual(found("MODEL"), [[["models"], "models", "[2 items]"], [["connections", 0, "model"], "model", "cfe"]]);
  assert.deepEqual(found("nom"), [[["models", 1], "[1]", "nom"]], "a list item matches by its value, not its place");
  assert.deepEqual(found("3600"), [[["time", "step"], "step", "3600"]], "numbers are searched as written");
  assert.deepEqual(found("  "), [], "a blank search finds nothing");
  assert.deepEqual(searchRows("plain text", "TEXT").rows.map((r) => r.text), ["plain text"]);
});

test("search lists SEARCH_ROWS matches and counts the rest", () => {
  const many = Object.fromEntries(Array.from({ length: SEARCH_ROWS + 30 }, (_, i) => [`cat-${i}`, { init_config: `./cat-${i}.ini` }]));
  const { rows, total } = searchRows(many, "init_config");
  assert.equal(rows.length, SEARCH_ROWS);
  assert.equal(total, SEARCH_ROWS + 30);
});

test("a longer limit draws more rows, and says what is left", () => {
  const many = Object.fromEntries(Array.from({ length: OUTLINE_ROWS + 20 }, (_, i) => [`cat-${i}`, { k: i }]));
  assert.equal(outlineRows(many, [], OUTLINE_ROWS * 2).length, OUTLINE_ROWS + 20, "all of them, and no more-row");
  assert.equal(outlineRows(many, [], 10).at(-1).more, OUTLINE_ROWS + 10);
});

test("widenTo draws each level of a path that sits past a list's first rows", () => {
  const cats = Object.fromEntries(Array.from({ length: 450 }, (_, i) => [`cat-${i}`, { modules: Array.from({ length: 300 }, (_, j) => j) }]));
  const value = { catchments: cats };
  const shown = widenTo(value, ["catchments", "cat-420", "modules", 250], new Map());
  assert.deepEqual([...shown], [['["catchments"]', OUTLINE_ROWS * 3], ['["catchments","cat-420","modules"]', OUTLINE_ROWS * 2]]);
  assert.deepEqual([...widenTo(value, ["catchments", "cat-3"], new Map())], [], "inside the first rows: nothing to raise");
});

const MODULES = [
  { name: "bmi_c", params: { model_type_name: "PET", init_config: "./pet/{{id}}.ini", fixed_time_step: false } },
  { name: "bmi_c", params: { model_type_name: "CFE", init_config: "./cfe/{{id}}.ini", fixed_time_step: false, map: { a: "b" } } },
];
const CATS = {
  "cat-1": { formulations: [{ params: { init_config: "./cfe/cat-1.ini", step: 3600 } }] },
  "cat-2": { formulations: [{ params: { init_config: "./cfe/cat-2.ini", step: 3600 } }] },
  "cat-3": { formulations: [{ params: { init_config: "./cfe/cat-3.ini", step: 3600 } }] },
};

test("a table needs two or more children, each an object, with a key they all have", () => {
  assert.deepEqual([MODULES, CATS, [MODULES[0]], ["a", "b"], [{ a: 1 }, [1]], {}, "x"].map(tableable), [true, true, false, false, false, false, false]);
  assert.equal(tableable({ global: { formulations: [] }, catchments: { "cat-1": {} } }), false, "sections, not rows");
});

test("a table shows only the settings that differ, by their path from each row, and counts the rest", () => {
  const t = siblingTable(MODULES);
  assert.deepEqual(t.columns, [["params", "model_type_name"], ["params", "init_config"], ["params", "map", "a"]]);
  assert.deepEqual(t.prefix, ["params"]);
  assert.deepEqual(t.labels, ["model_type_name", "init_config", "map.a"]);
  assert.deepEqual(t.rows.map((r) => [r.key, r.k, r.cells]), [["[0]", 0, ["PET", "./pet/{{id}}.ini", null]], ["[1]", 1, ["CFE", "./cfe/{{id}}.ini", "b"]]]);
  assert.equal(t.same, 2, "name and fixed_time_step");
  assert.equal(t.more, 0);
});

test("one differing setting: its shared start is shown once, the header is its last key", () => {
  const t = siblingTable(CATS);
  assert.deepEqual(t.labels, ["init_config"]);
  assert.equal(pathLabel(t.prefix), "formulations[0].params");
  assert.deepEqual(t.rows.map((r) => r.cells[0]), ["./cfe/cat-1.ini", "./cfe/cat-2.ini", "./cfe/cat-3.ini"]);
  assert.equal(t.same, 1);
});

test("a table shows TABLE_COLUMNS columns and counts the rest", () => {
  const wide = [0, 1].map((r) => Object.fromEntries(Array.from({ length: TABLE_COLUMNS + 5 }, (_, i) => [`k${i}`, r])));
  const t = siblingTable(wide);
  assert.equal(t.columns.length, TABLE_COLUMNS);
  assert.equal(t.more, 5);
  assert.deepEqual(t.prefix, []);
});
