import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { graphOf } from "../src/configs.js";

// A model chain's hint (hydrowf-tools ngen-model-chain 1.5.0): the studio reads only the hint and the values
const HINT = { nodes: "/models", edges: "/connections", from: "from", from_port: "output", to: "model",
               to_port: "input", sources: ["forcing"], ordered: true, groups: "/groups", group_label: "catchments",
               defaults: "x/defaults" };
const c = (model, input, from, output) => ({ model, input, from, output });
const DEFAULTS = { connections: [c("b", "rain", "forcing", "APCP"), c("b", "rain", "a", "runoff"),
                                  c("a", "snow", "b", "melt"), c("b", "temp", "forcing", "TMP")] };
const arrows = (graph) => graph.edges.map((e) => [e.row, e.from, e.to, e.set, e.ports]);

test("defaults by the rule: a later one replaces an earlier one, ordered drops a source after its target", () => {
  const graph = graphOf({ models: ["a", "b"] }, HINT, DEFAULTS);
  assert.deepEqual(arrows(graph), [[0, "a", "b", false, [["runoff", "rain", false]]],      // replaced forcing's
                                   [0, "forcing", "b", false, [["TMP", "temp", false]]]]);  // b -> a: b runs after a
  assert.deepEqual(graph.rows, [{ label: null, nodes: ["a", "b"], sources: ["forcing"], others: [] }]);
});

test("the config's edges replace the default for the same target and input, or add one; one arrow per two boxes", () => {
  const graph = graphOf({ models: ["a", "b"], connections: [c("b", "rain", "forcing", "RAIN"), c("a", "x", "a", "y")] },
                        HINT, DEFAULTS);
  assert.deepEqual(arrows(graph), [[0, "forcing", "b", true, [["RAIN", "rain", true], ["TMP", "temp", false]]],
                                   [0, "a", "a", true, [["y", "x", true]]]]);     // set when any of its edges is
});

test("several edges between two boxes are one arrow carrying every port; no defaults when they can't be read", () => {
  const value = { models: ["a", "b"], connections: [c("b", "p", "a", "q"), c("b", "r", "a", "s")] };
  assert.deepEqual(arrows(graphOf(value, HINT, null)), [[0, "a", "b", true, [["q", "p", true], ["s", "r", true]]]]);
  assert.deepEqual(graphOf({ models: ["a"] }, HINT, null), { rows: [{ label: null, nodes: ["a"], sources: [],
                                                                       others: [] }], edges: [] });   // no connections
});

test("a name that is neither a node nor a source is still an edge, listed as not in the graph", () => {
  const graph = graphOf({ models: ["a"], connections: [c("a", "x", "z", "y"), c("q", "x", "a", "y")] }, HINT, null);
  assert.deepEqual(arrows(graph), [[0, "z", "a", true, [["y", "x", true]]], [0, "a", "q", true, [["y", "x", true]]]]);
  assert.deepEqual(graph.rows[0].others, ["z", "q"]);
});

test("each group is a row of its own, labelled by its group_label, with the same defaults", () => {
  const value = { models: ["a", "b"], groups: [{ catchments: ["cat-1", "cat-2"], models: ["b"] }] };
  const graph = graphOf(value, HINT, DEFAULTS);
  assert.deepEqual(graph.rows.map((r) => [r.label, r.nodes]), [[null, ["a", "b"]], ["cat-1, cat-2", ["b"]]]);
  assert.deepEqual(arrows(graph).filter((a) => a[0] === 1),
                   [[1, "forcing", "b", false, [["APCP", "rain", false], ["TMP", "temp", false]]]]);   // no a: forcing's stays
});

test("the map shape: target to source, each node and port split at the separator", () => {
  const hint = { nodes: "/nodes", edges: "/links", separator: ".", sources: ["in"] };
  const graph = graphOf({ nodes: ["a", "b"], links: { "b.rain": "a.run.off", "a.x": "in.y", "b.n": 7 } }, hint, null);
  assert.deepEqual(arrows(graph), [[0, "a", "b", true, [["run.off", "rain", true]]], [0, "in", "a", true, [["y", "x", true]]],
                                   [0, "7", "b", true, [[null, "n", true]]]]);
});

test("a value of any shape (Read doesn't check the schema) draws what it can; a group without its label is numbered", () => {
  for (const value of [{ models: "sloth" }, { models: { a: 1 } }, { models: [1, null, "a", "a"] }, { groups: "x" },
                       { models: ["a"], groups: [{ models: {} }, 3] }, { connections: [{}, 5] }, null, "text"]) {
    assert.doesNotThrow(() => graphOf(value, HINT, DEFAULTS), JSON.stringify(value));
  }
  assert.deepEqual(graphOf({ models: [1, null, "a", "a"] }, HINT, null).rows[0].nodes, ["a"]);
  assert.deepEqual(graphOf({ models: ["a"], groups: [{ models: ["a"] }] }, HINT, null).rows.map((r) => r.label),
                   [null, "group 1"]);
});

test("NextGen: the rule on the defaults gives each model the inputs the realization builder wrote", () => {
  // exported in the builder image by hydrowf-tools (default-connections.md), copied here as data
  const exported = JSON.parse(readFileSync(new URL("./fixtures/ngen-default-connections.json", import.meta.url)));
  for (const chain of exported.chains) {
    const graph = graphOf({ models: chain.models, connections: chain.connections }, HINT, exported);
    const maps = chain.models.map((model) => Object.fromEntries(graph.edges.filter((e) => e.to === model)
      .flatMap((e) => e.ports.map(([output, input]) => [input, output]))));
    assert.deepEqual(maps, chain.maps, chain.models.join(" "));
  }
});
