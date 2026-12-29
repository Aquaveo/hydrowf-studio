import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldMatches, fieldsFor, groupFields, modeOf, outputsFor, parseValue, runProblem } from "../src/form.js";

const TOOL = {
  id: "ngiab-to-cng", version: "0.4.1",
  inputs: [{ name: "ngen_run", type: "directory", data: "ngen-run" },
           { name: "configuration_name", type: "string", default: "ngiab_cfe", pattern: "^(?:[a-z_]+)$" },
           { name: "hydrofabric", type: "file", data: "hydrofabric-gpkg", optional: true }],
  outputs: [{ name: "cng", type: "directory", formats: ["ngen-cng", "teehr-timeseries"] },
            { name: "count", type: "int" }],
};
const DATA = [{ kind: "datatype", id: "hydrofabric-gpkg", version: "1.0.0", storage: { driver: "stac", archive: "none" } },
              { kind: "datatype", id: "ngen-run", version: "1.0.0", storage: { driver: "stac", archive: "tgz" } },
              { kind: "data", id: "hydrowf/hf-conus", version: "2.2.0", type: { id: "hydrofabric-gpkg", version: "1.0.0" },
                location: "platform/hf-conus/2.2.0/c1/conus.gpkg" },
              { kind: "data", id: "hydrowf/hf-conus", version: "3.0.0", type: { id: "hydrofabric-gpkg", version: "1.0.0" },
                location: "platform/hf-conus/3.0.0/c1/" },                                                  // a folder: not a file port's
              { kind: "data", id: "alice/my-run", version: "1.0.0", type: { id: "ngen-run", version: "1.0.0" },
                location: "users/u1/runs/j1/run/ngen-run/ngen-run.tgz" }];

test("each source shape has its mode", () => {
  assert.deepEqual([null, { step: "a", output: "b" }, { input: true }, { data: { id: "x", version: "1.0.0" } },
                    { value: 3 }].map(modeOf), ["unset", "linked", "run", "data", "value"]);
});

test("a field offers the modes its port can take", () => {
  const step = { name: "to-cng", inputs: { ngen_run: { step: "run", output: "ngen_run" } }, formats: {} };
  const [linked, name, hydrofabric] = fieldsFor(step, TOOL, DATA, (port) => (port.name === "hydrofabric" ? ["prep.hf"] : []));
  assert.equal(linked.mode, "linked");
  assert.equal(linked.linkedFrom, "run.ngen_run");
  assert.deepEqual(linked.modes, ["unset", "data", "linked", "run"]);     // a published run (one .tgz) fits it
  assert.deepEqual(linked.dataChoices.map((d) => d.id), ["alice/my-run"]);
  assert.deepEqual(name.modes, ["unset", "value", "run"]);
  assert.equal(name.required, false);                                     // it has a default
  assert.deepEqual(hydrofabric.modes, ["unset", "data", "linked", "run"]);          // linkable without a pointer
  assert.deepEqual(hydrofabric.dataChoices.map((d) => d.version), ["2.2.0"]);
});

test("inputs are grouped by the tool's contract, required then optional, each in its order, however they are set", () => {
  const tool = { inputs: [{ name: "a", type: "int" }, { name: "b", type: "int", default: 1 }, { name: "c", type: "int" },
                          { name: "d", type: "string", optional: true }, { name: "e", type: "int" }, { name: "f", type: "int", default: 2 }] };
  const step = { inputs: { c: { value: "x" }, d: { input: true }, e: { value: 3 } } };
  const names = (fields) => fields.map((f) => f.name);
  const { required, optional } = groupFields(fieldsFor(step, tool));
  assert.deepEqual(names(required), ["a", "c", "e"]); // unset, refused and set alike: setting one doesn't move it
  assert.deepEqual(names(optional), ["b", "d", "f"]); // a default or optional, asked when running too
});

test("the filter matches an input's name, description, type or datatype, ignoring case", () => {
  const field = (port) => ({ port });
  const run = field({ name: "ngen_run", type: "directory", data: "ngen-run", description: "The NextGen run folder" });
  assert.ok(fieldMatches(run, "  "));                                 // nothing typed: every field
  assert.ok(fieldMatches(run, "NGEN"));
  assert.ok(fieldMatches(run, "folder"));
  assert.ok(fieldMatches(run, "director"));
  assert.ok(fieldMatches(run, "ngen-run"));
  assert.ok(!fieldMatches(run, "hydrofabric"));
  assert.ok(!fieldMatches(field({ name: "k", type: "int" }), "speed"));  // no description or datatype
  assert.ok(fieldMatches(field({ name: "k", type: "int" }), "whole num"));     // the type as the form says it
});

test("outputs show their format choice and whether they're kept", () => {
  const step = { name: "to-cng", inputs: {}, formats: { cng: "teehr-timeseries" } };
  const [cng, count] = outputsFor(step, TOOL, { results: ["to-cng.cng"] });
  assert.deepEqual([cng.chosen, cng.kept, cng.linkable], ["teehr-timeseries", true, true]);
  assert.deepEqual([count.linkable, count.kept], [false, false]);
});

test("typed values are parsed as hydrowf-core checks them; a refused one is kept with its problem", () => {
  assert.deepEqual(parseValue({ type: "int" }, " 42 "), { value: 42 });
  assert.equal(parseValue({ type: "int" }, "4.2").value, "4.2");
  assert.ok(parseValue({ type: "int" }, "4.2").problem);
  assert.ok(parseValue({ type: "int" }, "").problem);                                    // an int with no default
  assert.deepEqual(parseValue({ type: "float" }, "4.2"), { value: 4.2 });
  assert.ok(parseValue({ type: "float" }, "").problem);
  assert.deepEqual(parseValue({ type: "boolean" }, true), { value: true });
  assert.deepEqual(parseValue({ type: "enum", symbols: ["a", "b"] }, "b"), { value: "b" });
  assert.ok(parseValue({ type: "enum", symbols: ["a", "b"] }, "c").problem);
  assert.deepEqual(parseValue(TOOL.inputs[1], "ngiab_mine"), { value: "ngiab_mine" });
  assert.ok(parseValue(TOOL.inputs[1], "Not-This").problem);
  assert.ok(parseValue({ type: "string", pattern: "[a-z]+" }, "Not-This").problem);     // the whole value, unanchored
  assert.ok(parseValue({ type: "string", pattern: "^(?:[0-9]+)$" }, "١٢").problem);     // ASCII only, like Rust's
  assert.deepEqual(parseValue({ type: "string", pattern: "(?<!x" }, "y"), { value: "y" });     // left to the registry
});


test("a data input stays shown as data when its data source can no longer be chosen", () => {
  const step = { name: "to-cng", inputs: { hydrofabric: { data: { id: "hydrofabric-gpkg", version: "1.0.0" } } }, formats: {} };
  const hydrofabric = fieldsFor(step, TOOL, [])[2];
  assert.equal(hydrofabric.mode, "data");
  assert.ok(hydrofabric.modes.includes("data"));
});

test("a run field's value is checked like /ogc will", () => {
  const field = (extra) => ({ name: "x", type: "text", kind: "string", value: "", required: false, ...extra });
  assert.equal(runProblem(field({ type: "checkbox", required: true })), null);          // true or false: always a value
  assert.equal(runProblem(field({ required: true })), "x is required");
  assert.equal(runProblem(field({})), null);                                             // optional: left out
  assert.equal(runProblem(field({ type: "number", kind: "integer", badInput: true })), "x is a number");
  assert.equal(runProblem(field({ type: "number", kind: "integer", value: "4.5" })), "x is a whole number");
  assert.match(runProblem(field({ type: "number", kind: "integer", value: "9007199254740993" })), /too large/);
  assert.equal(runProblem(field({ value: "gage-1", pattern: "^(gage)-[0-9]+$" })), null);
  assert.match(runProblem(field({ value: "{{workflow.name}}" })), /can't hold/);           // Argo would read it
  assert.equal(runProblem(field({ value: "xgage-1", pattern: "(gage)-[0-9]+" })), "x isn't in the form this input takes");   // the whole value
  const file = { pattern: "^s3://[^/]+/.+", patterns: ["^(?:.+\\.gpkg)$"] };          // a file input: s3, then allOf
  assert.equal(runProblem(field({ ...file, value: "s3://b/hydrofabric/conus_nextgen.gpkg" })), null);
  assert.match(runProblem(field({ ...file, value: "s3://b/hydrofabric/conus_igraph_network.gpickle" })), /isn't in the form/);   // allOf's
  assert.match(runProblem(field({ ...file, value: "https://x/conus_nextgen.gpkg" })), /isn't in the form/);                    // its own
});


test("a many port's field is words in order, each typed as the port says", () => {
  const models = { name: "models", type: "enum", symbols: ["sloth", "nom", "cfe", "snow17"], many: true };
  assert.deepEqual(parseValue(models, " snow17  nom,cfe "), { value: ["snow17", "nom", "cfe"] });
  assert.match(parseValue(models, "cfe lstm").problem, /item "lstm" is not one of/);
  assert.deepEqual(parseValue({ name: "n", type: "int", many: true }, "1 2"), { value: [1, 2] });
  assert.deepEqual(parseValue(models, ["sloth"]), { value: ["sloth"] });                  // a default arrives as a list
});

test("a run dialog list field checks each word against the item schema", () => {
  const field = { name: "models", type: "text", kind: "array", required: false, items: { type: "string", enum: ["sloth", "nom", "cfe"] } };
  assert.equal(runProblem({ ...field, value: "sloth nom cfe" }), null);
  assert.equal(runProblem({ ...field, value: "" }), null);                                // optional: the default applies
  assert.match(runProblem({ ...field, value: "cfe lstm" }), /lstm is not one of sloth, nom, cfe/);
  assert.match(runProblem({ ...field, value: "1 ".repeat(33), items: { type: "integer" } }), /at most 32 items/);
  assert.match(runProblem({ ...field, value: "1 x", items: { type: "integer" } }), /item x/);
  assert.match(runProblem({ ...field, value: "gage-1 cat-2", items: { type: "string" }, pattern: "^(?:gage-[0-9]+)$" }), /item cat-2/);   // main.js: items' pattern
});

test("a config input offers the configs whose schema version it lists, and shows the one it reads", () => {
  const schemas = [{ id: "hydrowf/ngen-realization", version: "2.0.0" }];
  const tool = { id: "runner", version: "1.0.0", inputs: [{ name: "realization", type: "config", schemas }], outputs: [] };
  const follows = (version) => ({ id: "hydrowf/ngen-realization", version });
  const configs = [{ kind: "config", id: "alice/lstm", version: "0.2.0", type: follows("2.0.0") },
                   { kind: "config", id: "alice/old", version: "0.1.0", type: follows("1.0.0") }];
  const [unset] = fieldsFor({ name: "run", inputs: {} }, tool, configs);
  assert.deepEqual(unset.modes, ["unset", "config", "run"]);
  assert.deepEqual(unset.configChoices.map((c) => c.id), ["alice/lstm"]);
  const [set] = fieldsFor({ name: "run", inputs: { realization: { config: { id: "alice/lstm", version: "0.2.0" } } } }, tool, configs);
  assert.equal(set.mode, "config");
  assert.equal(modeOf({ config: { id: "alice/lstm", version: "0.2.0" } }), "config");
  assert.deepEqual(fieldsFor({ name: "run", inputs: {} }, tool, [])[0].modes, ["unset", "run"]);   // none fits: asked at run
});
