import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldText, fieldValue, nextVersion, schemaFields, withField } from "../src/configs.js";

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
  assert.deepEqual(fieldValue(field("outputs"), " \n"), { value: [], problem: "required" });   // an emptied required list                       // an emptied optional list: left out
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
