import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldText, fieldValue, newRow, nextVersion, schemaFields, tableHolds, tableValue, withCell, withField } from "../src/configs.js";

const SCHEMA = {
  type: "object", required: ["name", "steps", "outputs"],
  properties: {
    name: { type: "string", title: "Name" },
    steps: { type: "integer" },
    dt: { type: "number", description: "seconds" },
    verbose: { type: "boolean" },
    engine: { enum: ["cfe", "lstm"] },
    modules: { type: "array", items: { enum: ["cfe", "lstm", "noah"] } },
    weights: { type: "array", items: { type: "number" } },
    outputs: { type: "array", items: { type: "string" } },
    global: { type: "object", properties: {} },                   // nested: JSON/YAML only
    either: { oneOf: [{ type: "string" }, { type: "integer" }] },
    codes: { enum: [1, 2] },                                       // not strings: a select can't type them back
    flags: { type: "array", items: { type: "boolean" } },
    ref: { $ref: "#/$defs/x" },
  },
};

test("a schema's simple top-level properties become fields, in order; the rest is edited as JSON or YAML", () => {
  const { fields, rest } = schemaFields(SCHEMA);
  assert.deepEqual(fields.map((f) => [f.name, f.type, f.many, f.required]), [
    ["name", "string", false, true], ["steps", "int", false, true], ["dt", "float", false, false],
    ["verbose", "boolean", false, false], ["engine", "enum", false, false], ["modules", "enum", true, false],
    ["weights", "float", true, false], ["outputs", "string", true, true]]);
  assert.deepEqual(rest, ["global", "either", "codes", "flags", "ref"]);
  assert.deepEqual(fields[4].symbols, ["cfe", "lstm"]);
  assert.equal(fields[2].description, "seconds");
  assert.deepEqual(schemaFields({ $ref: "#/$defs/root" }), { fields: [], rest: [] });   // no properties: all as text
});

test("what is typed becomes the schema's type, or a problem; an empty optional field leaves its key out", () => {
  const field = (name) => schemaFields(SCHEMA).fields.find((f) => f.name === name);
  assert.deepEqual(fieldValue(field("steps"), " 12 "), { value: 12 });
  assert.deepEqual(fieldValue(field("steps"), "1.5"), { value: "1.5", problem: "a whole number that isn't too big" });
  assert.deepEqual(fieldValue(field("dt"), "3600"), { value: 3600 });
  assert.deepEqual(fieldValue(field("dt"), ""), {});
  assert.deepEqual(fieldValue(field("name"), ""), { value: "", problem: "required" });
  assert.deepEqual(fieldValue(field("verbose"), true), { value: true });
  assert.deepEqual(fieldValue(field("modules"), "cfe\n\n lstm \n"), { value: ["cfe", "lstm"] });
  assert.deepEqual(fieldValue(field("modules"), "cfe\nsac"), { value: ["cfe", "sac"], problem: "each line is one of cfe, lstm, noah" });
  assert.deepEqual(fieldValue(field("weights"), ""), {});
  assert.deepEqual(fieldValue(field("outputs"), " \n"), { value: [], problem: "required" });   // an emptied required list
  assert.deepEqual(fieldValue(field("steps"), "12345678901234567890"),
                   { value: "12345678901234567890", problem: "a whole number that isn't too big" });
  assert.deepEqual(fieldValue(field("dt"), "0x10"), { value: "0x10", problem: "a number" });   // JSON numbers only
  assert.deepEqual(fieldValue(field("dt"), "-1.5e3"), { value: -1500 });
  assert.equal(fieldText(field("modules"), ["cfe", "lstm"]), "cfe\nlstm");
  assert.equal(fieldText(field("dt"), undefined), "");
});

test("a field's value replaces its key, keeping the others and their order; {} removes it", () => {
  const value = { name: "a", dt: 300, global: { x: 1 } };
  assert.deepEqual(Object.entries(withField(value, "dt", { value: 60 })), [["name", "a"], ["dt", 60], ["global", { x: 1 }]]);
  assert.deepEqual(withField(value, "dt", {}), { name: "a", global: { x: 1 } });
  assert.deepEqual(value, { name: "a", dt: 300, global: { x: 1 } });              // a new object: the old one stays
});

test("saving suggests the next patch version", () => {
  assert.equal(nextVersion("0.2.0"), "0.2.1");
  assert.equal(nextVersion("1.9.9"), "1.9.10");
  assert.equal(nextVersion("x"), "0.1.0");
});

const MODELS = ["nom", "cfe"];
const CHAIN = {
  type: "object",
  properties: {
    connections: {
      type: "array", description: "what feeds a model's input",
      items: {
        type: "object", required: ["model", "input"],
        properties: { model: { enum: MODELS }, input: { type: "string", pattern: "^[A-Za-z0-9_]+$" },
                      scale: { type: "number" }, on: { type: "boolean" } },
      },
    },
    groups: { type: "array", items: { type: "object", properties: { models: { type: "array", items: { enum: MODELS } } } } },
    pairs: { type: "array", items: { type: "object", properties: { a: { type: "object" } } } },
    either: { type: "array", items: { oneOf: [{ type: "object" }] } },
    empty: { type: "array", items: { type: "object", properties: {} } },
  },
};

test("a list of flat objects is a table with a column per property; a list of nested ones stays JSON/YAML", () => {
  const { fields, rest } = schemaFields(CHAIN);
  assert.deepEqual(fields.map((f) => [f.name, f.type, f.description]), [["connections", "table", "what feeds a model's input"]]);
  assert.deepEqual(fields[0].columns.map((c) => [c.name, c.type, c.required]),
                   [["model", "enum", true], ["input", "string", true], ["scale", "float", false], ["on", "boolean", false]]);
  assert.deepEqual(fields[0].columns[0].symbols, MODELS);
  assert.deepEqual(rest, ["groups", "pairs", "either", "empty"]);
});

test("an edit types only its own cell; the other cells and keys stay as they were", () => {
  const [field] = schemaFields(CHAIN).fields;
  const col = (name) => field.columns.find((c) => c.name === name);
  const rows = [{ model: "cfe", input: " P ", note: "kept" }, { model: "nom", input: "Q", scale: 0.5, on: true }];
  assert.deepEqual(withCell(rows, 1, col("scale"), "2"),
                   [rows[0], { model: "nom", input: "Q", scale: 2, on: true }]);         // row 1 not trimmed, on not added
  assert.deepEqual(withCell(rows, 1, col("scale"), ""), [rows[0], { model: "nom", input: "Q", on: true }]);   // emptied: left out
  assert.deepEqual(withCell(rows, 0, col("on"), false), [{ ...rows[0], on: false }, rows[1]]);
  assert.deepEqual(withCell(rows, 0, col("scale"), "x")[0].scale, "x");                  // kept as typed; tableValue says why
  assert.deepEqual(rows[0], { model: "cfe", input: " P ", note: "kept" });                // a new list: the old one stays
});

test("a table is checked without being rewritten: the first bad or missing cell is the problem", () => {
  const [field] = schemaFields(CHAIN).fields;
  const good = [{ model: "cfe", input: "P", scale: 2 }];                                   // an absent optional boolean: fine
  assert.deepEqual(tableValue(field, good), { value: good });
  assert.equal(tableValue(field, [...good, {}]).problem, "row 2: model is required");
  assert.equal(tableValue(field, [{ model: "sac", input: "P" }]).problem, "row 1: model is one of nom, cfe");
  assert.equal(tableValue(field, [{ model: "cfe", input: "P", scale: "x" }]).problem, "row 1: scale is a number");
  assert.equal(tableValue(field, [{ model: "cfe", input: "" }]).problem, "row 1: input is required");
  assert.deepEqual(tableValue(field, []), {});                                             // an emptied optional table: left out
  assert.deepEqual(tableValue({ ...field, required: true }, []), { value: [], problem: "required" });
  const counted = { columns: [{ name: "n", type: "int", required: true, many: false },
                              { name: "flag", type: "boolean", required: true, many: false }] };
  assert.deepEqual(tableValue(counted, [{ n: 3, flag: false }]), { value: [{ n: 3, flag: false }] });
  assert.equal(tableValue(counted, [{ n: 3 }]).problem, "row 1: flag is required");
  assert.equal(tableValue(counted, [{ n: 3, flag: "true" }]).problem, "row 1: flag is true or false");   // held as text
  assert.deepEqual(newRow(counted), { flag: false });                    // an added row's checkbox holds what it shows
  assert.equal(tableValue(counted, [{ ...newRow(counted), n: 3 }]).problem, undefined);
  assert.deepEqual(newRow(field), {});                                   // its checkbox is optional: left out
  assert.equal(tableValue(counted, [{ n: 1.5, flag: true }]).problem, "row 1: n is a whole number that isn't too big");
});

test("a table shows only rows of plain cells; a nested or null cell leaves it to JSON/YAML", () => {
  const [field] = schemaFields(CHAIN).fields;
  assert.ok(tableHolds(field, undefined) && tableHolds(field, []) && tableHolds(field, [{ model: "cfe", extra: { x: 1 } }]));
  for (const bad of [[{ model: { x: 1 } }], [{ input: ["a"] }], [{ scale: null }], [null], [["cfe"]], "cfe", {}]) {
    assert.equal(tableHolds(field, bad), false, JSON.stringify(bad));
  }
  const untyped = { properties: { rows: { type: "array", items: { properties: { a: { type: "string" } } } } } };
  assert.equal(schemaFields(untyped).fields[0].type, "table");                             // properties without type: an object
});
