import { test } from "node:test";
import assert from "node:assert/strict";
import * as P from "../src/pipeline.js";
import { applyPreset, nextMajor, presetChoices, presetNames, presetPlan, presetSchema, presetSchemaId, presetValueProblem, presetValues,
  sameSchemas } from "../src/presets.js";

const TOOL = { id: "hydrowf/ngiab-to-cng", version: "0.7.0", title: "To CNG",
  inputs: [{ name: "ngen_run", type: "directory", data: "ngen-run" },
           { name: "configuration_name", type: "string", default: "ngiab_cfe", description: "the run's label" },
           { name: "variables", type: "enum", symbols: ["flow", "storage"], many: true },
           { name: "chunk", type: "int", optional: true },
           { name: "realization", type: "config", schemas: [{ id: "hydrowf/ngen-realization", version: "2.0.0" }] }],
  outputs: [] };
const SCHEMA = presetSchema(TOOL);
// what a store may give back: the same schema with its keys in another order
const stored = (id, version, json) => ({ kind: "schema", id, version, json_schema: json });
const reordered = { properties: Object.fromEntries(Object.entries(SCHEMA.properties).reverse()), additionalProperties: false, type: "object" };
const preset = (id, schema, value) => ({ kind: "config", id, version: "1.0.0", title: id, type: { id: schema.id, version: schema.version }, value });
const MINE = stored("alice/ngiab-to-cng-preset", "1.0.0", reordered);
const OTHER = stored("bob/other", "1.0.0", { type: "object", properties: { x: { type: "string" } } });
const ENTRIES = [MINE, OTHER, preset("alice/lstm-cng", MINE, { configuration_name: "lstm", variables: ["flow"] }),
                 preset("bob/x", OTHER, { x: "y" })];

test("a tool's preset schema has one optional property per value parameter, and nothing else", () => {
  assert.deepEqual(SCHEMA, { type: "object", additionalProperties: false, properties: {
    configuration_name: { type: "string" },
    variables: { type: "array", items: { enum: ["flow", "storage"] } },
    chunk: { type: "integer" } } });
  assert.equal(presetSchema({ ...TOOL, inputs: [TOOL.inputs[0]] }), null);           // no value parameters: no presets
  assert.deepEqual(presetSchema({ ...TOOL, version: "0.8.0" }), SCHEMA);              // the same parameters, the same schema
  const reworded = { ...TOOL, inputs: TOOL.inputs.map((p) => ({ ...p, description: "new help text" })) };
  assert.deepEqual(presetSchema(reworded), SCHEMA);                                  // help text isn't its shape
});

test("a tool takes the presets whose schema is its preset schema, whatever order the store kept the keys in", () => {
  assert.deepEqual(sameSchemas(SCHEMA, ENTRIES).map(P.key), ["alice/ngiab-to-cng-preset@1.0.0"]);
  assert.deepEqual(presetChoices(TOOL, ENTRIES).map((c) => c.id), ["alice/lstm-cng"]);
  const again = { ...ENTRIES[2], version: "1.0.10", value: { chunk: 2 } };            // saved again: its next version
  assert.deepEqual(presetChoices(TOOL, [...ENTRIES, again]).map(P.key), ["alice/lstm-cng@1.0.10"]);
  const changed = { ...TOOL, inputs: [...TOOL.inputs, { name: "extra", type: "boolean" }] };
  assert.deepEqual(presetChoices(changed, ENTRIES), []);                              // another schema: not its preset
  const moved = { ...ENTRIES[2], version: "2.0.0", type: { id: OTHER.id, version: OTHER.version } };   // newest follows another
  assert.deepEqual(presetChoices(TOOL, [...ENTRIES, moved]).map(P.key), ["alice/lstm-cng@1.0.0"]);
});

test("a preset keeps the step's constant values and fills them back in as constants", () => {
  let d = P.addStep(P.emptyDraft(), TOOL).draft;
  d = P.setSource(d, "ngiab-to-cng", "configuration_name", { value: "lstm" });
  d = P.setSource(d, "ngiab-to-cng", "chunk", { input: true });                       // asked at run: not a preset's
  assert.deepEqual(presetValues(d.steps[0], TOOL), { configuration_name: "lstm" });
  const applied = applyPreset(P.addStep(P.emptyDraft(), TOOL).draft, "ngiab-to-cng", TOOL, { configuration_name: "lstm", variables: ["flow"] });
  assert.deepEqual(applied.steps[0].inputs, { configuration_name: { value: "lstm" }, variables: { value: ["flow"] } });
});

test("a new preset schema is named after the tool in the user's namespace, the next major when that id is taken", () => {
  assert.equal(presetSchemaId("alice", TOOL), "alice/ngiab-to-cng-preset");
  assert.match(presetSchemaId("alice", { id: `x/${"a".repeat(70)}` }), P.ENTRY_ID);
  assert.equal(nextMajor([]), "1.0.0");
  assert.equal(nextMajor(["1.0.0", "2.0.0"]), "3.0.0");
});

test("applying sets only the parameters the tool has, and a refused value shows as the step's problem", () => {
  const d = applyPreset(P.addStep({ ...P.emptyDraft(), id: "alice/f", title: "F" }, TOOL).draft, "ngiab-to-cng", TOOL,
                        { chunk: "many", gone: 1 });
  assert.deepEqual(d.steps[0].inputs, { chunk: { value: "many" } });
  assert.deepEqual(presetNames(TOOL, { chunk: 1, gone: 1 }), ["chunk"]);
  assert.ok(P.problems(d, { [P.key(TOOL)]: TOOL }, []).some((p) => p.startsWith("ngiab-to-cng.chunk:")));
});

test("values the tool refuses aren't saved as a preset", () => {
  assert.equal(presetValueProblem({ configuration_name: "lstm", variables: ["flow"] }, TOOL), null);
  assert.match(presetValueProblem({ variables: ["sideways"] }, TOOL), /^variables: /);
});

test("saving follows a visible matching schema, the preset's own namespace first, else plans a new one", () => {
  const theirs = stored("bob/ngiab-to-cng-preset", "1.0.0", SCHEMA);
  assert.deepEqual(presetPlan(TOOL, "alice/x", [theirs, ...ENTRIES]).schema.id, "alice/ngiab-to-cng-preset");
  assert.deepEqual(presetPlan(TOOL, "carol/x", [theirs]).schema.id, "bob/ngiab-to-cng-preset");   // another's public one
  const fresh = presetPlan({ ...TOOL, visibility: "public" }, "carol/x", [stored("carol/ngiab-to-cng-preset", "1.0.0", OTHER.json_schema)]);
  assert.deepEqual(fresh, { newSchema: { id: "carol/ngiab-to-cng-preset", version: "2.0.0", visibility: "public" }, version: "1.0.0" });
  assert.equal(presetPlan(TOOL, "dan/x", []).newSchema.visibility, "owner");          // a private tool's stays private
  const saved = [...ENTRIES, { ...ENTRIES[2], version: "1.0.9" }, { ...ENTRIES[2], version: "1.0.10" }];
  assert.equal(presetPlan(TOOL, "alice/lstm-cng", saved).version, "1.0.11");          // the next after the newest
});
