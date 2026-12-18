import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { graphOf, NOT_GIVEN } from "../src/configs.js";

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

// The inputs shape (hydrowf-core graph-hint.md §2.1, §3): a realization's modules list their inputs; a catalog says
// what each kind gives. Fixtures: hydrowf-tools' seed (ngiab-ciroh-models-catalog 1.0.0, sloth-nom-cfe-realization 0.3.0).
const INPUTS = { root: "/global", nodes: "/formulations/0/params/modules", node_name: "/params/model_type_name",
                 node_inputs: "/params/variables_names_map", catalog: "hydrowf/ngiab-ciroh-models-catalog",
                 sources: ["forcing"], groups: "/catchments" };
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url)));
const module = (type, names) => ({ params: { model_type_name: type, ...(names ? { variables_names_map: names } : {}) } });
const realization = (...modules) => ({ global: { formulations: [{ params: { modules } }] } });
const CATALOG = { nodes: { A: { label: "a", inputs: { rain: "" }, outputs: { runoff: "" } },
                           B: { label: "b", inputs: { water: "", heat: "" }, outputs: {} } },
                  sources: { forcing: { RAIN: "", heat: "" } } };
const ports = (graph) => graph.edges.flatMap((e) => e.ports.map(([out, input, set]) => [e.row, e.from, e.to, out, input, set]));

test("NextGen: a realization's every input comes from the one module or forcing the tools' rule finds", () => {
  const graph = graphOf(fixture("sloth-nom-cfe-realization"), INPUTS, fixture("ngiab-ciroh-models-catalog"));
  assert.deepEqual(graph.rows.map((r) => r.nodes), [["sloth", "nom", "cfe"]]);
  const all = ports(graph);
  const into = (to, input) => all.filter((p) => p[2] === to && p[4] === input).map((p) => p[1]);
  assert.deepEqual(into("cfe", "atmosphere_water__liquid_equivalent_precipitation_rate"), ["nom"]);
  assert.deepEqual(into("cfe", "ice_fraction_schaake"), ["sloth"]);
  assert.deepEqual(into("nom", "PRCPNONC"), ["forcing"]);
  assert.ok(!all.some((p) => p[1] === NOT_GIVEN));                  // nothing unfed
  const pairs = all.map((p) => `${p[2]}.${p[4]}`);
  assert.equal(new Set(pairs).size, pairs.length);                  // and nothing given twice
});

test("an input reads its mapped name, else its own; an output gives under its mapped name; set when mapped", () => {
  const value = realization(module("A", { runoff: "WATER", rain: "RAIN" }), module("B"));
  assert.deepEqual(ports(graphOf(value, INPUTS, CATALOG)), [
    [0, "forcing", "a", "RAIN", "rain", true],
    [0, NOT_GIVEN, "b", "water", "water", false],                    // a gives WATER, not water
    [0, "forcing", "b", "heat", "heat", false]]);
  const renamed = realization(module("A", { rain: "RAIN" }), module("B", { water: "runoff" }));
  assert.deepEqual(ports(graphOf(renamed, INPUTS, CATALOG)).find((p) => p[4] === "water"), [0, "a", "b", "runoff", "water", true]);
});

test("a name two give is drawn from both, a clash; a module the catalog lacks has only its mapped inputs, marked", () => {
  const two = graphOf(realization(module("A"), module("A"), module("B", { water: "runoff" })), INPUTS, CATALOG);
  assert.deepEqual(ports(two).filter((p) => p[4] === "water").map((p) => p[1]), ["a", "a"]);
  assert.deepEqual(two.edges.filter((e) => e.clash).flatMap((e) => e.ports), [["runoff", "water", true, true], ["runoff", "water", true, true]]);
  assert.ok(!two.edges.some((e) => e.to === "a" && e.clash));          // one giver: no clash
  const unknown = realization(module("Z", { x: "runoff", y: "RAIN" }), module("A"));
  const graph = graphOf(unknown, INPUTS, CATALOG);
  assert.deepEqual([graph.rows[0].nodes, graph.rows[0].unknown, graph.unset], [["Z", "a"], ["Z"], "by its own name"]);
  assert.deepEqual(ports(graph).filter((p) => p[2] === "Z").map((p) => [p[1], p[4]]), [["a", "x"], ["forcing", "y"]]);
});

test("a catalog model without inputs takes none; names are own keys, never inherited ones", () => {
  const catalog = { nodes: { A: { label: "a", outputs: { constructor: "" } }, B: { label: "b", inputs: { constructor: "" } } },
                    sources: {} };
  assert.deepEqual(ports(graphOf(realization(module("A", { x: "y" })), INPUTS, catalog)), []);
  assert.deepEqual(ports(graphOf(realization(module("A"), module("B")), INPUTS, catalog)),
    [[0, "a", "b", "constructor", "constructor", false]]);
  const reads = graphOf(realization(module("A"), module("B")), INPUTS,
    { ...CATALOG, nodes: { ...CATALOG.nodes, B: { label: "b", inputs: { toString: "" }, outputs: {} } } });
  assert.deepEqual(ports(reads).filter((p) => p[2] === "b"), [[0, NOT_GIVEN, "b", "toString", "toString", false]]);
  assert.deepEqual(graphOf(realization(module("constructor")), INPUTS, CATALOG).rows[0].unknown, ["constructor"]);
});

test("each catchment with its own modules is a row named by its id; no catalog draws the boxes without arrows", () => {
  const value = { ...realization(module("A")),
                  catchments: { "cat-7": realization(module("B")).global, "cat-8": { forcing: {} }, "cat-9": 3 } };
  const graph = graphOf(value, INPUTS, CATALOG);
  assert.deepEqual(graph.rows.map((r) => [r.label, r.nodes]), [[null, ["a"]], ["cat-7", ["b"]]]);
  const bare = graphOf(value, INPUTS, null);
  assert.deepEqual([bare.rows.map((r) => r.nodes), bare.edges], [[["A"], ["B"]], []]);
});

test("a realization of any shape (Read doesn't check the schema) draws what it can", () => {
  for (const value of [null, "text", 3, [], { global: 3 }, { global: { formulations: [{ params: { modules: "x" } }] } },
    realization({}, { params: null }, { params: { model_type_name: 7, variables_names_map: "x" } }, 5),
    { ...realization(module("A")), catchments: [1, "x"] }]) {
    assert.doesNotThrow(() => graphOf(value, INPUTS, CATALOG));
    assert.doesNotThrow(() => graphOf(value, INPUTS, { nodes: "x", sources: 3 }));
  }
});
