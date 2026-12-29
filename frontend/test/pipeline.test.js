import { test } from "node:test";
import assert from "node:assert/strict";
import * as P from "../src/pipeline.js";

// A small catalogue shaped like the shipped entries (hydrowf-ogc registry/entries.yaml).
const TOOLS = Object.fromEntries([
  { id: "ngiab-preprocess", version: "0.1.0", title: "Preprocess",
    inputs: [{ name: "feature", type: "string", pattern: "^(?:gage-[0-9]+)$" },
             { name: "hydrofabric", type: "file", data: "hydrofabric-gpkg", path: "hf.gpkg" }],
    outputs: [{ name: "ngen_run", type: "directory", data: "ngen-run", path: "run" }] },
  { id: "ngiab-run", version: "2.1.0", title: "Run",
    inputs: [{ name: "ngen_run", type: "directory", data: "ngen-run", path: "run" }],
    outputs: [{ name: "ngen_run", type: "directory", data: "ngen-run", path: "run" }] },
  { id: "ngiab-to-cng", version: "0.4.1", title: "To CNG",
    inputs: [{ name: "ngen_run", type: "directory", data: "ngen-run", path: "run" },
             { name: "configuration_name", type: "string", default: "ngiab_cfe" }],
    outputs: [{ name: "cng", type: "directory", formats: ["ngen-cng", "teehr-timeseries"], path: "cng" }] },
  { id: "teehr-evaluate", version: "0.1.1", title: "Evaluate",
    inputs: [{ name: "timeseries", type: "dataset", data: "teehr-timeseries" },
             { name: "metrics", type: "string", default: "kge" }],
    outputs: [{ name: "evaluation", type: "directory", data: "teehr-metrics", path: "eval" },
              { name: "summary", type: "string" }] },
  { id: "forcing-reader", version: "1.0.0", title: "Reads forcing", network: true,
    inputs: [{ name: "forcing", type: "dataset", data: "nwm-forcing" },
             { name: "count", type: "int" }],
    outputs: [{ name: "out", type: "directory", data: "ngen-run", path: "out" }] },
  { id: "run-reader", version: "1.0.0", title: "Reads a run in place",
    inputs: [{ name: "ngen_run", type: "dataset", data: "ngen-run" }],
    outputs: [] },
].map((t) => [P.key(t), t]));
const tool = (id) => Object.values(TOOLS).find((t) => t.id === id);
// The registry's data sources and datatypes, as /entries serves them: ports name datatypes, data names its datatype.
const datatype = (id, storage, version = "1.0.0") => ({ kind: "datatype", id, version, storage });
const data = (id, version, type, place) => ({ kind: "data", id, version, type, location: null, url: null, tables: null, ...place });
const DATA = [
  datatype("hydrofabric-gpkg", { driver: "stac", archive: "none" }),
  datatype("nwm-forcing", { driver: "external" }),
  datatype("ngen-run", { driver: "stac", archive: "tgz" }),
  datatype("teehr-timeseries", { driver: "stac", archive: "none" }),
  data("hydrowf/hf-conus", "2.2.0", { id: "hydrofabric-gpkg", version: "1.0.0" }, { location: "platform/hf-conus/2.2.0/c1/conus.gpkg" }),
  data("hydrowf/hf-conus", "2.10.0", { id: "hydrofabric-gpkg", version: "1.0.0" }, { location: "platform/hf-conus/2.10.0/c1/" }),   // a folder
  data("hydrowf/hf-conus", "9.0.0", { id: "hydrofabric-gpkg", version: "9.9.9" }, { location: "platform/hf-conus/9.0.0/c1/x.gpkg" }),  // no such datatype
  data("alice/my-run", "1.0.0", { id: "ngen-run", version: "1.0.0" }, { location: "users/u1/runs/j1/run/ngen-run/ngen-run.tgz" }),  // another type
  data("hydrowf/nwm-forcing-3", "1.0.0", { id: "nwm-forcing", version: "1.0.0" }, { url: "s3://noaa/x" }),
];
const DATUM = (id, version) => DATA.find((d) => d.kind === "data" && d.id === id && d.version === version);

function chain() {
  let d = { ...P.emptyDraft(), id: "alice/my-flow", title: "My flow" };
  for (const id of ["ngiab-preprocess", "ngiab-run", "ngiab-to-cng"]) d = P.addStep(d, tool(id)).draft;
  d = P.link(d, TOOLS, { step: "ngiab-preprocess", output: "ngen_run" }, { step: "ngiab-run", port: "ngen_run" });
  d = P.link(d, TOOLS, { step: "ngiab-run", output: "ngen_run" }, { step: "ngiab-to-cng", port: "ngen_run" });
  return d;
}

test("steps get unique names from their tool, and their file and directory outputs are kept", () => {
  let d = P.addStep(P.emptyDraft(), tool("ngiab-run")).draft;
  const second = P.addStep(d, tool("ngiab-run"));
  assert.deepEqual(second.draft.steps.map((s) => s.name), ["ngiab-run", "ngiab-run-2"]);
  d = P.addStep(d, tool("teehr-evaluate")).draft;
  assert.deepEqual(d.results, ["ngiab-run.ngen_run", "teehr-evaluate.evaluation"]);    // not the string output
});

test("an output another step reads is no longer kept by default", () => {
  assert.deepEqual(chain().results, ["ngiab-to-cng.cng"]);
});

test("a link must carry the datatype the parameter wants", () => {
  let d = P.addStep(chain(), tool("teehr-evaluate")).draft;
  const from = { step: "ngiab-to-cng", output: "cng" };
  const to = { step: "teehr-evaluate", port: "timeseries" };
  assert.match(P.linkProblem(d, TOOLS, from, to), /is directory of ngen-cng; .* wants dataset of teehr-timeseries/);
  d = P.setFormat(d, "ngiab-to-cng", "cng", "teehr-timeseries");     // the format the step writes
  assert.equal(P.linkProblem(d, TOOLS, from, to), null);              // a dataset parameter reads it in place
});

test("links the registry would refuse are refused", () => {
  const d = P.addStep(chain(), tool("teehr-evaluate")).draft;
  const run = { step: "ngiab-run", port: "ngen_run" };
  assert.match(P.linkProblem(d, TOOLS, { step: "ngiab-run", output: "ngen_run" }, run), /can't feed itself/);
  assert.match(P.linkProblem(d, TOOLS, { step: "ngiab-preprocess", output: "ngen_run" }, run), /already linked/);
  assert.match(P.linkProblem(d, TOOLS, { step: "teehr-evaluate", output: "summary" },
                             { step: "ngiab-preprocess", port: "hydrofabric" }), /is a string output/);
  assert.match(P.linkProblem(d, TOOLS, { step: "ngiab-to-cng", output: "nope" },
                             { step: "ngiab-preprocess", port: "hydrofabric" }), /has no output nope/);
  const back = P.setSource(d, "ngiab-preprocess", "hydrofabric", null);
  assert.match(P.linkProblem(back, TOOLS, { step: "ngiab-run", output: "ngen_run" },
                             { step: "ngiab-preprocess", port: "hydrofabric" }), /wants file of hydrofabric-gpkg/);
  assert.throws(() => P.link(d, TOOLS, { step: "ngiab-run", output: "ngen_run" }, run), /can't feed itself/);
});

test("a link that would close a cycle is refused", () => {
  let d = P.emptyDraft();
  d = P.addStep(d, tool("ngiab-run")).draft;
  d = P.addStep(d, tool("ngiab-run")).draft;
  d = P.link(d, TOOLS, { step: "ngiab-run", output: "ngen_run" }, { step: "ngiab-run-2", port: "ngen_run" });
  assert.match(P.linkProblem(d, TOOLS, { step: "ngiab-run-2", output: "ngen_run" },
                             { step: "ngiab-run", port: "ngen_run" }), /cycle/);
});

test("renaming a step carries its links, place and kept results; a bad or taken name is refused", () => {
  let d = P.setResult(chain(), "ngiab-run", "ngen_run", true);
  const at = d.layout["ngiab-run"];
  d = P.renameStep(d, "ngiab-run", "lstm");
  assert.deepEqual(d.steps.map((s) => s.name), ["ngiab-preprocess", "lstm", "ngiab-to-cng"]);
  assert.deepEqual(P.links(d).map((l) => `${l.from.step}.${l.from.output}->${l.to.step}.${l.to.port}`),
                   ["ngiab-preprocess.ngen_run->lstm.ngen_run", "lstm.ngen_run->ngiab-to-cng.ngen_run"]);
  assert.deepEqual([d.layout.lstm, d.layout["ngiab-run"]], [at, undefined]);
  assert.deepEqual(d.results, ["ngiab-to-cng.cng", "lstm.ngen_run"]);
  assert.equal(P.renameStep(d, "lstm", "lstm"), d);                                   // unchanged: the same draft
  assert.throws(() => P.renameStep(d, "lstm", "ngiab-to-cng"), /already a step named ngiab-to-cng/);
  for (const bad of ["LSTM", "1st", "my_step", "", "a".repeat(41)]) assert.throws(() => P.renameStep(d, "lstm", bad), /a step name is/);
  assert.deepEqual(P.problems(d, TOOLS).filter((p) => p.includes("step name")), []);
  const twice = { ...d, steps: [...d.steps, { ...d.steps[1] }] };                      // an imported draft repeating a name
  assert.deepEqual(P.renameStep(twice, "lstm", "lstm-a").steps.map((s) => s.name), ["ngiab-preprocess", "lstm-a", "ngiab-to-cng", "lstm"]);
});

test("removing a step removes its links and results", () => {
  const d = P.removeStep(chain(), "ngiab-run");
  assert.deepEqual(P.links(d), []);
  assert.equal(d.layout["ngiab-run"], undefined);
  assert.deepEqual(d.results, ["ngiab-to-cng.cng"]);
});

test("the pipeline JSON: run inputs, values, links, formats and outputs as hydrowf-core has them", () => {
  let d = chain();
  d = P.setSource(d, "ngiab-preprocess", "feature", { input: true });
  d = P.setSource(d, "ngiab-preprocess", "hydrofabric", { data: { id: "hydrowf/hf-conus", version: "2.2.0" } });
  d = P.setSource(d, "ngiab-to-cng", "configuration_name", { value: "ngiab_mine" });
  d = P.setFormat(d, "ngiab-to-cng", "cng", "ngen-cng");
  d = P.setResult(d, "ngiab-run", "ngen_run", true);
  assert.deepEqual(P.toPipeline(d, TOOLS), {
    kind: "pipeline", id: "alice/my-flow", version: "0.1.0", title: "My flow", description: "", visibility: "owner",
    inputs: [{ name: "feature", type: "string", pattern: "^(?:gage-[0-9]+)$" },           // no `path`
             { name: "configuration_name", type: "string", default: "ngiab_mine" }],      // a value: asked, its default
    steps: [
      { name: "ngiab-preprocess", tool: { id: "ngiab-preprocess", version: "0.1.0" },
        inputs: { feature: { input: "feature" }, hydrofabric: { data: { id: "hydrowf/hf-conus", version: "2.2.0" } } } },
      { name: "ngiab-run", tool: { id: "ngiab-run", version: "2.1.0" },
        inputs: { ngen_run: { step: "ngiab-preprocess", output: "ngen_run" } } },
      { name: "ngiab-to-cng", tool: { id: "ngiab-to-cng", version: "0.4.1" },
        inputs: { ngen_run: { step: "ngiab-run", output: "ngen_run" }, configuration_name: { input: "configuration_name" } },
        formats: { cng: "ngen-cng" } },
    ],
    outputs: { cng: { step: "ngiab-to-cng", output: "cng" }, ngen_run: { step: "ngiab-run", output: "ngen_run" } },
  });
});

test("a changed value is a run's answer, not a new pipeline version; a changed step or link is", () => {
  let d = P.setSource(chain(), "ngiab-to-cng", "configuration_name", { value: "lstm" });
  const shape = P.pipelineShape(d, TOOLS);
  assert.deepEqual(P.runValues(d, TOOLS), { configuration_name: "lstm" });
  d = P.setSource(d, "ngiab-to-cng", "configuration_name", { value: "cfe" });
  assert.equal(P.pipelineShape(d, TOOLS), shape);
  assert.deepEqual(P.runValues(d, TOOLS), { configuration_name: "cfe" });
  assert.notEqual(P.pipelineShape(P.setSource(d, "ngiab-to-cng", "configuration_name", null), TOOLS), shape);   // unset: not asked
  assert.notEqual(P.pipelineShape(P.removeStep(d, "ngiab-run"), TOOLS), shape);
  assert.equal(P.pipelineShape({ ...d, title: "renamed", labels: {} }, TOOLS), shape);
  assert.equal(P.pipelineShape(P.normalizeDraft(JSON.parse(JSON.stringify(d))), TOOLS), shape);   // stored, read back
  const reset = P.setSource(P.setSource(d, "ngiab-to-cng", "configuration_name", null), "ngiab-to-cng", "configuration_name", { value: "x" });
  assert.equal(P.pipelineShape(reset, TOOLS), shape);                                   // set again: not a new order
  const imported = P.setSource(d, "ngiab-to-cng", "ngen_run", { value: "s3://b/run" });  // a file: never a value
  assert.equal("ngen_run" in P.runValues(imported, TOOLS), false);
  const published = { id: "alice/my-flow", version: "0.1.0", shape };
  assert.deepEqual(P.normalizeDraft(JSON.parse(JSON.stringify({ ...d, published }))).published, published);
  assert.equal("published" in P.normalizeDraft({ ...d, published: { version: 1 } }), false);
  const opened = P.normalizeDraft(JSON.parse(JSON.stringify({ ...d, published, readOnly: true, owner: "hydrowf" })));
  assert.deepEqual([opened.readOnly, opened.owner], [true, "hydrowf"]);           // a published pipeline opened stays read-only
  assert.equal("readOnly" in P.normalizeDraft({ ...d, readOnly: "yes" }), false);
});

test("Run runs a version as published by its id, anything else as a draft", () => {
  const d = { ...P.setSource(chain(), "ngiab-to-cng", "configuration_name", { value: "lstm" }), id: "alice/my-flow", version: "0.1.0" };
  const shape = P.pipelineShape(d, TOOLS);
  const published = { ...d, published: { id: d.id, version: d.version, shape } };
  assert.equal(P.runsAs({ ...d, readOnly: true }, shape), "published");                        // opened as published
  assert.equal(P.runsAs(published, shape), "published");                                       // unchanged since
  const answered = P.setSource(published, "ngiab-to-cng", "configuration_name", { value: "cfe" });
  assert.equal(P.runsAs(answered, P.pipelineShape(answered, TOOLS)), "published");             // a value: a run's answer
  const edited = P.removeStep(published, "ngiab-run");
  assert.equal(P.runsAs(edited, P.pipelineShape(edited, TOOLS)), "draft");                     // a step gone
  assert.equal(P.runsAs({ ...published, version: "0.2.0" }, shape), "draft");                  // a version never published
  assert.equal(P.runsAs({ ...published, id: "alice/other" }, shape), "draft");
  assert.equal(P.runsAs(d, shape), "draft");                                                   // never published
  assert.equal(P.runsAs({ ...d, id: "" }, shape), "draft");                                    // no id: Run asks for one
});

test("a draft opened from a run names it once published unchanged, defaults included", () => {
  const d = { ...P.setSource(chain(), "ngiab-to-cng", "configuration_name", { value: "lstm" }), id: "alice/my-flow", version: "0.1.0" };
  const full = P.pipelineShape(d, TOOLS, [], { defaults: true });
  assert.equal(P.pipelineShape(d, TOOLS), P.pipelineShape(P.setSource(d, "ngiab-to-cng", "configuration_name", { value: "cfe" }), TOOLS));
  assert.notEqual(P.pipelineShape(P.setSource(d, "ngiab-to-cng", "configuration_name", { value: "cfe" }), TOOLS, [], { defaults: true }), full);
  assert.equal(P.pipelineShape({ ...d, title: "renamed", version: "0.2.0" }, TOOLS, [], { defaults: true }), full);   // not what ran
  const stored = P.normalizeDraft(JSON.parse(JSON.stringify({ ...d, fromRun: { job: "job-1", hash: "h1", shape: full },
    published: { id: d.id, version: "0.1.1", shape: "s", ran: "h1" } })));
  assert.deepEqual(stored.fromRun, { job: "job-1", hash: "h1", shape: full });
  assert.equal(stored.published.ran, "h1");
  assert.equal("fromRun" in P.normalizeDraft({ ...d, fromRun: { job: 1, shape: full } }), false);
  assert.equal("ran" in P.normalizeDraft({ ...d, published: { id: d.id, version: "0.1.0", shape: "s", ran: "" } }).published, false);
  assert.deepEqual(P.ranAs({ a: d, b: stored }, { id: "job-1", hash: "h1" }), { id: "alice/my-flow", version: "0.1.1" });
  assert.deepEqual(P.ranAs({ a: d, b: stored }, { id: "job-2", hash: "h1" }), { id: "alice/my-flow", version: "0.1.1" });   // run again
  assert.equal(P.ranAs({ a: d, b: stored }, { id: "job-1", hash: "h2" }), null);         // another pipeline
  const before = { ...stored, published: { ...stored.published, ran: "job-1" } };        // recorded by job, before the hash
  assert.deepEqual(P.ranAs({ before }, { id: "job-1", hash: "h1" }), { id: "alice/my-flow", version: "0.1.1" });
  assert.equal(P.ranAs({ before }, { id: "job-2", hash: "h1" }), null);
});

test("what ran is published at its own version, or the patch after the newest one taken", () => {
  const pipelines = [{ id: "alice/flow", version: "0.1.0" }, { id: "alice/flow", version: "0.2.3" }, { id: "bob/flow", version: "0.3.0" }];
  assert.equal(P.nextVersion("alice/flow", "0.1.5", pipelines), "0.1.5");      // free
  assert.equal(P.nextVersion("alice/flow", "0.1.0", pipelines), "0.2.4");      // taken: after the newest
  assert.equal(P.nextVersion("bob/flow", "0.3.0", pipelines), "0.3.1");
  assert.equal(P.nextVersion("carol/flow", "0.1.0"), "0.1.0");
});

test("a run's step shows what fed each input: recorded values, else the published default, said so", () => {
  let d = P.setSource(chain(), "ngiab-to-cng", "configuration_name", { value: "lstm" });
  d = P.setSource(d, "ngiab-preprocess", "hydrofabric", { data: { id: "hydrowf/hf-conus", version: "2.2.0" } });
  d = P.setLabel(d, "hydrowf/hf-conus@2.2.0", "CONUS");
  const ran = P.fromPipeline(P.toPipeline(d, TOOLS));                          // the version the run used
  assert.deepEqual(P.runStepInputs(ran, "ngiab-to-cng", { configuration_name: ["nom", "cfe"] }), [
    { port: "ngen_run", text: "ngiab-run.ngen_run", note: "linked" },
    { port: "configuration_name", text: "nom cfe", note: "run input configuration_name" }]);
  assert.deepEqual(P.runStepInputs(ran, "ngiab-to-cng", null)[1],
                   { port: "configuration_name", text: "lstm", note: "run input configuration_name: published default, not recorded" });
  assert.deepEqual(P.runStepInputs(ran, "ngiab-preprocess", {}).find((i) => i.port === "hydrofabric"),
                   { port: "hydrofabric", text: "CONUS", note: "data" });
  assert.deepEqual(P.runStepInputs(ran, "gone", {}), []);
});

test("a value Argo would read as a template is refused before publishing, as the registry does", () => {
  const port = { name: "configuration_name", type: "string" };
  for (const bad of ["{{workflow.name}}", "a $b", "two\nlines", "a\tb"]) assert.match(P.valueProblem(port, bad), /can't hold/);
  assert.match(P.valueProblem({ ...port, many: true }, ["ok", "{x}"]), /item .*can't hold/);
  assert.equal(P.valueProblem(port, "ngiab_cfe (v2) #1, 50%"), null);
});

test("two steps asking for the same input name each get their own pipeline input", () => {
  let d = P.emptyDraft();
  d = P.addStep(d, tool("ngiab-preprocess")).draft;
  d = P.addStep(d, tool("ngiab-preprocess")).draft;
  d = P.setSource(d, "ngiab-preprocess", "feature", { input: true });
  d = P.setSource(d, "ngiab-preprocess-2", "feature", { input: true });
  const p = P.toPipeline(d, TOOLS);
  assert.deepEqual(p.inputs.map((i) => i.name), ["ngiab_preprocess_feature", "ngiab_preprocess_2_feature"]);
  assert.deepEqual(p.steps[1].inputs.feature, { input: "ngiab_preprocess_2_feature" });
  assert.deepEqual(Object.keys(p.outputs), ["ngiab-preprocess-ngen_run", "ngiab-preprocess-2-ngen_run"]);
});

test("a published pipeline opens as a draft that publishes the same pipeline", () => {
  let d = P.setSource(chain(), "ngiab-preprocess", "feature", { input: true });
  d = P.setSource(d, "ngiab-preprocess", "hydrofabric", { input: true });
  const published = P.toPipeline(d, TOOLS);
  const reopened = P.fromPipeline(published);
  assert.deepEqual(P.toPipeline(reopened, TOOLS), published);
  assert.deepEqual(Object.keys(reopened.layout), ["ngiab-preprocess", "ngiab-run", "ngiab-to-cng"]);
  assert.ok(reopened.layout["ngiab-to-cng"].x > reopened.layout["ngiab-run"].x);       // arranged by depth
});

test("a pipeline's tags are published, read back, stored as the field reads them, and checked", () => {
  const d = { ...P.setSource(chain(), "ngiab-preprocess", "feature", { input: true }), tags: ["nextgen", "my-basin"] };
  const published = P.toPipeline(d, TOOLS);
  assert.deepEqual(published.tags, ["nextgen", "my-basin"]);
  assert.deepEqual(P.fromPipeline(published).tags, ["nextgen", "my-basin"]);
  assert.equal("tags" in P.toPipeline({ ...d, tags: [] }, TOOLS), false);              // none: no key at all
  assert.deepEqual(P.normalizeDraft({ ...d, tags: ["NextGen", "nextgen", 3] }).tags, ["nextgen"]);
  assert.ok(P.problems({ ...d, tags: ["bad--tag"] }, TOOLS).some((p) => /bad--tag/.test(p)));
});

test("a step run once per config, and an input named after a config, survive opening, storing and publishing", () => {
  let d = P.setSource(chain(), "ngiab-preprocess", "feature", { input: true });
  d = P.setSource(d, "ngiab-preprocess", "hydrofabric", { input: true });
  const published = P.toPipeline(d, TOOLS);
  published.steps[1].for_each = "feature";                    // the fields only: whether they fit is core's to say
  published.inputs[0].default_from = "hydrofabric";
  const stored = P.normalizeDraft(JSON.parse(JSON.stringify(P.fromPipeline(published))));
  assert.deepEqual(P.toPipeline(stored, TOOLS), published);
});

test("a block in place of the config input a step ran once per, or an input was named after, publishes without them", () => {
  let d = P.setSource(chain(), "ngiab-preprocess", "feature", { input: true });
  d = P.setSource(d, "ngiab-preprocess", "hydrofabric", { input: true });
  const published = P.toPipeline(d, TOOLS);
  published.steps[0].for_each = "hydrofabric";
  published.inputs[0].default_from = "hydrofabric";
  published.inputs[0].description = "left empty, named after its hydrofabric";   // true only while it is asked
  const opened = P.fromPipeline(published);
  const blocked = P.setSource(opened, "ngiab-preprocess", "hydrofabric", { data: { id: "hydrowf/conus", version: "1.0.0" } });
  const again = P.toPipeline(blocked, TOOLS);
  assert.equal(again.inputs.some((i) => i.name === "hydrofabric"), false);
  assert.deepEqual(again.inputs[0], { name: "feature", type: "string", pattern: "^(?:gage-[0-9]+)$" });   // the tool's spec
  assert.equal("for_each" in again.steps[0], false);                 // a block is one config: the step runs once
});

test("problems name what the registry would refuse", () => {
  assert.deepEqual(P.problems(P.emptyDraft(), TOOLS),
                   ["the pipeline needs an id <namespace>/<name>: lowercase letters, digits and -, a name may also hold .", "the pipeline needs a title",
                    "add at least one step"]);
  assert.deepEqual(P.problems(chain(), TOOLS),
                   ["ngiab-preprocess: feature is required: give it a source on the step, or ask for it at run",
                    "ngiab-preprocess: hydrofabric is required: give it a source on the step, or ask for it at run"]);
  const unknown = { ...chain(), steps: [{ name: "x", tool: { id: "gone", version: "1.0.0" }, inputs: {}, formats: {} }] };
  assert.deepEqual(P.problems(unknown, TOOLS), ["x: tool gone@1.0.0 isn't in the registry"]);
});


test("a constant must be what hydrowf-core's value_problem takes: typed, and matching the whole pattern", () => {
  const port = { name: "name", type: "string", pattern: "[a-z_]+" };                    // no anchors of its own
  assert.equal(P.valueProblem(port, "ngiab_mine"), null);
  assert.equal(P.valueProblem(port, "Not-This"), '"Not-This" isn\'t in the form this input takes');   // a search would find "ot"
  assert.equal(P.valueProblem(port, ""), "needs a value");                              // chosen, not typed yet
  assert.match(P.valueProblem({ type: "int" }, ""), /is not a int/);
  assert.match(P.valueProblem({ type: "int" }, 2 ** 60), /too large for this page/);     // past what JS keeps exactly
  assert.equal(P.valueProblem({ type: "float" }, 3), null);
  assert.match(P.valueProblem({ type: "boolean" }, "true"), /is not a boolean/);
  assert.match(P.valueProblem({ type: "file", data: "x" }, "s3://b/k"), /can't take a constant/);
});

test("problems check every constant, data source, link and format the editor can see", () => {
  let d = P.setSource(chain(), "ngiab-preprocess", "feature", { value: "gage-01" });
  d = P.setSource(d, "ngiab-preprocess", "hydrofabric", { data: { id: "hydrowf/hf-conus", version: "2.2.0" } });
  assert.deepEqual(P.problems(d, TOOLS, DATA), []);
  const bad = P.setSource(d, "ngiab-preprocess", "feature", { value: "station-1" });
  assert.deepEqual(P.problems(bad, TOOLS, DATA), ['ngiab-preprocess.feature: "station-1" isn\'t in the form this input takes']);
  const dir = P.setSource(d, "ngiab-preprocess", "hydrofabric", { data: { id: "hydrowf/hf-conus", version: "2.10.0" } });
  assert.match(P.problems(dir, TOOLS, DATA)[0], /is a directory .* wants a file/);
  const stray = P.setSource(d, "ngiab-run", "colour", { value: "red" });
  assert.deepEqual(P.problems(stray, TOOLS, DATA), ["ngiab-run: ngiab-run has no input colour"]);
  const format = P.setFormat(d, "ngiab-to-cng", "cng", "nope");
  assert.deepEqual(P.problems(format, TOOLS, DATA), ["ngiab-to-cng: cng can't be written as nope"]);
});

test("changing a format re-checks the links that read it", () => {
  let d = P.addStep(chain(), tool("teehr-evaluate")).draft;
  d = P.setFormat(d, "ngiab-to-cng", "cng", "teehr-timeseries");
  d = P.link(d, TOOLS, { step: "ngiab-to-cng", output: "cng" }, { step: "teehr-evaluate", port: "timeseries" }, DATA);
  d = P.setFormat(d, "ngiab-to-cng", "cng", "ngen-cng");                                // the link no longer fits
  assert.ok(P.problems(d, TOOLS, DATA).some((p) => p.startsWith("teehr-evaluate.timeseries: ngiab-to-cng.cng is directory of ngen-cng")));
});

test("a dataset parameter can't read in place an output its datatype keeps as one .tgz", () => {
  const d = P.addStep(chain(), tool("run-reader")).draft;
  const from = { step: "ngiab-run", output: "ngen_run" };
  const to = { step: "run-reader", port: "ngen_run" };
  assert.match(P.linkProblem(d, TOOLS, from, to, DATA), /stored as one \.tgz/);
  assert.equal(P.linkProblem(d, TOOLS, from, to, []), null);                            // unknown storage: allowed
});

test("a port is offered the data sources of its datatype it can take, oldest version first", () => {
  const hf = tool("ngiab-preprocess").inputs[1];
  // not the folder copy, not an entry of an unregistered datatype version, not another datatype's
  assert.deepEqual(P.dataChoices(hf, tool("ngiab-preprocess"), DATA).map(P.key), ["hydrowf/hf-conus@2.2.0"]);
  const forcing = tool("forcing-reader").inputs[0];
  assert.deepEqual(P.dataChoices(forcing, tool("forcing-reader"), DATA).map((x) => x.id), ["hydrowf/nwm-forcing-3"]);
  const external = DATUM("hydrowf/nwm-forcing-3", "1.0.0");
  assert.match(P.dataSourceProblem(forcing, external, { ...tool("forcing-reader"), network: false }, DATA), /must declare network: true/);
  assert.match(P.dataSourceProblem({ ...forcing, type: "file" }, external, tool("forcing-reader"), DATA), /feeds a dataset parameter/);
  assert.match(P.dataSourceProblem(hf, DATUM("alice/my-run", "1.0.0"), tool("ngiab-preprocess"), DATA),
               /data alice\/my-run is ngen-run, the parameter wants hydrofabric-gpkg/);
  assert.match(P.dataSourceProblem(hf, DATUM("hydrowf/hf-conus", "9.0.0"), tool("ngiab-preprocess"), DATA),
               /hydrofabric-gpkg@9\.9\.9 is not a registered datatype/);
  const iceberg = [datatype("hydrofabric-gpkg", { driver: "iceberg", tables: { network: {} } }, "3.0.0"),
                   data("hydrowf/hf-tables", "1.0.0", { id: "hydrofabric-gpkg", version: "3.0.0" }, { tables: { network: "hf.network" } })];
  assert.match(P.dataSourceProblem(hf, iceberg[1], tool("ngiab-preprocess"), iceberg), /iceberg data .* feeds a dataset parameter/);
});

test("data at a place its datatype's driver doesn't read is refused, as the registry would (data_problem)", () => {
  const types = DATA.filter((d) => d.kind === "datatype");
  assert.equal(P.dataProblem(DATUM("hydrowf/hf-conus", "2.2.0"), types), null);
  assert.match(P.dataProblem(data("x", "1.0.0", { id: "hydrofabric-gpkg", version: "1.0.0" }, { url: "s3://a/b" }), types),
               /is stac data, which is at a `location`, not a `url`/);
  assert.match(P.dataProblem(data("x", "1.0.0", { id: "ngen-run", version: "1.0.0" }, { location: "users/u1/runs/j/run/x/" }), types),
               /keeps each copy as one \.tgz/);
  assert.equal(P.hostedProblem("x", "users/u1/runs/j/run/ngen-run.tgz", "directory", "tgz"), null);   // Argo unpacks it
  assert.match(P.hostedProblem("x", "a/b.tgz", "dataset", "tgz"), /reads files in place, not a \.tgz/);
});

test("the outputs a port could be linked from, for choosing without a pointer", () => {
  const d = P.addStep(chain(), tool("teehr-evaluate")).draft;
  assert.deepEqual(P.linkChoices(d, TOOLS, { step: "ngiab-to-cng", port: "ngen_run" }, DATA),
                   ["ngiab-preprocess.ngen_run", "ngiab-run.ngen_run"]);               // the one it has, and another
});

test("a published input fed to two steps comes back as one input, with its own description", () => {
  const published = P.toPipeline(chain(), TOOLS);
  published.inputs = [{ name: "gage", type: "string", description: "a USGS gage", default: "gage-01" }];
  published.steps[0].inputs.feature = { input: "gage" };
  let d = P.fromPipeline(published);
  d = P.addStep(d, tool("ngiab-preprocess")).draft;
  d = P.setSource(d, "ngiab-preprocess-2", "feature", { input: "gage" });
  const again = P.toPipeline(d, TOOLS);
  assert.deepEqual(again.inputs, [{ name: "gage", type: "string", description: "a USGS gage", default: "gage-01" }]);
  assert.deepEqual(again.steps.at(-1).inputs.feature, { input: "gage" });
});

test("a new run input never takes a name another input has", () => {
  let d = P.addStep(P.emptyDraft(), tool("ngiab-preprocess")).draft;
  d = P.setSource(d, "ngiab-preprocess", "feature", { input: "feature" });              // named: kept
  d = P.addStep(d, tool("ngiab-preprocess")).draft;
  d = P.setSource(d, "ngiab-preprocess-2", "feature", { input: true });                 // new: not "feature"
  assert.deepEqual(P.toPipeline(d, TOOLS).inputs.map((i) => i.name), ["feature", "ngiab_preprocess_2_feature"]);
});

test("a pipeline whose tools give no file or directory output can still be published", () => {
  let d = { ...P.emptyDraft(), id: "alice/reader", title: "Reader" };
  d = P.addStep(d, tool("run-reader")).draft;
  d = P.setSource(d, "run-reader", "ngen_run", { input: true });
  assert.deepEqual(P.problems(d, TOOLS, DATA), []);
});

test("length limits are hydrowf-core's", () => {
  const d = { ...chain(), id: `alice/${"a".repeat(64)}`, title: "t".repeat(201) };    // a name is at most 63
  const found = P.problems(d, TOOLS, DATA);
  assert.ok(found.includes("the pipeline needs an id <namespace>/<name>: lowercase letters, digits and -, a name may also hold ."));
  assert.ok(found.includes("the title is at most 200 characters"));
});

test("a pipeline id is hydrowf-core's EntryId: <namespace>/<name>, no reserved namespace, no odd sequences", () => {
  for (const ok of ["alice/my-flow", "a/b", "usu-hydrology/flow.v2", `${"n".repeat(39)}/${"x".repeat(63)}`]) {
    assert.equal(P.entryIdProblem(ok), null, ok);
  }
  for (const bad of ["my-flow", "alice/", "/flow", "Alice/flow", "a.b/flow", "-a/flow", "a/flow-", "a/b/c",
                     `${"n".repeat(40)}/flow`, "alice/a b"]) {
    assert.match(P.entryIdProblem(bad), /needs an id <namespace>\/<name>/, bad);
  }
  assert.match(P.entryIdProblem("users/flow"), /namespace users is reserved/);
  assert.match(P.entryIdProblem("alice/a..b"), /holds no/);
});

test("a stored or imported draft is checked and completed before it is kept", () => {
  assert.deepEqual(P.normalizeDraft({ steps: [{ name: "a", tool: { id: "t", version: "1.0.0" } }], results: null }),
                   { id: "", version: "0.1.0", title: "", description: "", tags: [], inputs: {}, results: [],
                     steps: [{ name: "a", tool: { id: "t", version: "1.0.0" }, inputs: {}, formats: {} }],
                     layout: { a: { x: 40, y: 40 } }, data: [], labels: {} });
  for (const bad of [null, [], { steps: "x" }, { steps: [{ name: "a" }] }, { steps: [{ name: "a", tool: { id: "t" } }] },
                     { steps: [{ name: 1, tool: { id: "t", version: "1" } }] }]) {
    assert.throws(() => P.normalizeDraft(bad));
  }
});


test("a default of false or an empty text is kept when the input is published", () => {
  const flags = { id: "flags", version: "1.0.0", title: "Flags",
                  inputs: [{ name: "verbose", type: "boolean", default: false, optional: false, description: "" },
                           { name: "suffix", type: "string", default: "" }],
                  outputs: [] };
  const tools = { ...TOOLS, [P.key(flags)]: flags };
  let d = P.addStep(P.emptyDraft(), flags).draft;
  d = P.setSource(d, "flags", "verbose", { input: true });
  d = P.setSource(d, "flags", "suffix", { input: true });
  assert.deepEqual(P.toPipeline(d, tools).inputs, [{ name: "verbose", type: "boolean", default: false },
                                                   { name: "suffix", type: "string", default: "" }]);
});

test("a new run input takes a left-over published name nothing reads, never its spec", () => {
  let d = { ...P.emptyDraft(), inputs: { feature: { name: "feature", type: "int", description: "left over" } } };
  d = P.addStep(d, tool("ngiab-preprocess")).draft;
  d = P.setSource(d, "ngiab-preprocess", "feature", { input: true });          // asked again after being set
  assert.deepEqual(P.toPipeline(d, TOOLS).inputs, [{ name: "feature", type: "string", pattern: "^(?:gage-[0-9]+)$" }]);
});

test("only hydrowf-core's five source shapes survive a stored or imported draft", () => {
  const raw = { steps: [{ name: "a", tool: { id: "t", version: "1.0.0" }, inputs: {
    ok1: { value: 3 }, ok2: { input: true }, ok3: { input: "gage" }, ok4: { step: "b", output: "o" },
    ok5: { data: { id: "d", version: "1.0.0" } },
    bad1: {}, bad2: { value: { x: 1 } }, bad3: { input: "Not A Name" }, bad4: { step: "b" }, bad5: { value: 1, extra: 2 } } }] };
  assert.deepEqual(Object.keys(P.normalizeDraft(raw).steps[0].inputs), ["ok1", "ok2", "ok3", "ok4", "ok5"]);
});

test("a step name used twice is a problem", () => {
  const d = chain();
  const twice = { ...d, steps: [...d.steps, { ...d.steps[0] }] };
  assert.ok(P.problems(twice, TOOLS, DATA).includes("step name ngiab-preprocess is used twice"));
});

test("a step's problems are the ones with its name in front, shown without it", () => {
  const problems = ["the pipeline needs a title", "run: a step name is lowercase letters, digits and -, at most 40",
                    "run.ngen_run: data hf isn't a ngen-run", "run-2: ngen_run is required", "run-2: tool x isn't in the registry"];
  assert.deepEqual(P.stepProblems(problems, "run"),
                   ["a step name is lowercase letters, digits and -, at most 40", "ngen_run: data hf isn't a ngen-run"]);
  assert.deepEqual(P.stepProblems(problems, "run-2"), ["ngen_run is required", "tool x isn't in the registry"]);   // not run's
  assert.deepEqual(P.stepProblems(problems, "prep"), []);
});

test("a pipeline id becomes /ogc's process id: the first / as :", () => {
  assert.equal(P.ogcId("studio-a/demo"), "studio-a:demo");
  assert.equal(P.ogcId("hydrowf/memo-demo"), "hydrowf:memo-demo");
  assert.equal(P.ogcId("test1"), "test1");                       // no namespace: as it is
});

// ---- data blocks

const fedPreprocess = () => P.feedData(P.addStep(P.emptyDraft(), tool("ngiab-preprocess")).draft, TOOLS,
                                       "hydrowf/hf-conus@2.2.0", { step: "ngiab-preprocess", port: "hydrofabric" }, DATA);

test("a data block feeds a tool input it fits, and is drawn from that input", () => {
  const d = fedPreprocess();
  assert.deepEqual(d.steps[0].inputs.hydrofabric, { data: { id: "hydrowf/hf-conus", version: "2.2.0" } });
  assert.deepEqual(P.dataBlocks(d), ["hydrowf/hf-conus@2.2.0"]);
  assert.deepEqual(d.layout["data:hydrowf/hf-conus@2.2.0"], { x: 20, y: 40 });      // left of the step it feeds, kept on the canvas
  const unset = P.setSource(d, "ngiab-preprocess", "hydrofabric", null);
  assert.deepEqual(P.dataBlocks(unset), ["hydrowf/hf-conus@2.2.0"]);            // unsetting the input keeps the block
  assert.deepEqual(P.dataLinks(d), [{ from: "hydrowf/hf-conus@2.2.0", to: { step: "ngiab-preprocess", port: "hydrofabric" } }]);
  assert.deepEqual(P.toPipeline(d, TOOLS).steps[0].inputs.hydrofabric, { data: { id: "hydrowf/hf-conus", version: "2.2.0" } });
});

test("a block can't feed an input its data doesn't fit, or one already linked", () => {
  const d = P.addStep(P.emptyDraft(), tool("ngiab-preprocess")).draft;
  const to = { step: "ngiab-preprocess", port: "hydrofabric" };
  assert.match(P.feedProblem(d, TOOLS, "alice/my-run@1.0.0", to, DATA), /wants hydrofabric-gpkg/);
  assert.match(P.feedProblem(d, TOOLS, "hydrowf/gone@1.0.0", to, DATA), /isn't in the registry/);
  assert.throws(() => P.feedData(chain(), TOOLS, "alice/my-run@1.0.0", { step: "ngiab-run", port: "ngen_run" }, DATA), /already linked/);
});

test("a placed block is kept, once, with its place; removing it unsets what it fed", () => {
  let d = P.addData(fedPreprocess(), DATUM("hydrowf/hf-conus", "2.2.0"), { x: 10.4, y: 20 });
  d = P.addData(d, DATUM("hydrowf/nwm-forcing-3", "1.0.0"));
  d = P.addData(d, DATUM("hydrowf/nwm-forcing-3", "1.0.0"), { x: 5, y: 5 });     // moved, not doubled
  assert.deepEqual(P.dataBlocks(d), ["hydrowf/hf-conus@2.2.0", "hydrowf/nwm-forcing-3@1.0.0"]);
  assert.deepEqual(d.layout["data:hydrowf/hf-conus@2.2.0"], { x: 10, y: 20 });
  d = P.removeData(d, "hydrowf/hf-conus@2.2.0");
  assert.deepEqual(d.steps[0].inputs, {});
  assert.deepEqual(P.dataBlocks(d), ["hydrowf/nwm-forcing-3@1.0.0"]);
  assert.equal(d.layout["data:hydrowf/hf-conus@2.2.0"], undefined);
});

test("a stored draft keeps its blocks and their places; arrange puts blocks in the first column", () => {
  const stored = P.addData(fedPreprocess(), DATUM("hydrowf/nwm-forcing-3", "1.0.0"), { x: 7, y: 9 });
  const back = P.normalizeDraft(JSON.parse(JSON.stringify({ ...stored, data: [...stored.data, "no-version", 3] })));
  assert.deepEqual(back.data, ["hydrowf/hf-conus@2.2.0", "hydrowf/nwm-forcing-3@1.0.0"]);   // fed ones are placed too
  assert.deepEqual(back.layout["data:hydrowf/nwm-forcing-3@1.0.0"], { x: 7, y: 9 });
  const imported = P.normalizeDraft({ steps: [{ name: "a", tool: { id: "t", version: "1.0.0" },
                                                inputs: { x: { data: { id: "n/d", version: "1.0.0" } } } }] });
  assert.deepEqual(P.dataBlocks(imported), ["n/d@1.0.0"]);                        // read, never placed: still drawn
  assert.deepEqual(imported.layout["data:n/d@1.0.0"], { x: 40, y: 40 });
  const laid = P.arrange(back);
  assert.equal(laid.layout["data:hydrowf/nwm-forcing-3@1.0.0"].x, 40);
  assert.equal(laid.layout["ngiab-preprocess"].x, 460);
});

test("blocks never change the published pipeline; feeding replaces a constant", () => {
  const d = fedPreprocess();
  const placed = P.addData(d, DATUM("hydrowf/nwm-forcing-3", "1.0.0"), { x: 1, y: 2 });
  assert.deepEqual(P.toPipeline(placed, TOOLS), P.toPipeline(d, TOOLS));
  const constant = P.setSource(P.addStep(P.emptyDraft(), tool("ngiab-preprocess")).draft, "ngiab-preprocess", "hydrofabric",
                               { value: "x" });
  const fed = P.feedData(constant, TOOLS, "hydrowf/hf-conus@2.2.0", { step: "ngiab-preprocess", port: "hydrofabric" }, DATA);
  assert.deepEqual(fed.steps[0].inputs.hydrofabric, { data: { id: "hydrowf/hf-conus", version: "2.2.0" } });
});

test("arrange wraps columns that don't fit the width onto a band below", () => {
  let d = P.emptyDraft();
  const names = [];
  for (const id of ["a/one", "a/two", "a/three"]) {
    const added = P.addStep(d, { id, version: "1.0.0", inputs: [], outputs: [] });
    d = added.draft;
    names.push(added.name);
  }
  d = { ...d, steps: d.steps.map((s, i) => (i ? { ...s, inputs: { x: { step: names[i - 1], output: "o" } } } : s)) };
  const wide = P.arrange(d, () => 100).layout;
  assert.deepEqual(names.map((n) => wide[n].x), [40, 460, 880]);                // one band: a column per depth
  const narrow = P.arrange(d, () => 100, { width: 940 }).layout;               // two columns fit
  assert.deepEqual(names.map((n) => [narrow[n].x, narrow[n].y]), [[40, 40], [460, 40], [40, 200]]);
  assert.deepEqual(names, ["one", "two", "three"]);                             // named from the tool, not its namespace
});

test("arrange starts a new column when a depth's column would be taller than the room; loose steps go under", () => {
  let d = P.emptyDraft();
  for (const id of ["a/root", "a/one", "a/two", "a/three", "a/loose"]) d = P.addStep(d, { id, version: "1.0.0", inputs: [], outputs: [] }).draft;
  const fed = { x: { step: "root", output: "o" } };
  d = { ...d, steps: d.steps.map((s) => (["one", "two", "three"].includes(s.name) ? { ...s, inputs: fed } : s)) };
  const layout = P.arrange(d, () => 100, { tall: 250 }).layout;            // two steps (100 + 40 + 100) fit a column
  assert.deepEqual(["root", "one", "two", "three"].map((n) => [layout[n].x, layout[n].y]),
                   [[40, 40], [460, 40], [460, 180], [880, 40]]);
  assert.deepEqual([layout.loose.x, layout.loose.y], [40, 340]);          // under the pipeline's band, not in its column
});

test("arrange top to bottom: a depth is a row, its steps across; loose steps go under", () => {
  let d = P.emptyDraft();
  for (const id of ["a/root", "a/one", "a/two", "a/three", "a/loose"]) d = P.addStep(d, { id, version: "1.0.0", inputs: [], outputs: [] }).draft;
  const fed = { x: { step: "root", output: "o" } };
  d = { ...d, steps: d.steps.map((s) => (["one", "two", "three"].includes(s.name) ? { ...s, inputs: fed } : s)) };
  const layout = P.arrange(d, () => 100, { down: true }).layout;
  assert.deepEqual(["root", "one", "two", "three"].map((n) => [layout[n].x, layout[n].y]),
                   [[40, 40], [40, 200], [460, 200], [880, 200]]);        // row 2 starts under row 1's tallest + 60
  assert.deepEqual([layout.loose.x, layout.loose.y], [40, 360]);
});


test("a many port takes a list of 1 to MAX_ITEMS items, each checked as one value", () => {
  const port = { name: "models", type: "enum", symbols: ["sloth", "nom", "cfe"], many: true };
  assert.equal(P.valueProblem(port, ["sloth", "nom", "cfe"]), null);
  assert.match(P.valueProblem(port, ["cfe", "lstm"]), /item "lstm" is not one of/);
  assert.match(P.valueProblem(port, []), /a list of 0 items/);
  assert.match(P.valueProblem(port, Array(P.MAX_ITEMS + 1).fill("cfe")), /a list of 33 items/);
  assert.match(P.valueProblem(port, "cfe"), /is not a list of enum/);
  assert.match(P.valueProblem({ type: "string" }, ["a"]), /is a list, the parameter takes one string/);
});

test("a many input asked when running stays a list in the published pipeline", () => {
  const models = { name: "models", type: "enum", symbols: ["sloth", "nom", "cfe"], many: true, default: ["sloth", "nom", "cfe"] };
  const tools = { ...TOOLS, "chain@0.1.0": { id: "chain", version: "0.1.0", title: "Chain", inputs: [models], outputs: [] } };
  let d = P.addStep(P.emptyDraft(), tools["chain@0.1.0"]).draft;
  d = P.setSource(d, "chain", "models", { input: true });
  assert.deepEqual(P.toPipeline(d, tools).inputs, [{ name: "models", type: "enum", symbols: ["sloth", "nom", "cfe"], many: true,
                                                     default: ["sloth", "nom", "cfe"] }]);
});

// Configs: a tool reading one (realization, pinned to two schema versions), and configs following each.
const RUNNER = { id: "hydrowf/ngiab-run", version: "2.3.0", title: "Run",
  inputs: [{ name: "realization", type: "config", schemas: [{ id: "hydrowf/ngen-realization", version: "1.0.0" },
                                                             { id: "hydrowf/ngen-realization", version: "2.0.0" }] },
           { name: "hydrofabric", type: "file", data: "hydrofabric-gpkg", path: "hf.gpkg" }],
  outputs: [{ name: "ngen_run", type: "directory", data: "ngen-run", path: "run" }] };
const RUN_TOOLS = { [P.key(RUNNER)]: RUNNER };
const config = (id, version, schemaVersion) => ({ kind: "config", id, version, title: id,
  type: { id: "hydrowf/ngen-realization", version: schemaVersion }, value: {} });
const CONFIGS = [...DATA, config("alice/lstm", "0.1.0", "1.0.0"), config("alice/lstm", "0.2.0", "2.0.0"),
                 config("alice/future", "1.0.0", "3.0.0")];                          // a schema version it doesn't take
const realization = { step: "ngiab-run", port: "realization" };

test("a config feeds a config input whose schemas list the version it follows, and nothing else", () => {
  const d = P.addStep(P.emptyDraft(), RUNNER).draft;
  assert.equal(P.feedProblem(d, RUN_TOOLS, "alice/lstm@0.2.0", realization, CONFIGS), null);
  assert.match(P.feedProblem(d, RUN_TOOLS, "alice/future@1.0.0", realization, CONFIGS), /follows hydrowf\/ngen-realization@3.0.0/);
  assert.match(P.feedProblem(d, RUN_TOOLS, "alice/lstm@0.1.0", { ...realization, port: "hydrofabric" }, CONFIGS),
               /a file parameter takes a config only when its datatype names a schema \(hydrofabric-gpkg names none\)/);
  assert.match(P.feedProblem(d, RUN_TOOLS, "hydrowf/hf-conus@2.2.0", realization, CONFIGS), /a config parameter can't take a data source/);
  assert.deepEqual(P.configChoices(RUNNER.inputs[0], CONFIGS).map(P.key), ["alice/lstm@0.1.0", "alice/lstm@0.2.0"]);
});

test("a config block feeds as {config}, is drawn as a block, and is published as the step's source", () => {
  let d = P.addStep({ ...P.emptyDraft(), id: "alice/flow", title: "Flow" }, RUNNER).draft;
  d = P.feedData(d, RUN_TOOLS, "alice/lstm@0.2.0", realization, CONFIGS);
  assert.deepEqual(d.steps[0].inputs.realization, { config: { id: "alice/lstm", version: "0.2.0" } });
  assert.deepEqual(P.dataBlocks(d), ["alice/lstm@0.2.0"]);
  assert.deepEqual(P.dataLinks(d), [{ from: "alice/lstm@0.2.0", to: realization }]);
  assert.deepEqual(P.toPipeline(d, RUN_TOOLS).steps[0].inputs.realization, { config: { id: "alice/lstm", version: "0.2.0" } });
  assert.deepEqual(P.normalizeDraft(JSON.parse(JSON.stringify(d))).steps[0].inputs, d.steps[0].inputs);   // kept when stored
  assert.ok(!P.problems(d, RUN_TOOLS, CONFIGS).some((p) => p.includes("realization")));
  const stale = P.setSource(d, "ngiab-run", "realization", { config: { id: "alice/future", version: "1.0.0" } });
  assert.ok(P.problems(stale, RUN_TOOLS, CONFIGS).some((p) => /realization: config alice\/future follows/.test(p)));
  assert.deepEqual(P.removeData(d, "alice/lstm@0.2.0").steps[0].inputs, {});
  const crossed = P.setSource(d, "ngiab-run", "realization", { data: { id: "alice/lstm", version: "0.2.0" } });   // a config as data
  assert.ok(P.problems(crossed, RUN_TOOLS, CONFIGS).some((p) => /realization: a config parameter can't take a data source/.test(p)));
});

test("a config asked when running is published with the schemas it takes", () => {
  const d = P.setSource(P.addStep(P.emptyDraft(), RUNNER).draft, "ngiab-run", "realization", { input: true });
  assert.deepEqual(P.toPipeline(d, RUN_TOOLS).inputs, [{ name: "realization", type: "config", schemas: RUNNER.inputs[0].schemas }]);
});

// ngiab-run 2.5.0: a realization file; its datatype's newest version names the schema its configs follow
const FILE_RUNNER = { id: "hydrowf/ngiab-run", version: "2.5.0", title: "Run",
  inputs: [{ name: "realization", type: "file", data: "hydrowf/ngen-realization-file", pattern: ".+\\.json", optional: true,
             path: "inputs/realization.json" }], outputs: [] };
const FILE_TOOLS = { [P.key(FILE_RUNNER)]: FILE_RUNNER };
const REALIZATION_FILE = [{ kind: "datatype", id: "hydrowf/ngen-realization-file", version: "1.0.0" },
  { kind: "datatype", id: "hydrowf/ngen-realization-file", version: "1.1.0", config_schema: { id: "hydrowf/ngen-realization", version: "2.0.0" } }];

test("a file input whose datatype names a schema takes that schema's configs: as a block, and asked as a config at run", () => {
  const sources = [...CONFIGS, ...REALIZATION_FILE];
  const d = P.addStep(P.emptyDraft(), FILE_RUNNER).draft;
  assert.equal(P.feedProblem(d, FILE_TOOLS, "alice/lstm@0.2.0", realization, sources), null);
  assert.match(P.feedProblem(d, FILE_TOOLS, "alice/lstm@0.1.0", realization, sources), /follows hydrowf\/ngen-realization@1.0.0/);
  assert.deepEqual(P.configChoices(FILE_RUNNER.inputs[0], sources).map(P.key), ["alice/lstm@0.2.0"]);
  assert.deepEqual(P.configChoices(FILE_RUNNER.inputs[0], [...CONFIGS, REALIZATION_FILE[0]]), []);   // newest names none
  const asked = P.setSource(d, "ngiab-run", "realization", { input: true });
  assert.deepEqual(P.toPipeline(asked, FILE_TOOLS, sources).inputs,
                   [{ name: "realization", type: "config", schemas: [{ id: "hydrowf/ngen-realization", version: "2.0.0" }], optional: true }]);
  assert.equal(P.toPipeline(asked, FILE_TOOLS).inputs[0].type, "file");          // no datatypes known: asked as the file
  assert.notEqual(P.pipelineShape(asked, FILE_TOOLS, sources), P.pipelineShape(asked, FILE_TOOLS));   // publish and Run agree only given both
});

test("replacing a block (a config saved as a new version) moves what it fed, and its place, to the new one", () => {
  let d = P.addStep(P.emptyDraft(), RUNNER).draft;
  d = P.feedData(d, RUN_TOOLS, "alice/lstm@0.1.0", realization, CONFIGS);
  const at = d.layout["data:alice/lstm@0.1.0"];
  const next = P.replaceBlock(d, "alice/lstm@0.1.0", "alice/lstm@0.1.1");
  assert.deepEqual(next.steps[0].inputs.realization, { config: { id: "alice/lstm", version: "0.1.1" } });
  assert.deepEqual(P.dataBlocks(next), ["alice/lstm@0.1.1"]);
  assert.deepEqual(next.layout["data:alice/lstm@0.1.1"], at);
  assert.equal(next.layout["data:alice/lstm@0.1.0"], undefined);
  const labelled = P.replaceBlock(P.setLabel(d, "alice/lstm@0.1.0", "LSTM setup"), "alice/lstm@0.1.0", "alice/lstm@0.1.1");
  assert.deepEqual(labelled.labels, { "alice/lstm@0.1.1": "LSTM setup" });          // the label is the block's
});

test("a block's label is published for what a step reads, read back, and refused when it isn't plain text", () => {
  const HF = "hydrowf/hf-conus@2.2.0";
  let d = P.setLabel(fedPreprocess(), HF, "  CONUS hydrofabric ");
  assert.deepEqual(d.labels, { [HF]: "CONUS hydrofabric" });                          // trimmed
  d = P.addData(P.setLabel(d, "alice/my-run@1.0.0", "placed, feeds nothing"), { id: "alice/my-run", version: "1.0.0" });
  const published = P.toPipeline(d, TOOLS);
  assert.deepEqual(published.labels, { [HF]: "CONUS hydrofabric" });                 // core refuses a label nothing reads
  assert.deepEqual(P.fromPipeline(published).labels, published.labels);
  assert.deepEqual(P.normalizeDraft(JSON.parse(JSON.stringify(d))).labels, d.labels);
  assert.equal(P.toPipeline(P.setLabel(d, HF, ""), TOOLS).labels?.[HF], undefined);                 // cleared
  assert.equal("labels" in P.toPipeline(fedPreprocess(), TOOLS), false);             // none: a registry before labels takes it
  assert.deepEqual(P.removeData(d, HF).labels, { "alice/my-run@1.0.0": "placed, feeds nothing" });
  assert.throws(() => P.setLabel(d, HF, "x".repeat(65)), /at most 64/);
  for (const bad of ["two\nlines", "a\tb", "a\x7fb", "a\u0085b", "a\u2028b", "a\u202eb", "a\u2066b", "a\ufeffb", "a\ud800b"]) {
    assert.throws(() => P.setLabel(d, HF, bad), /plain text on one line/);
  }
  assert.equal(P.setLabel(d, HF, "\u00a0x\u3000").labels[HF], "x");                // trimmed as core's \s would refuse
  assert.equal(P.setLabel(d, HF, "x".repeat(64)).labels[HF].length, 64);
  const stored = { ...JSON.parse(JSON.stringify(d)), labels: { [HF]: " padded", "no-version": "x", "a@1.0.0": 7 } };
  assert.deepEqual(P.normalizeDraft(stored).labels, {});
});

test("a list constant (a many input's value) survives a stored draft, as hydrowf-core's Value takes it", () => {
  const d = P.setSource(P.addStep(P.emptyDraft(), RUNNER).draft, "ngiab-run", "hydrofabric", null);
  const listed = { ...d, steps: [{ ...d.steps[0], inputs: { modules: { value: ["cfe", "lstm"] }, bad: { value: [{ a: 1 }] } } }] };
  assert.deepEqual(P.normalizeDraft(JSON.parse(JSON.stringify(listed))).steps[0].inputs, { modules: { value: ["cfe", "lstm"] } });
});

test("slots come from links and kept outputs, never stored", () => {
  const d = chain();
  assert.deepEqual(P.slots(d, TOOLS).map((s) => [s.id, s.data, s.kept, s.readers]), [
    ["ngiab-preprocess.ngen_run", "ngen-run", false, [{ step: "ngiab-run", port: "ngen_run" }]],
    ["ngiab-run.ngen_run", "ngen-run", false, [{ step: "ngiab-to-cng", port: "ngen_run" }]],
    ["ngiab-to-cng.cng", "ngen-cng", true, []],                                    // kept, read by nothing
  ]);
  assert.ok(!("slots" in d));
  const unkept = P.setResult(d, "ngiab-to-cng", "cng", false);
  assert.equal(P.slots(unkept, TOOLS).length, 2);                                 // neither read nor kept: no slot
  const reopened = P.fromPipeline(P.toPipeline(d, TOOLS));                         // a published pipeline shows them
  assert.deepEqual(P.slots(reopened, TOOLS).map((s) => s.id), P.slots(d, TOOLS).map((s) => s.id));
});

test("a data block dropped on a slot feeds every reader of it; a refusal changes nothing", () => {
  let d = chain();
  d = P.addStep(d, tool("ngiab-to-cng")).draft;                                   // a second reader: ngiab-to-cng-2
  d = P.link(d, TOOLS, { step: "ngiab-run", output: "ngen_run" }, { step: "ngiab-to-cng-2", port: "ngen_run" });
  const filled = P.fillSlot(d, TOOLS, "ngiab-run.ngen_run", "alice/my-run@1.0.0", DATA, { x: 500, y: 60 });
  const ref = { data: { id: "alice/my-run", version: "1.0.0" } };
  assert.deepEqual([filled.steps[2].inputs.ngen_run, filled.steps[3].inputs.ngen_run], [ref, ref]);
  assert.deepEqual(filled.layout["data:alice/my-run@1.0.0"], { x: 500, y: 60 });
  assert.ok(!P.slots(filled, TOOLS).some((s) => s.id === "ngiab-run.ngen_run"));   // read by nothing, not kept: gone
  assert.throws(() => P.fillSlot(d, TOOLS, "ngiab-run.ngen_run", "hydrowf/hf-conus@2.2.0", DATA), /wants|hydrofabric/);
  assert.throws(() => P.fillSlot(d, TOOLS, "ngiab-to-cng.cng", "alice/my-run@1.0.0", DATA), /nothing reads/);
  const mixed = P.link(P.addStep(d, tool("run-reader")).draft, TOOLS,       // a third reader refuses the .tgz
                       { step: "ngiab-run", output: "ngen_run" }, { step: "run-reader", port: "ngen_run" });
  const before = JSON.stringify(mixed);
  assert.throws(() => P.fillSlot(mixed, TOOLS, "ngiab-run.ngen_run", "alice/my-run@1.0.0", DATA), /\.tgz/);
  assert.equal(JSON.stringify(mixed), before);
  assert.ok(P.slotted(mixed, "ngiab-run", "ngen_run") && !P.slotted(filled, "ngiab-run", "ngen_run"));
});

test("holdsLabel says where a datatype's data sits, a folder with a slash", () => {
  assert.equal(P.holdsLabel({ holds: { kind: "directory", name: "ngen-run" } }), "ngen-run/");
  assert.equal(P.holdsLabel({ holds: { kind: "file", name: "realization.json" } }), "realization.json");
  assert.equal(P.holdsLabel({ id: "hydrowf/ngen-run", version: "1.0.0" }), null);
  assert.equal(P.holdsLabel(undefined), null);
});

test("the Run dialog offers the configs on the schemas /ogc lists for the input, as id@version", () => {
  assert.deepEqual(P.runConfigChoices(["hydrowf/ngen-realization@1.0.0", "hydrowf/ngen-realization@2.0.0"], CONFIGS),
                   ["alice/lstm@0.1.0", "alice/lstm@0.2.0"]);
  assert.deepEqual(P.runConfigChoices(["hydrowf/ngen-realization@2.0.0"], CONFIGS), ["alice/lstm@0.2.0"]);
  assert.deepEqual(P.runConfigChoices([], CONFIGS), []);
});

test("a file or folder run input is offered the hosted data of its datatype, by its s3 address", () => {
  const data = [
    { id: "studio-a/basin-b", version: "0.1.0", title: "Basin B", type: { id: "hydrowf/ngen-basin", version: "1.0.0" }, s3: "s3://b/users/x/b.tgz" },
    { id: "studio-a/basin-a", version: "0.1.0", title: "", type: { id: "hydrowf/ngen-basin", version: "1.0.0" }, s3: "s3://b/users/x/a.tgz" },
    { id: "bob/basin", version: "1.0.0", title: "Far", type: { id: "hydrowf/ngen-basin", version: "1.0.0" } },   // not hosted
    { id: "studio-a/run", version: "1.0.0", title: "Run", type: { id: "hydrowf/ngen-run", version: "1.0.0" }, s3: "s3://b/r.tgz" }];
  assert.deepEqual(P.runDataChoices({ name: "basin", type: "directory", data: "hydrowf/ngen-basin" }, data), [
    { s3: "s3://b/users/x/b.tgz", label: "Basin B (studio-a/basin-b@0.1.0)" },
    { s3: "s3://b/users/x/a.tgz", label: "studio-a/basin-a (studio-a/basin-a@0.1.0)" }]);
  assert.deepEqual(P.runDataChoices({ name: "run", type: "file", data: "hydrowf/ngen-run" }, data).map((c) => c.s3), ["s3://b/r.tgz"]);
  assert.deepEqual(P.runDataChoices({ name: "f", type: "file" }, data), []);                  // no datatype: nothing to match
  assert.deepEqual(P.runDataChoices({ name: "n", type: "string" }, data), []);
  assert.deepEqual(P.runDataChoices(undefined, data), []);
});

test("configLabel names an input after its config as hydrowf-core's config_label does", () => {
  assert.equal(P.configLabel("hydrowf/lstm-realization@0.1.0"), "lstm-realization_0-1-0");
  assert.equal(P.configLabel("hydrowf/teehr.metrics@12.0.3"), "teehr-metrics_12-0-3");   // as test_configs.py
  assert.equal(P.configLabel("alice/quick"), "");
  assert.equal(P.configLabel(""), "");
  assert.match(P.configLabel("a/b@1.2.3"), /^[A-Za-z0-9][A-Za-z0-9_-]*$/);
});

const LSTM = "hydrowf/lstm-realization@0.1.0";
const CFE = "hydrowf/sloth-nom-cfe-realization@0.1.0";
const BRANCHES = { "run-1": { step: "run", config: LSTM }, "run-2": { step: "run", config: CFE },
                   "to-cng-1": { step: "to-cng", config: LSTM }, "to-cng-2": { step: "to-cng", config: CFE } };

test("foldStatuses draws a step run once per config as one step, saying how many copies ran", () => {
  const steps = { models: "successful", "run-1": "successful", "run-2": "successful", "to-cng-1": "pending", "to-cng-2": "pending" };
  assert.deepEqual(P.foldStatuses(steps, BRANCHES), { statuses: { models: "successful", run: "successful", "to-cng": "pending" },
                                                      copies: { run: 2, "to-cng": 2 } });
  assert.deepEqual(P.foldStatuses({ run: "running" }, {}), { statuses: { run: "running" }, copies: {} });   // no branches
  assert.deepEqual(P.foldStatuses(undefined, undefined), { statuses: {}, copies: {} });
});

test("combinedStatus shows a failure at once and success only when every copy succeeded", () => {
  assert.equal(P.combinedStatus(["running", "failed"]), "failed");
  assert.equal(P.combinedStatus(["successful", "running"]), "running");
  assert.equal(P.combinedStatus(["successful", "skipped"]), "skipped");
  assert.equal(P.combinedStatus(["successful", "successful"]), "successful");
  assert.equal(P.combinedStatus(["cached", "successful"]), "cached");
});

test("runStepInputs shows a copy its own config and the name /ogc gave it", () => {
  const ran = { steps: [{ name: "to-cng", inputs: { ngen_run: { step: "run", output: "ngen_run" }, configuration_name: { input: "configuration_name" } } },
                        { name: "run", inputs: { realization: { input: "realization" } } }],
                inputs: { realization: { type: "config", many: true }, configuration_name: { type: "string", default_from: "realization" } } };
  const recorded = { realization: [LSTM, CFE], configuration_name: null };
  assert.deepEqual(P.runStepInputs(ran, "run-2", recorded, BRANCHES["run-2"]),
                   [{ port: "realization", text: CFE, note: "run input realization: this branch's", config: CFE }]);
  assert.deepEqual(P.runStepInputs(ran, "to-cng-1", recorded, BRANCHES["to-cng-1"])[1],
                   { port: "configuration_name", text: "lstm-realization_0-1-0",
                     note: "run input configuration_name: named after this branch's config" });
});

test("runStepInputs names the config that fed an input, so the run can show its settings", () => {
  const CHAIN = "hydrowf/mixed-chain@0.1.0";
  const CATALOG = "hydrowf/catalog@1.0.0";
  const ran = { steps: [{ name: "build", inputs: { chain: { input: "chain" }, catalog: { config: { id: "hydrowf/catalog", version: "1.0.0" } },
                                                 name: { input: "name" }, start: { value: "2017-10-01" } } }],
                inputs: { chain: { type: "config" }, name: { type: "string" } } };
  const inputs = Object.fromEntries(P.runStepInputs(ran, "build", { chain: CHAIN, name: "a" }).map((i) => [i.port, i.config]));
  assert.deepEqual(inputs, { chain: CHAIN, catalog: CATALOG, name: undefined, start: undefined });
  ran.inputs.chain.default = CHAIN;                                     // not recorded: the published default fed it
  assert.equal(P.runStepInputs(ran, "build", {})[0].config, CHAIN);
  assert.equal("config" in P.runStepInputs(ran, "build", { chain: null })[0], false);
});

test("a new node goes where it is wanted, inside the canvas on screen, and never on another node", () => {
  const size = () => ({ w: 240, h: 58 });
  const screen = { left: 0, top: 0, right: 1000, bottom: 600 };
  const d = { layout: { a: { x: 100, y: 100 } } };
  assert.deepEqual(P.freeSpot(d, { x: 500, y: 100 }, 240, 58, size, screen), { x: 500, y: 100 });   // clear: as wanted
  assert.deepEqual(P.freeSpot(d, { x: -300, y: -50 }, 240, 58, size, screen), { x: 0, y: 0 });      // pulled on screen
  const below = P.freeSpot(d, { x: 100, y: 100 }, 240, 58, size, screen);                          // on a: under it
  assert.equal(below.x, 100);
  assert.ok(below.y >= 100 + 58 + 24, JSON.stringify(below));
  const two = { layout: { ...d.layout, b: below } };                                                 // a second add: under b
  const third = P.freeSpot(two, { x: 100, y: 100 }, 240, 58, size, screen);
  assert.ok(third.y >= below.y + 58 + 24, JSON.stringify(third));
  const full = { layout: { a: { x: 0, y: 0 } } };                                                    // a short column: the next one
  assert.deepEqual(P.freeSpot(full, { x: 0, y: 0 }, 240, 58, size, { left: 0, top: 0, right: 1000, bottom: 100 }), { x: 264, y: 0 });
  assert.deepEqual(P.freeSpot(full, { x: 0, y: 0 }, 240, 58, size, { left: 0, top: 0, right: 300, bottom: 100 }), { x: 0, y: 0 });   // nothing clear
  const hidden = P.freeSpot(d, { x: 5, y: 5 }, 240, 58, size, { left: 10, top: 10, right: -10, bottom: -10 });   // a hidden canvas: 0x0
  assert.ok(Number.isFinite(hidden.x) && Number.isFinite(hidden.y), JSON.stringify(hidden));
});
