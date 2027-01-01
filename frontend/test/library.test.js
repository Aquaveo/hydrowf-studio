import { test } from "node:test";
import assert from "node:assert/strict";
import * as L from "../src/library.js";
import * as P from "../src/pipeline.js";

const LIST = [
  { kind: "tool", id: "hydrowf/ngiab-preprocess", version: "0.1.0", title: "Preprocess", description: "Subset a gage",
    inputs: [{ name: "feature", type: "string" }, { name: "hydrofabric", type: "file", data: "hydrofabric-gpkg", path: "hf.gpkg" }],
    outputs: [{ name: "ngen_run", type: "directory", data: "ngen-run", path: "run" }] },
  { kind: "tool", id: "hydrowf/ngiab-run", version: "1.2.0", title: "Run",
    inputs: [{ name: "ngen_run", type: "directory", data: "ngen-run", path: "run" }],
    outputs: [{ name: "ngen_run", type: "directory", data: "ngen-run", path: "run" }] },
  { kind: "tool", id: "ciroh-byu/teehr-metrics", version: "0.2.0", title: "TEEHR metrics",
    inputs: [{ name: "timeseries", type: "dataset", data: "teehr-timeseries" }],
    outputs: [{ name: "evaluation", type: "directory", data: "teehr-metrics", path: "eval" }] },
  { kind: "tool", id: "hydrowf/ngiab-to-cng", version: "0.4.0", title: "To CNG",
    inputs: [{ name: "ngen_run", type: "directory", data: "ngen-run", path: "run" }],
    outputs: [{ name: "cng", type: "directory", formats: ["ngen-cng", "teehr-timeseries"], path: "cng" }] },
  { kind: "tool", id: "alice/zz-run-reader", version: "1.0.0", title: "Another run reader",
    inputs: [{ name: "ngen_run", type: "directory", data: "ngen-run", path: "run" }], outputs: [] },
];
const TOOLS = Object.fromEntries(LIST.map((t) => [P.key(t), t]));
const tool = (id) => LIST.find((t) => t.id === id);
const DATA = [
  { kind: "datatype", id: "hydrofabric-gpkg", version: "1.0.0", storage: { driver: "stac", archive: "none" } },
  { kind: "datatype", id: "teehr-timeseries", version: "1.0.0", storage: { driver: "stac", archive: "none" } },
  { kind: "data", id: "hydrowf/hf-conus", version: "2.2.0", type: { id: "hydrofabric-gpkg", version: "1.0.0" },
    location: "platform/hf-conus/2.2.0/c1/conus.gpkg", url: null, tables: null },
  { kind: "data", id: "alice/forcing", version: "1.0.0", type: { id: "nwm-forcing", version: "1.0.0" }, location: null, url: "s3://x" },
];
const withRun = () => P.addStep(P.emptyDraft(), tool("hydrowf/ngiab-run")).draft;

test("a search matches every word in an id, title, description or datatype, ignoring case", () => {
  const hits = (q) => LIST.filter((t) => L.matches(t, q)).map((t) => t.id);
  assert.deepEqual(hits("gage"), ["hydrowf/ngiab-preprocess"]);                    // description
  assert.deepEqual(hits("TEEHR-TIMESERIES"), ["ciroh-byu/teehr-metrics", "hydrowf/ngiab-to-cng"]);   // a port or a format
  assert.deepEqual(hits("run hydrowf"), ["hydrowf/ngiab-preprocess", "hydrowf/ngiab-run", "hydrowf/ngiab-to-cng"]);
  assert.deepEqual(hits("undefined"), []);                                         // no description is no text
  assert.deepEqual(hits("  "), LIST.map((t) => t.id));                               // no words: everything
  assert.ok(L.matches(DATA.find((e) => e.id === "hydrowf/hf-conus"), "hydrofabric"));                                   // data by its type
});

test("entries split into the user's own (Yours) and the public, each in the order of the name in their id; an empty group is left out", () => {
  const shown = (mine) => L.groups([...LIST], mine).map((g) => [g.label, g.entries.map((e) => e.id)]);
  assert.deepEqual(shown(["alice"]), [["Yours", ["alice/zz-run-reader"]],
                                      ["Public", ["hydrowf/ngiab-preprocess", "hydrowf/ngiab-run", "hydrowf/ngiab-to-cng", "ciroh-byu/teehr-metrics"]]]);
  assert.deepEqual(shown([]).map(([, ids]) => ids.at(-1)), ["alice/zz-run-reader"]);   // by name, not by its title "Another…"
  const twins = L.groups([{ id: "studio-a/subset" }, { id: "hydrowf/subset" }]).map((g) => g.entries.map((e) => e.id));
  assert.deepEqual(twins, [["hydrowf/subset", "studio-a/subset"]]);                     // one name: by namespace
  const prefix = L.groups([{ id: "a/run-owp" }, { id: "z/run" }]).map((g) => g.entries.map((e) => e.id));
  assert.deepEqual(prefix, [["z/run", "a/run-owp"]]);                                   // the name first, whatever the namespace
});

test("Yours says which namespaces its entries are in, each once, in name order; Public says nothing", () => {
  const entries = [{ id: "team-x/b" }, { id: "alice/a" }, { id: "team-x/c" }, { id: "bob/d" }];
  const hints = L.groups(entries, ["team-x", "alice", "carol"]).map((g) => [g.label, g.hint]);
  assert.deepEqual(hints, [["Yours", "in alice, team-x"], ["Public", ""]]);   // carol holds nothing: not named
});

const TAGGED = [
  { id: "hydrowf/a", tags: ["nextgen", "calibration"] }, { id: "hydrowf/b", tags: ["nextgen"] },
  { id: "alice/c", tags: ["my-basin", "calibration"] }, { id: "bob/d", tags: ["my-basin", "snow"] }, { id: "bob/e" },
];

test("tags: official ones first (carried by a platform entry), then by how many carry them, then by name", () => {
  assert.deepEqual(L.tagChoices(TAGGED), [
    { tag: "calibration", official: true, count: 2 }, { tag: "nextgen", official: true, count: 2 },
    { tag: "my-basin", official: false, count: 2 }, { tag: "snow", official: false, count: 1 }]);
  assert.deepEqual(L.tagChoices([{ id: "a/x", tags: ["t", "t"] }]), [{ tag: "t", official: false, count: 1 }]);
});

test("typing offers the tags holding the last word, ones starting with it first, never one already picked", () => {
  const offered = (query, picked = [], limit) => L.tagSuggestions(L.tagChoices(TAGGED), query, picked, limit).map((c) => c.tag);
  assert.deepEqual(offered("ba"), ["my-basin"]);                                  // inside a tag counts too
  assert.deepEqual(offered("run CAL"), ["calibration"]);                          // the last word only, any case
  assert.deepEqual(offered("n"), ["nextgen", "calibration", "my-basin", "snow"]);  // starting with n first, then choices' order
  assert.deepEqual(offered("n", ["nextgen"]), ["calibration", "my-basin", "snow"]);
  assert.deepEqual(offered("n", new Set(["snow"]), 2), ["nextgen", "calibration"]);
  assert.deepEqual(offered(""), []);
  assert.deepEqual(offered("nextgen "), []);                                      // a space ends the word: nothing typed yet
  const many = Array.from({ length: 10 }, (_, i) => ({ tag: `t${i}`, official: false, count: 1 }));
  assert.equal(L.tagSuggestions(many, "t").length, 8);                            // eight at most by default
});

test("a picked suggestion takes the place of the word typed for it", () => {
  assert.equal(L.withoutLastWord("nextg"), "");
  assert.equal(L.withoutLastWord("run cal"), "run ");
  assert.equal(L.withoutLastWord("run "), "run ");
});

test("picked tags narrow to entries carrying every one of them; a search finds a tag as a word too", () => {
  const hits = (q, picked) => TAGGED.filter((e) => L.matches(e, q, picked)).map((e) => e.id);
  assert.deepEqual(hits("", ["calibration"]), ["hydrowf/a", "alice/c"]);
  assert.deepEqual(hits("", ["calibration", "nextgen"]), ["hydrowf/a"]);            // AND, not OR
  assert.deepEqual(hits("snow", []), ["bob/d"]);
  assert.deepEqual(hits("", []), TAGGED.map((e) => e.id));
  const pipeline = { kind: "pipeline", id: "hydrowf/sim", title: "Simulation", steps: [], inputs: [], outputs: {}, tags: ["nextgen"] };
  assert.ok(L.matches(pipeline, "sim", ["nextgen"]));                               // outputs is a map, not ports
});

test("a tool fits the selected step when it could feed an open input or read an output", () => {
  const d = withRun();
  const fits = (id) => L.toolFits(d, TOOLS, "ngiab-run", tool(id));
  assert.equal(fits("hydrowf/ngiab-preprocess"), true);      // feeds ngen_run
  assert.equal(fits("alice/zz-run-reader"), true);          // reads its ngen_run
  assert.equal(fits("ciroh-byu/teehr-metrics"), false);     // neither
  assert.equal(L.toolFits(d, TOOLS, "no-such-step", tool("hydrowf/ngiab-run")), false);
});

test("fitLink is the link a fitting tool makes: before the step it feeds, after the one it reads, in a format that fits", () => {
  const joined = (d, stepName, id, data = []) => {           // as the page applies it
    const t = tool(id);
    const join = L.fitLink(d, TOOLS, stepName, t, data);
    let next = P.addStep(d, t).draft;
    if (join.format) next = P.setFormat(next, join.from.step, join.from.output, join.format);
    return { join, next: P.link(next, TOOLS, join.from, join.to, data) };
  };
  const feeds = joined(withRun(), "ngiab-run", "hydrowf/ngiab-preprocess");
  assert.deepEqual(feeds.join, { side: "before", from: { step: "ngiab-preprocess", output: "ngen_run" },
                                 to: { step: "ngiab-run", port: "ngen_run" }, format: null });
  assert.deepEqual(feeds.next.steps.find((s) => s.name === "ngiab-run").inputs.ngen_run, { step: "ngiab-preprocess", output: "ngen_run" });
  const reads = joined(withRun(), "ngiab-run", "alice/zz-run-reader");
  assert.equal(reads.join.side, "after");
  assert.deepEqual(reads.join.from, { step: "ngiab-run", output: "ngen_run" });
  const metrics = P.addStep(P.emptyDraft(), tool("ciroh-byu/teehr-metrics")).draft;
  assert.equal(joined(metrics, "teehr-metrics", "hydrowf/ngiab-to-cng", DATA).join.format, "teehr-timeseries");   // its 2nd
  assert.equal(L.fitLink(withRun(), TOOLS, "ngiab-run", tool("ciroh-byu/teehr-metrics")), null);
});

test("a tool fits through any format its output offers, not only the first", () => {
  const d = P.addStep(P.emptyDraft(), tool("ciroh-byu/teehr-metrics")).draft;
  assert.equal(L.toolFits(d, TOOLS, "teehr-metrics", tool("hydrowf/ngiab-to-cng"), DATA), true);   // its 2nd format
  assert.equal(L.toolFits(d, TOOLS, "teehr-metrics", tool("hydrowf/ngiab-run"), DATA), false);
});

test("an input already fed is not open: only the reading side still fits", () => {
  let d = P.addStep(withRun(), tool("hydrowf/ngiab-preprocess")).draft;
  d = P.link(d, TOOLS, { step: "ngiab-preprocess", output: "ngen_run" }, { step: "ngiab-run", port: "ngen_run" });
  assert.deepEqual(L.openInputs(d, TOOLS, "ngiab-run").ports, []);
  assert.equal(L.toolFits(d, TOOLS, "ngiab-run", tool("hydrowf/ngiab-preprocess")), false);
  assert.equal(L.toolFits(d, TOOLS, "ngiab-run", tool("alice/zz-run-reader")), true);
});

test("data fits an open input it could fill, named with that input", () => {
  const d = P.addStep(P.emptyDraft(), tool("hydrowf/ngiab-preprocess")).draft;
  const fits = L.dataFits(d, TOOLS, "ngiab-preprocess", DATA);
  assert.deepEqual([...fits.keys()], ["hydrowf/hf-conus@2.2.0"]);
  assert.equal(fits.get("hydrowf/hf-conus@2.2.0").name, "hydrofabric");
  assert.equal(L.dataFits(d, TOOLS, null, DATA).size, 0);                           // nothing selected
});

test("a drop places a tool, or anything off a step, at the drop point; data on a step feeds the input it fits", () => {
  const d = P.addStep(P.emptyDraft(), tool("hydrowf/ngiab-preprocess")).draft;
  const hf = DATA.find((e) => e.id === "hydrowf/hf-conus"), other = { kind: "data", id: "bob/x", version: "1.0.0", type: { id: "nothing-reads-it" } };
  assert.deepEqual(L.dropPlan("tools", tool("hydrowf/ngiab-run"), d, TOOLS, "ngiab-preprocess", DATA), { place: true });   // no link made
  assert.deepEqual(L.dropPlan("data", hf, d, TOOLS, null, DATA), { place: true });                                       // empty canvas
  assert.equal(L.dropPlan("data", hf, d, TOOLS, "ngiab-preprocess", DATA).feed.name, "hydrofabric");
  assert.equal(L.dropPlan("configs", hf, d, TOOLS, "ngiab-preprocess", DATA).feed.name, "hydrofabric");                // a config: data's rules
  assert.deepEqual(L.dropPlan("data", other, d, TOOLS, "ngiab-preprocess", [...DATA, other]),
                   { place: true, why: "bob/x@1.0.0 fits no open input of ngiab-preprocess" });
});

test("a row is called by the name in its id; the whole id when another namespace has that name too", () => {
  const peers = [{ id: "hydrowf/ngiab-subset" }, { id: "hydrowf/teehr-evaluate" }, { id: "studio-a/teehr-evaluate" },
                 { id: "hydrowf/ngiab-run" }, { id: "hydrowf/ngiab-run" }];   // two versions of one entry: no clash
  assert.equal(L.rowName(peers[0], peers), "ngiab-subset");
  assert.equal(L.rowName(peers[1], peers), "hydrowf/teehr-evaluate");
  assert.equal(L.rowName(peers[2], peers), "studio-a/teehr-evaluate");
  assert.equal(L.rowName(peers[3], peers), "ngiab-run");
  assert.equal(L.rowName({ id: "alice/sixmile" }, []), "sixmile");
});

test("the steps using a tool, whatever its version", () => {
  let d = withRun();
  d = P.addStep(d, { ...tool("hydrowf/ngiab-run"), version: "2.0.0" }).draft;
  assert.deepEqual(L.stepsUsing(d, "hydrowf/ngiab-run"), ["ngiab-run", "ngiab-run-2"]);
  assert.deepEqual(L.stepsUsing(d, "alice/zz-run-reader"), []);
});

test("with a step selected, a config fits its open config input when the input lists the config's schema version", () => {
  const schemas = [{ id: "hydrowf/ngen-realization", version: "2.0.0" }];
  const runner = { id: "hydrowf/runner", version: "1.0.0", inputs: [{ name: "realization", type: "config", schemas }], outputs: [] };
  const tools = { [P.key(runner)]: runner };
  const configs = [{ kind: "config", id: "alice/lstm", version: "0.2.0", type: schemas[0] },
                   { kind: "config", id: "alice/old", version: "0.1.0", type: { id: "hydrowf/ngen-realization", version: "1.0.0" } }];
  const d = P.addStep(P.emptyDraft(), runner).draft;
  assert.deepEqual([...L.dataFits(d, tools, "runner", configs).keys()], ["alice/lstm@0.2.0"]);
  const fed = P.feedData(d, tools, "alice/lstm@0.2.0", { step: "runner", port: "realization" }, configs);
  assert.equal(L.dataFits(fed, tools, "runner", configs).size, 0);                  // fed: no longer open
  assert.ok(L.matches(configs[0], "ngen-realization"));                               // found by the schema it follows
});

test("the entry on show keeps its version across a redraw, moves to the newest when that one is gone, and is none when the entry is", () => {
  const entries = [{ id: "a/x", version: "1.9.0" }, { id: "b/y", version: "1.0.0" }, { id: "a/x", version: "1.10.0" }, { id: "a/x", version: "1.0.0" }];
  const shown = (id, version) => { const { versions, picked } = L.entryOnShow(entries, id, version); return [versions.map((v) => v.version), picked?.version]; };
  assert.deepEqual(shown("a/x", "1.9.0"), [["1.10.0", "1.9.0", "1.0.0"], "1.9.0"]);   // newest first, by version order
  assert.deepEqual(shown("a/x", "2.0.0"), [["1.10.0", "1.9.0", "1.0.0"], "1.10.0"]);  // removed: the newest left
  assert.deepEqual(shown("c/z", "1.0.0"), [[], undefined]);                            // gone
});

test("a port's line: type, what it carries, list, optional and default", () => {
  assert.equal(L.portLine({ name: "g", type: "file", data: "hydrowf/hydrofabric", optional: true }), "file · hydrowf/hydrofabric · optional");
  assert.equal(L.portLine({ name: "o", type: "file", formats: ["a/gpkg", "a/parquet"] }), "file · formats a/gpkg, a/parquet");
  assert.equal(L.portLine({ name: "c", type: "config", schemas: [{ id: "a/s", version: "1.0.0" }] }), "config · a/s@1.0.0");
  assert.equal(L.portLine({ name: "m", type: "enum", symbols: ["a", "b"], many: true, default: ["a"] }), "list of enum · one of a, b · default a");
  assert.equal(L.portLine({ name: "f", type: "boolean", default: false }), "boolean · default false");
  assert.equal(L.portLine({ name: "s", type: "string" }), "string");
  assert.equal(L.portLine({ name: "s", type: "string", many: true, default: "" }), 'list of string · default ""');
  assert.equal(L.portLine({ name: "c", type: "config", schemas: [{ id: "a/s", version: "1.0.0" }, { id: "a/s", version: "2.0.0" }] }),
    "config · a/s@1.0.0, a/s@2.0.0");
  assert.equal(L.portLine({ name: "o", type: "file", data: "a/x", formats: ["a/y", "a/z"] }), "file · formats a/y, a/z");   // formats win
});

test("Edit details sends only the labels that changed, with the values the form opened with; nothing changed is null", () => {
  const opened = { title: "Basn", description: "A basin ", tags: ["basin"] };
  assert.deepEqual(L.labelEdit(opened, { title: "Basin", description: "A basin", tags: ["basin"] }),
                   { set: { title: "Basin" }, was: { title: "Basn" } });          // the description's space isn't a change
  assert.deepEqual(L.labelEdit(opened, { title: "Basn", description: "A basin", tags: ["basin", "nextgen"] }),
                   { set: { tags: ["basin", "nextgen"] }, was: { tags: ["basin"] } });
  assert.deepEqual(L.labelEdit(opened, { title: "Basn", description: "", tags: [] }),
                   { set: { description: "", tags: [] }, was: { description: "A basin ", tags: ["basin"] } });
  assert.equal(L.labelEdit(opened, { title: " Basn", description: "A basin", tags: ["basin"] }), null);
  assert.equal(L.labelEdit({ ...opened, description: "two\r\nlines" }, { ...opened, description: "two\nlines" }), null);   // a textarea's \n
  assert.deepEqual(L.labelEdit({ ...opened, title: null }, { ...opened, title: "Basin" }),
                   { set: { title: "Basin" }, was: { title: null } });                  // stored without one: null, as the registry reads it
});
