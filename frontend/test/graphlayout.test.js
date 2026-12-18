import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BOX, graphLayout, graphOf, picked } from "../src/configs.js";

const HINT = { nodes: "/models", edges: "/connections", from: "from", from_port: "output", to: "model",
               to_port: "input", sources: ["forcing"], ordered: true, groups: "/groups", group_label: "catchments" };
const c = (model, input, from, output) => ({ model, input, from, output });
const labels = (row) => row.arrows.map(({ label: l }) => ({ x: l.x - l.w / 2, y: l.y - l.h / 2, w: l.w, h: l.h }));
const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

test("a line of boxes per row: the sources used, the nodes in order, then names not in the graph", () => {
  const graph = graphOf({ models: ["a", "b"], connections: [c("b", "x", "forcing", "X"), c("b", "y", "zz", "Y")] }, HINT, null);
  const [row] = graphLayout(graph).rows;
  assert.deepEqual(row.boxes.map((b) => [b.name, b.kind, b.x]),
                   [["forcing", "source", 0], ["a", "node", BOX.w + BOX.gap], ["b", "node", 2 * (BOX.w + BOX.gap)],
                    ["zz", "outside", 3 * (BOX.w + BOX.gap)]]);
  assert.equal(row.title, null);
});

test("forward arrows arc above the boxes, backward ones below, higher the farther; nothing reaches above the row", () => {
  const graph = graphOf({ models: ["a", "b", "c"], connections: [c("b", "x", "a", "o"), c("c", "x", "a", "o"),
                                                                  c("a", "y", "c", "o")] }, HINT, null);
  const [row] = graphLayout(graph).rows;
  const [ab, ac, ca] = row.arrows;
  assert.ok(ab.cy < row.y && ac.cy < ab.cy, "forward: above, the longer higher");
  assert.ok(ca.y0 === row.y + BOX.h && ca.cy > ca.y0, "backward: from the bottom edge, below");
  assert.ok(Math.min(...row.arrows.map((a) => (a.y0 + a.cy) / 2), ...labels(row).map((l) => l.y)) >= row.top);
});

test("each arrow is labelled with its count of pairs; labels never overlap, even where one source feeds every box", () => {
  const value = { models: ["a", "b", "c", "d"], connections: [   // forcing feeds every box: the crowding seen near it
    c("a", "first_long_input_name", "forcing", "OUT_A"), c("b", "second_long_input_name", "forcing", "OUT_B"),
    c("c", "third_long_input_name", "forcing", "OUT_C"), c("d", "fourth_long_input_name", "forcing", "OUT_D"),
    c("c", "x", "b", "y"), c("d", "x", "b", "y")] };
  const [row] = graphLayout(graphOf(value, HINT, null)).rows;
  const placed = labels(row);
  assert.deepEqual(row.arrows.map((a) => a.label.text), ["1", "1", "1", "1", "1", "1"]);
  placed.forEach((a, i) => placed.slice(i + 1).forEach((b) => assert.ok(apart(a, b), JSON.stringify([a, b]))));
});

test("rows stack without overlapping; a grouped graph titles its rows", () => {
  const value = { models: ["a", "b"], connections: [c("b", "x", "a", "o")], groups: [{ catchments: ["k"], models: ["b"] }] };
  const { rows, height } = graphLayout(graphOf(value, HINT, null));
  assert.deepEqual(rows.map((r) => r.title), ["top level", "k"]);
  assert.ok(rows[1].top >= rows[0].y + BOX.h && height > rows[1].y + BOX.h);
});

test("NextGen's chains, defaults and all, lay out with no two labels overlapping", () => {
  const exported = JSON.parse(readFileSync(new URL("./fixtures/ngen-default-connections.json", import.meta.url)));
  for (const chain of exported.chains) {
    for (const row of graphLayout(graphOf({ models: chain.models, connections: chain.connections }, HINT, exported)).rows) {
      const placed = labels(row);
      placed.forEach((a, i) => placed.slice(i + 1).forEach((b) => assert.ok(apart(a, b), chain.models.join(" "))));
    }
  }
});

test("arrows sharing a side of a box leave it at separate points, the longer outside, so they nest", () => {
  const value = { models: ["a", "b", "c"], connections: [c("a", "x", "forcing", "o"), c("b", "x", "forcing", "o"),
                                                          c("c", "x", "forcing", "o"), c("c", "y", "forcing", "p"),
                                                          c("c", "z", "a", "o")] };
  const [row] = graphLayout(graphOf(value, HINT, null)).rows;
  const from = (n) => row.arrows.find((a) => a.to === n && a.from === "forcing");
  assert.deepEqual(row.arrows.find((a) => a.to === "c" && a.from === "forcing").label.text, "2", "two pairs, one arrow");
  assert.ok(from("c").x1 < from("b").x1 && from("b").x1 < from("a").x1, "out of forcing: the farthest leftmost");
  const into = row.arrows.filter((a) => a.to === "c");                   // from forcing (3 columns) and from a (1)
  assert.ok(into.find((a) => a.from === "forcing").x2 > into.find((a) => a.from === "a").x2, "into c: the farthest rightmost");
  const box = (n) => row.boxes.find((b) => b.name === n).x;
  for (const a of row.arrows) {
    assert.ok(a.x1 > box(a.from) && a.x1 < box(a.from) + BOX.w && a.x2 > box(a.to) && a.x2 < box(a.to) + BOX.w);
  }
});

test("a pick selects one arrow, or every arrow touching a box in its row; nothing else", () => {
  const value = { models: ["a", "b"], connections: [c("b", "x", "a", "o"), c("a", "x", "forcing", "o")],
                  groups: [{ catchments: ["k"], models: ["a", "b"], connections: [c("b", "x", "a", "o")] }] };
  const graph = graphOf(value, HINT, null);
  const at = (row, from, to) => graph.edges.findIndex((e) => e.row === row && e.from === from && e.to === to);
  assert.deepEqual(picked(graph, { row: 0, box: "a" }).sort(), [at(0, "a", "b"), at(0, "forcing", "a")].sort());
  assert.deepEqual(picked(graph, { row: 1, box: "a" }), [at(1, "a", "b")]);
  assert.deepEqual(picked(graph, { edge: at(0, "a", "b") }), [at(0, "a", "b")]);
  assert.deepEqual(picked(graph, { edge: 99 }), []);
  assert.deepEqual(picked(graph, null), []);
});
