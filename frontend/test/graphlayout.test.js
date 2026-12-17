import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BOX, graphLayout, graphOf } from "../src/configs.js";

const fit = (text, room) => {                                     // a fixed-width font, trimming as the page does
  const cut = text.length * 7 <= room ? text : `${text.slice(0, Math.floor(room / 7) - 1)}…`;
  return { text: cut, width: cut.length * 7 };
};
const HINT = { nodes: "/models", edges: "/connections", from: "from", from_port: "output", to: "model",
               to_port: "input", sources: ["forcing"], ordered: true, groups: "/groups", group_label: "catchments" };
const c = (model, input, from, output) => ({ model, input, from, output });
const labels = (row) => row.arrows.filter((a) => a.label).map((a) => ({ x: a.label.x - a.label.text.length * 7 / 2,
  y: a.label.y - BOX.line + 3, w: a.label.text.length * 7, h: BOX.line }));
const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

test("a line of boxes per row: the sources used, the nodes in order, then names not in the graph", () => {
  const graph = graphOf({ models: ["a", "b"], connections: [c("b", "x", "forcing", "X"), c("b", "y", "zz", "Y")] }, HINT, null);
  const [row] = graphLayout(graph, fit).rows;
  assert.deepEqual(row.boxes.map((b) => [b.name, b.kind, b.x]),
                   [["forcing", "source", 0], ["a", "node", BOX.w + BOX.gap], ["b", "node", 2 * (BOX.w + BOX.gap)],
                    ["zz", "outside", 3 * (BOX.w + BOX.gap)]]);
  assert.equal(row.title, null);
});

test("forward arrows arc above the boxes, backward ones below, higher the farther; nothing reaches above the row", () => {
  const graph = graphOf({ models: ["a", "b", "c"], connections: [c("b", "x", "a", "o"), c("c", "x", "a", "o"),
                                                                  c("a", "y", "c", "o")] }, HINT, null);
  const [row] = graphLayout(graph, fit).rows;
  const [ab, ac, ca] = row.arrows;
  assert.ok(ab.cy < row.y && ac.cy < ab.cy, "forward: above, the longer higher");
  assert.ok(ca.y0 === row.y + BOX.h && ca.cy > ca.y0, "backward: from the bottom edge, below");
  assert.ok(Math.min(...row.arrows.map((a) => (a.y0 + a.cy) / 2), ...labels(row).map((l) => l.y)) >= row.top);
});

test("labels never overlap within a row, even where one source feeds every box", () => {
  const value = { models: ["a", "b", "c", "d"], connections: [   // forcing feeds every box: the crowding seen near it
    c("a", "first_long_input_name", "forcing", "OUT_A"), c("b", "second_long_input_name", "forcing", "OUT_B"),
    c("c", "third_long_input_name", "forcing", "OUT_C"), c("d", "fourth_long_input_name", "forcing", "OUT_D"),
    c("c", "x", "b", "y"), c("d", "x", "b", "y")] };
  const [row] = graphLayout(graphOf(value, HINT, null), fit).rows;
  const placed = labels(row);
  assert.equal(placed.length, 6);
  placed.forEach((a, i) => placed.slice(i + 1).forEach((b) => assert.ok(apart(a, b), JSON.stringify([a, b]))));
});

test("rows stack without overlapping; a grouped graph titles its rows", () => {
  const value = { models: ["a", "b"], connections: [c("b", "x", "a", "o")], groups: [{ catchments: ["k"], models: ["b"] }] };
  const { rows, height } = graphLayout(graphOf(value, HINT, null), fit);
  assert.deepEqual(rows.map((r) => r.title), ["top level", "k"]);
  assert.ok(rows[1].top >= rows[0].y + BOX.h && height > rows[1].y + BOX.h);
});

test("NextGen's chains, defaults and all, lay out with no two labels overlapping", () => {
  const exported = JSON.parse(readFileSync(new URL("./fixtures/ngen-default-connections.json", import.meta.url)));
  for (const chain of exported.chains) {
    for (const row of graphLayout(graphOf({ models: chain.models, connections: chain.connections }, HINT, exported), fit).rows) {
      const placed = labels(row);
      placed.forEach((a, i) => placed.slice(i + 1).forEach((b) => assert.ok(apart(a, b), chain.models.join(" "))));
    }
  }
});
