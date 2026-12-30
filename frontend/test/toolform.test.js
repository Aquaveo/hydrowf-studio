import { test } from "node:test";
import assert from "node:assert/strict";
import { RUNTIME_NAMES, SUMMARY_NAMES, chipMeanings, summaryLine, portText, labelJson, moreSettings, newPort, portFields, toolProblems, typesFor, unreadable, withPortField, withSetting,
  withType, words, wordsText } from "../src/toolform.js";

const at = (problems) => problems.map((p) => p.at);

test("each type takes its own fields; outputs no default, list or pattern; only outputs several formats", () => {
  assert.deepEqual(portFields("inputs", "file"), ["data", "pattern", "path"]);
  assert.deepEqual(portFields("outputs", "file"), ["data", "formats", "path"]);
  assert.deepEqual(portFields("inputs", "enum"), ["symbols", "default", "many"]);
  assert.deepEqual(portFields("outputs", "string"), []);
  assert.deepEqual(portFields("inputs", "config"), ["schemas", "file_format", "path"]);
  assert.ok(!typesFor("outputs").includes("config") && typesFor("inputs").includes("config"));
});

test("changing the type drops what the new type doesn't take, and the old type's default", () => {
  const port = { name: "basin", type: "string", default: "01073000", many: true, optional: true, description: "d" };
  assert.deepEqual(withType(port, "int", "inputs"), { name: "basin", type: "int", many: true, optional: true, description: "d" });
  assert.deepEqual(withType({ name: "g", type: "file", data: "hydrowf/gpkg", path: "in.gpkg" }, "dataset", "inputs"),
    { name: "g", type: "dataset", data: "hydrowf/gpkg" });
  assert.deepEqual(withType({ name: "g", type: "file", data: "a/b" }, "config", "inputs"), { name: "g", type: "config" });
});

test("a type change drops the pattern too, and outputs drop what outputs don't take", () => {
  assert.deepEqual(withType({ name: "s", type: "string", pattern: "a+" }, "file", "inputs"), { name: "s", type: "file" });
  assert.deepEqual(withType({ name: "o", type: "file", formats: ["a/b", "a/c"], path: "o" }, "dataset", "outputs"),
    { name: "o", type: "dataset" });
  assert.deepEqual(withType({ name: "o", type: "file", formats: ["a/b", "a/c"], path: "o" }, "directory", "outputs"),
    { name: "o", type: "directory", formats: ["a/b", "a/c"], path: "o" });
});

test("turning list on or off re-reads the default in its new shape", () => {
  assert.deepEqual(withPortField({ name: "n", type: "int", default: 5 }, "many", true), { name: "n", type: "int", many: true, default: [5] });
  assert.deepEqual(withPortField({ name: "n", type: "int", many: true, default: [5] }, "many", false), { name: "n", type: "int", default: 5 });
  assert.deepEqual(withPortField({ name: "e", type: "enum", many: true }, "default", "a b").default, ["a", "b"]);   // no symbols yet
  assert.deepEqual(withPortField({ name: "e", type: "enum", default: "a" }, "many", true).default, ["a"]);
});

test("a new port takes the first free name", () => {
  assert.deepEqual(newPort("inputs", [{ name: "input1" }]), { name: "input2", type: "string" });
  assert.deepEqual(newPort("outputs", []), { name: "output1", type: "file" });
});

test("command and args: words split at spaces and lines, quoted when they hold spaces, and shown the same way", () => {
  assert.deepEqual(words("--in {gpkg}  --out {clipped}"), ["--in", "{gpkg}", "--out", "{clipped}"]);
  assert.deepEqual(words('--title "my basin"\n--empty ""\n'), ["--title", "my basin", "--empty", ""]);
  assert.deepEqual(words("  "), []);
  assert.deepEqual(words('--title "my basin'), ["--title", "my basin"]);                   // an open quote runs to the end
  assert.deepEqual(words('--name="a b" x'), ["--name=a b", "x"]);
  assert.equal(wordsText(["--title", "my basin", ""]), '--title "my basin" ""');
  assert.deepEqual(words(wordsText(["a b", "c"])), ["a b", "c"]);
  assert.equal(wordsText(['say "hi"']), null);
  assert.equal(wordsText(["a", { when: "x", args: ["b"] }]), null);
});

test("fields read and write the contract: several datatypes are formats, a schema is id@version, empty takes the key out", () => {
  let port = { name: "out", type: "file" };
  port = withPortField(port, "data", "a/gpkg, a/parquet");
  assert.deepEqual(port.formats, ["a/gpkg", "a/parquet"]);
  assert.equal(portText(port, "data"), "a/gpkg, a/parquet");
  port = withPortField(port, "data", "a/gpkg");
  assert.deepEqual([port.data, port.formats], ["a/gpkg", undefined]);
  port = withPortField(port, "data", "");
  assert.ok(!("data" in port) && !("formats" in port));
  const config = withPortField({ name: "c", type: "config" }, "schemas", "hydrowf/model@1.0.0 hydrowf/model");
  assert.deepEqual(config.schemas, [{ id: "hydrowf/model", version: "1.0.0" }, { id: "hydrowf/model", version: "" }]);
  assert.equal(portText(config, "schemas"), "hydrowf/model@1.0.0, hydrowf/model");
  assert.deepEqual(withPortField({ name: "n", type: "int" }, "default", "4").default, 4);
  assert.deepEqual(withPortField({ name: "n", type: "int", many: true }, "default", "1, 2").default, [1, 2]);
  assert.equal(portText({ default: [1, 2] }, "default"), "1 2");
  assert.ok(!("optional" in withPortField({ name: "n", type: "int", optional: true }, "optional", false)));
  assert.ok(!("path" in withPortField({ name: "n", type: "file", path: "x" }, "path", "  ")));
});

test("a setting at Tool's default leaves the contract; running on nothing stays (core takes it)", () => {
  assert.deepEqual(withSetting({ cpu: 2 }, "cpu", 1), {});
  assert.deepEqual(withSetting({}, "runs_on", ["argo", "hpc"]), {});
  assert.deepEqual(withSetting({}, "runs_on", []), { runs_on: [] });
  assert.deepEqual(withSetting({ command: ["/x"] }, "command", []), {});
  assert.deepEqual(withSetting({}, "ram_mb", 256), { ram_mb: 256 });
});

test("what the form can't read sends the author to the JSON / YAML view", () => {
  assert.deepEqual(unreadable({ command: ["/x"], inputs: [{ name: "a", type: "string" }], env: { A: "1" }, title: "t" }), []);
  assert.deepEqual(unreadable([1]), ["the contract isn't an object of settings"]);
  assert.deepEqual(unreadable({ comand: ["/x"] }), ['"comand" isn\'t a tool setting']);
  assert.deepEqual(unreadable({ command: "/x run" }), ["command isn't a list of words"]);
  assert.deepEqual(unreadable({ inputs: { a: 1 } }), ["inputs isn't a list of ports"]);
  assert.deepEqual(unreadable({ outputs: [{ name: "o", type: "table", colour: 1 }] }),
    ['output o: "colour" isn\'t a port setting', 'output o: "table" isn\'t a port type']);
  const shapes = [
    [{ inputs: [{ name: "e", type: "enum", symbols: "a,b" }] }, /symbols isn't a list/],
    [{ inputs: [{ name: "e", type: "enum", symbols: ["a b"] }] }, /without spaces or commas/],
    [{ inputs: [{ name: "c", type: "config", schemas: { id: "a/s", version: "1.0.0" } }] }, /schemas isn't a list/],
    [{ outputs: [{ name: "o", type: "file", formats: "a/b" }] }, /formats isn't a list/],
    [{ inputs: [{ name: "f", type: "file", data: ["a/b"] }] }, /data isn't text/],
    [{ inputs: [{ name: "s", type: "string", optional: "yes" }] }, /optional isn't true or false/],
    [{ inputs: [{ name: "s", type: "string", many: true, default: ["a b"] }] }, /space or comma/],
    [{ runs_on: "argo" }, /runs_on isn't a list/],
    [{ cpu: "2" }, /cpu isn't a number/],
  ];
  for (const [contract, problem] of shapes) assert.match(unreadable(contract).join("; "), problem, JSON.stringify(contract));
});

test("the settings the form doesn't show are counted", () => {
  const contract = { workdir: "/io", env: { A: "1" }, args: ["a", { when: "x", args: ["--x"] }], inputs: [{ name: "x", type: "string", pattern: "a+" }] };
  assert.deepEqual(moreSettings(contract), ["workdir", "env", "args added when an input is set", "x's pattern"]);
  const misplaced = { inputs: [{ name: "f", type: "file", data: "a/b", many: true }], outputs: [{ name: "o", type: "string", default: "x" }] };
  assert.deepEqual(moreSettings(misplaced), ["f's many", "o's default"]);
});

test("problems as you type: names, datatypes, paths, schemas, symbols, defaults, args", () => {
  const contract = {
    command: ["/clip", "{gpkg}"],
    args: ["--in", "{gpkg}", "--basin", "{basin}", "--n", "{cpu}", "--fmt", "{out_format}"],
    inputs: [
      { name: "gpkg", type: "file" },                                          // no datatype
      { name: "gpkg", type: "string" },                                        // twice
      { name: "Bad", type: "string" },
      { name: "run", type: "string" },                                         // the runtime's
      { name: "out_format", type: "string" },                                  // output out's format
      { name: "c", type: "config", schemas: [{ id: "a/s", version: "" }] },
      { name: "e", type: "enum" },
      { name: "n", type: "int", default: "x" },
    ],
    outputs: [{ name: "out", type: "file", formats: ["a/gpkg", "a/parquet"] }],   // no path
    runs_on: [],                                                               // core takes it
  };
  assert.deepEqual(at(toolProblems(contract)), ["inputs.0.data", "inputs.1.name", "inputs.2.name", "inputs.3.name",
    "inputs.4.name", "inputs.5.schemas", "inputs.6.symbols", "inputs.7.default", "outputs.0.path", "args", "command"]);
  assert.match(toolProblems(contract).find((p) => p.at === "args").text, /\{basin\} is not an input/);
  assert.ok(toolProblems(contract).every((p) => !p.warn));
});

test("what core accepts isn't a problem: runtime names, a group's words, a format told in args or env", () => {
  const contract = {
    args: ["--dir", "{workdir}", "--n", "{cpu}", { when: "flag", args: ["--flag", "{flag}"] }],
    env: { FORMAT: "{out_format}" },
    inputs: [{ name: "flag", type: "boolean", optional: true }],
    outputs: [{ name: "out", type: "file", formats: ["a/gpkg", "a/parquet"], path: "out" }],
  };
  assert.deepEqual(toolProblems(contract), []);
  const untold = { ...contract, env: {} };
  assert.match(toolProblems(untold)[0].text, /put \{out_format\} in args/);
});

test("a format told only in a group is not told", () => {
  const contract = { args: [{ when: "x", args: ["{out_format}"] }], inputs: [{ name: "x", type: "boolean" }],
    outputs: [{ name: "out", type: "file", formats: ["a/b", "a/c"], path: "o" }] };
  assert.deepEqual(at(toolProblems(contract)), ["args"]);
});

test("a picked datatype or schema the user can't see is said", () => {
  const known = { datatypes: new Set(["a/gpkg"]), schemas: new Set(["a/s@1.0.0"]) };
  const contract = { inputs: [{ name: "g", type: "file", data: "a/nope" }, { name: "c", type: "config", schemas: [{ id: "a/s", version: "2.0.0" }] }] };
  assert.deepEqual(toolProblems(contract, known).map((p) => [p.text, p.warn]),
    [["input g: a/nope isn't a datatype you can see", true], ["input c: a/s@2.0.0 isn't a schema version you can see", true]]);
  const patterned = { inputs: [{ name: "s", type: "string", pattern: "\\p{L}+", default: "abc" }] };   // Rust reads it; JS doesn't
  assert.deepEqual(toolProblems(patterned).map((p) => p.warn), [true]);
  assert.deepEqual(toolProblems({ inputs: [{ name: "g", type: "file", data: "a/gpkg" }] }, known), []);
});

test("the form's fields write back what they show, and leave what they don't show alone", () => {
  const contract = { workdir: "/io", env: { A: "1" }, inputs: [{ name: "g", type: "file", data: "a/b", pattern: ".+\\.gpkg", path: "in/g" },
    { name: "e", type: "enum", symbols: ["x", "y"], default: "y", many: false }],
    outputs: [{ name: "o", type: "file", formats: ["a/b", "a/c"], path: "out" }] };
  const again = (port, side) => portFields(side, port.type).filter((f) => f !== "formats" && f !== "pattern" && f !== "many")
    .reduce((p, f) => withPortField(p, f, portText(p, f)), port);
  const inputs = contract.inputs.map((p) => again(p, "inputs"));
  assert.deepEqual(inputs, [contract.inputs[0], { name: "e", type: "enum", symbols: ["x", "y"], default: "y", many: false }]);
  assert.deepEqual(contract.outputs.map((p) => again(p, "outputs")), contract.outputs);
  assert.deepEqual(JSON.parse(labelJson(contract)), contract);                 // Copy as label reads back the same
});

test("Copy as label: one line of the contract and the About fields given, never what the studio sets", () => {
  assert.equal(labelJson({ command: ["/x"], image: "i", id: "a/b" }, { title: "T", description: "", tags: [] }),
    '{"command":["/x"],"title":"T"}');
});

test("the summary line: what a tool takes and gives, then its cpu and memory, the defaults when unset", () => {
  const port = (name) => ({ name, type: "string" });
  assert.equal(summaryLine({ inputs: [port("gpkg"), port("basin_id")], outputs: [port("clipped")], cpu: 2, ram_mb: 4096 }),
    "takes gpkg, basin_id → gives clipped · cpu 2 · 4096 MB");
  assert.equal(summaryLine({}), "takes nothing → gives nothing · cpu 1 · 1024 MB");
  assert.equal(summaryLine({ inputs: "x" }), "takes nothing → gives nothing · cpu 1 · 1024 MB");   // typed JSON that isn't a list
  const many = Array.from({ length: SUMMARY_NAMES + 2 }, (_, i) => port(`in${i}`));
  assert.equal(summaryLine({ inputs: [...many, { type: "int" }] }),
    "takes in0, in1, in2, in3 and 2 more → gives nothing · cpu 1 · 1024 MB");   // an unnamed port isn't counted
});

test("a label written in full, its unset keys null or empty, holds no more settings than its set ones", () => {
  const full = { command: ["run"], workdir: "/work", env: {}, files: {}, network: false, memoizable: false,   // Tool.model_dump()'s shape
    inputs: [{ name: "run", type: "directory", data: "x/y", path: "run", schemas: [], file_format: null, formats: [], symbols: [],
      pattern: null, default: null, default_from: null, many: false, optional: false, description: "" }],
    outputs: [{ name: "out", type: "directory", data: "x/y", path: "out", formats: [], pattern: null, schemas: [], many: false }] };
  assert.deepEqual(moreSettings(full), []);                                          // /work is Tool's workdir
  assert.deepEqual(moreSettings({ ...full, workdir: "/io" }), ["workdir"]);
  assert.deepEqual(moreSettings({ ...full, inputs: [{ ...full.inputs[0], many: true }] }), ["run's many"]);   // set: said
  assert.deepEqual(moreSettings({ ...full, inputs: [{ ...full.inputs[0], pattern: "" }] }), ["run's pattern"]);   // "" matches only ""
  assert.deepEqual(moreSettings({ ...full, workdir: null, env: { A: "1" } }), ["workdir", "env"]);   // null is no workdir: core refuses it
});

test("each args chip says what it puts in: inputs, outputs with formats, then every runtime name", () => {
  assert.deepEqual(Object.keys(chipMeanings({})), RUNTIME_NAMES);
  assert.ok(Object.values(chipMeanings({})).every((m) => m !== "filled by the runtime"));   // a name core adds needs its meaning
  const contract = { workdir: "/io", inputs: [{ name: "gpkg", type: "file" }, { type: "int" }],
    outputs: [{ name: "out", type: "file", formats: ["a/netcdf", "a/csv"] }, { name: "log", type: "file" }] };
  const meanings = chipMeanings(contract);
  assert.deepEqual(Object.keys(meanings), ["gpkg", "out_format", ...RUNTIME_NAMES]);   // unnamed input and one-format output: none
  assert.equal(meanings.gpkg, "the value of the input gpkg");
  assert.match(meanings.out_format, /datatype the step picks for the output out/);
  assert.equal(meanings.workdir, "the working folder (/io)");
  assert.equal(chipMeanings({ workdir: { odd: 1 } }).workdir, "the working folder (/work)");   // only a text workdir is shown
});
