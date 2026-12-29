import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_KEEP, SET_BY_STUDIO, configBody, configEntry, toolBody, configResults, configValueProblem, keepChoices, publishBody, publishProblem, runBody,
  schemaChoices } from "../src/outputs.js";

const TOOLS = {
  "hydrowf/ngiab-run@2.1.0": { id: "hydrowf/ngiab-run", version: "2.1.0",
                               outputs: [{ name: "ngen_run", type: "directory" }, { name: "summary", type: "string" }] },
  "hydrowf/ngiab-to-cng@0.3.0": { id: "hydrowf/ngiab-to-cng", version: "0.3.0",
                                  outputs: [{ name: "cng", type: "directory" }, { name: "report", type: "file" }] },
};
const DRAFT = { steps: [{ name: "run", tool: { id: "hydrowf/ngiab-run", version: "2.1.0" } },
                        { name: "to-cng", tool: { id: "hydrowf/ngiab-to-cng", version: "0.3.0" } },
                        { name: "gone", tool: { id: "hydrowf/removed", version: "1.0.0" } }] };
const OK = { id: "alice/my-run", version: "1.0.0", title: "My run", description: "", visibility: "owner", start: "", end: "" };

test("a run may keep every file and directory output of its steps, in step order", () => {
  assert.deepEqual(keepChoices(DRAFT, TOOLS).map((c) => c.ref), ["run/ngen_run", "to-cng/cng", "to-cng/report"]);
  assert.deepEqual(keepChoices(DRAFT, TOOLS)[0], { ref: "run/ngen_run", step: "run", output: "ngen_run", type: "directory" });
  assert.equal(MAX_KEEP, 64);
});

test("the execute body names what to keep only when anything is", () => {
  assert.deepEqual(runBody({ a: 1 }), { inputs: { a: 1 } });
  assert.deepEqual(runBody({ a: 1 }, ["to-cng/cng"]), { inputs: { a: 1 }, keep: ["to-cng/cng"] });
});

test("a publish form is checked as hydrowf-core and /ogc will", () => {
  assert.equal(publishProblem(OK), null);
  assert.equal(publishProblem({ ...OK, visibility: "public", start: "2020-06-01", end: "2020-06-30" }), null);
  assert.equal(publishProblem({ ...OK, visibility: "public" }), null);         // /ogc reads the period from the manifest
  const bad = [
    [{ id: "my-run" }, /the data needs an id <namespace>\/<name>/],
    [{ id: "users/x" }, /reserved/],
    [{ version: "1.0" }, /three numbers/],
    [{ title: "  " }, /needs a title/],
    [{ title: "t".repeat(201) }, /at most 200/],
    [{ visibility: "group" }, /owner or public/],
    [{ start: "2020-06-01" }, /both a start and an end/],
    [{ start: "2020-06-01", end: "2020-02-30" }, /YYYY-MM-DD/],
    [{ start: "06/01/2020", end: "2020-06-30" }, /YYYY-MM-DD/],
    [{ start: "2020-07-01", end: "2020-06-30" }, /starts after it ends/],
  ];
  for (const [change, problem] of bad) assert.match(publishProblem({ ...OK, ...change }), problem, JSON.stringify(change));
});

test("the publish body: trimmed fields, a description only when given, a period as whole UTC days", () => {
  assert.deepEqual(publishBody({ ...OK, id: " alice/my-run ", title: " My run " }),
                   { id: "alice/my-run", version: "1.0.0", title: "My run", visibility: "owner" });
  assert.deepEqual(publishBody({ ...OK, description: "June", visibility: "public", start: "2020-06-01", end: "2020-06-30" }),
                   { id: "alice/my-run", version: "1.0.0", title: "My run", visibility: "public", description: "June",
                     extent: { start_datetime: "2020-06-01T00:00:00Z", end_datetime: "2020-06-30T00:00:00Z" } });
});

// ---- saving a result as a config

const REALIZATION = { kind: "datatype", id: "hydrowf/ngen-realization-file" };
const DATATYPES = [{ ...REALIZATION, version: "1.0.0" },
                   { ...REALIZATION, version: "1.1.0", config_schema: { id: "hydrowf/ngen-realization", version: "2.0.0" } },
                   { kind: "datatype", id: "hydrowf/ngen-run", version: "1.1.0" }];
const RUN_TOOLS = { "hydrowf/ngiab-run@2.5.0": { outputs: [{ name: "ngen_run", type: "directory", data: "hydrowf/ngen-run" },
                                                           { name: "realization", type: "file", data: "hydrowf/ngen-realization-file" }] } };
const SIMULATION = { steps: [{ name: "run", tool: { id: "hydrowf/ngiab-run", version: "2.5.0" } }],
                     outputs: { run: { step: "run", output: "ngen_run" }, realization: { step: "run", output: "realization" } } };
const SCHEMA = "hydrowf/ngen-realization@2.0.0";

test("a file result whose datatype names a schema can be saved as a config of that schema", () => {
  assert.deepEqual(configResults(SIMULATION, RUN_TOOLS, DATATYPES, {}, { run: {}, realization: {} }),
                   [{ result: "realization", step: "run", output: "realization", schema: SCHEMA }]);
});

test("each fan-out copy is saved from its own step", () => {
  const branches = { "run-1": { step: "run" }, "run-2": { step: "run" } };
  const results = { run_1: {}, run_2: {}, realization_1: {}, realization_2: {} };
  assert.deepEqual(configResults(SIMULATION, RUN_TOOLS, DATATYPES, branches, results).map((r) => [r.result, r.step]),
                   [["realization_1", "run-1"], ["realization_2", "run-2"]]);
});

test("nothing is offered when the newest datatype names no schema, or the tool or result isn't there", () => {
  const older = DATATYPES.filter((d) => d.version !== "1.1.0");
  assert.deepEqual(configResults(SIMULATION, RUN_TOOLS, older, {}, { realization: {} }), []);
  assert.deepEqual(configResults(SIMULATION, {}, DATATYPES, {}, { realization: {} }), []);
  assert.deepEqual(configResults(SIMULATION, RUN_TOOLS, DATATYPES, {}, {}), []);
  assert.deepEqual(configResults(null, RUN_TOOLS, DATATYPES, {}, { realization: {} }), []);
});

test("a step's chosen format is the datatype checked, and an inherited name is no result", () => {
  const tools = { "hydrowf/ngiab-run@2.5.0": { outputs: [{ name: "realization", type: "file", data: "hydrowf/ngen-run",
                                                            formats: ["hydrowf/ngen-run", "hydrowf/ngen-realization-file"] }] } };
  const chosen = { ...SIMULATION, steps: [{ ...SIMULATION.steps[0], formats: { realization: "hydrowf/ngen-realization-file" } }] };
  assert.equal(configResults(chosen, tools, DATATYPES, {}, { realization: {} })[0]?.schema, SCHEMA);
  assert.deepEqual(configResults(SIMULATION, tools, DATATYPES, {}, { realization: {} }), []);    // first format: none
  const odd = { ...SIMULATION, outputs: { constructor: { step: "run", output: "realization" } } };
  assert.deepEqual(configResults(odd, RUN_TOOLS, DATATYPES, {}, {}), []);
});

test("the save body names the schema, and the form's problems say config", () => {
  assert.deepEqual(configBody({ ...OK, id: " alice/lstm ", description: " " }, SCHEMA),
                   { id: "alice/lstm", version: "1.0.0", title: "My run", visibility: "owner", schema: SCHEMA });
  assert.equal(publishProblem({ ...OK, title: "" }, "config"), "the config needs a title");
});

test("tags typed in a publish form are checked and sent as a list; none sends no key", () => {
  assert.match(publishProblem({ ...OK, tags: "nextgen, Not_ok" }), /not_ok/);
  assert.deepEqual(publishBody({ ...OK, tags: "NextGen my-basin" }).tags, ["nextgen", "my-basin"]);
  assert.equal("tags" in publishBody({ ...OK, tags: " " }), false);
  assert.deepEqual(configBody({ ...OK, tags: "lstm" }, "hydrowf/x@1.0.0").tags, ["lstm"]);
});

const SCHEMAS = [
  { kind: "schema", id: "hydrowf/ngen-realization", version: "1.0.0" },
  { kind: "config", id: "alice/basin", version: "0.1.0" },
  { kind: "schema", id: "alice/my-tool-preset", version: "1.0.0" },
  { kind: "schema", id: "hydrowf/ngen-realization", version: "2.0.0" },
  { kind: "schema", id: "hydrowf/ngen-realization", version: "10.0.0" },
];

test("a config can follow any schema version the user sees, by id, newest version first", () => {
  assert.deepEqual(schemaChoices(SCHEMAS).map((e) => `${e.id}@${e.version}`),
    ["alice/my-tool-preset@1.0.0", "hydrowf/ngen-realization@10.0.0", "hydrowf/ngen-realization@2.0.0", "hydrowf/ngen-realization@1.0.0"]);
});

test("a config read from a file is an object of settings", () => {
  assert.equal(configValueProblem({ global: {} }), null);
  assert.equal(configValueProblem({}), null);
  for (const v of [[1, 2], "text", 3, null]) assert.match(configValueProblem(v), /an object of settings/);
});

test("a config from a file is published with the shared fields and the schema it follows as {id, version}", () => {
  const fields = { id: " alice/basin ", version: "0.1.0", title: " Basin ", visibility: "owner", tags: "nextgen", description: "" };
  assert.deepEqual(configEntry(fields, "hydrowf/ngen-realization@2.0.0", { a: 1 }), {
    kind: "config", id: "alice/basin", version: "0.1.0", title: "Basin", visibility: "owner", tags: ["nextgen"],
    type: { id: "hydrowf/ngen-realization", version: "2.0.0" }, value: { a: 1 },
  });
});

test("a tool entry is the contract with the About fields and the pin, which win over the contract's", () => {
  const fields = { id: " me/clip ", version: "1.0.0", title: "Clip", description: "", tags: "gis", visibility: "owner" };
  const contract = { command: ["/clip"], inputs: [{ name: "gpkg", type: "file" }], id: "evil/x", image: "evil:1",
                     kind: "pipeline", version: "9.9.9", visibility: "public", owner: "eve", title: "T", tags: ["x"] };
  assert.deepEqual(toolBody(fields, "ghcr.io/me/clip@sha256:ab", contract), {
    command: ["/clip"], inputs: [{ name: "gpkg", type: "file" }], kind: "tool", id: "me/clip", version: "1.0.0",
    title: "Clip", visibility: "owner", tags: ["gis"], image: "ghcr.io/me/clip@sha256:ab",
  });
  assert.deepEqual(SET_BY_STUDIO, ["id", "image", "kind", "version", "visibility", "owner"]);
});
