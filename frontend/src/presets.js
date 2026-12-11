// A tool's presets: saved values for its value parameters ("my usual to-cng settings"), kept as a config whose
// schema is generated from those parameters. Applying one copies its values into a step as constants: the
// pipeline holds values, as if typed. Pure: main.js draws the step panel's Presets section.
import { byVersion, key, setSource, valueProblem } from "./pipeline.js";
import { nextVersion } from "./configs.js";

const VALUE_TYPES = { string: "string", int: "integer", float: "number", boolean: "boolean" };
const NAME_ROOM = 63 - "-preset".length;                     // an entry name is at most 63 characters

/** The schema of `tool`'s presets: one optional property per value parameter (string, int, float, boolean, enum,
 *  and lists of them), nothing else. Only their names and types: tools with the same value parameters get the same
 *  schema, whatever their descriptions say. Null when the tool has none. */
export function presetSchema(tool) {
  const properties = {};
  for (const port of tool.inputs) {
    const one = port.type === "enum" ? { enum: port.symbols } : VALUE_TYPES[port.type] ? { type: VALUE_TYPES[port.type] } : null;
    if (!one) continue;
    properties[port.name] = port.many ? { type: "array", items: one } : one;
  }
  return Object.keys(properties).length ? { type: "object", additionalProperties: false, properties } : null;
}

/** JSON with object keys sorted: the same text for the same value, whatever order a store kept the keys in. */
const canonical = (v) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

/** The schema entries (of `entries`) whose JSON Schema is exactly `schema`. */
export function sameSchemas(schema, entries) {
  const text = schema && canonical(schema);
  return entries.filter((e) => e.kind === "schema" && text && canonical(e.json_schema) === text);
}

/** The presets `tool` can take: configs following a schema that is the tool's preset schema, any namespace; the
 *  newest version of each (a preset saved again is its next version), by id. */
export function presetChoices(tool, entries) {
  const schemas = new Set(sameSchemas(presetSchema(tool), entries).map(key));
  const newest = new Map();
  for (const e of entries.filter((c) => c.kind === "config" && schemas.has(key(c.type)))) {
    if (!newest.has(e.id) || byVersion(newest.get(e.id), e) < 0) newest.set(e.id, e);
  }
  return [...newest.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The step's values a preset would keep: each value parameter set to a constant. */
export function presetValues(step, tool) {
  const schema = presetSchema(tool);
  return Object.fromEntries(Object.entries(step.inputs)
    .filter(([name, src]) => schema?.properties[name] && src != null && "value" in src)
    .map(([name, src]) => [name, src.value]));
}

/** Why the step's values can't be kept as a preset (one the tool itself refuses), or null. */
export function presetValueProblem(values, tool) {
  for (const [name, value] of Object.entries(values)) {
    const problem = valueProblem(tool.inputs.find((p) => p.name === name), value);
    if (problem) return `${name}: ${problem}`;
  }
  return null;
}

/** The names of `value` that `tool` has: what applying the preset sets. */
export const presetNames = (tool, value) => Object.keys(value).filter((name) => tool.inputs.some((p) => p.name === name));

/** How to save preset `id` for `tool`, from the entries the user can see: {schema} to follow (a visible one with
 *  the tool's preset schema, the preset's own namespace first), or {newSchema: {id, version, visibility}} to
 *  publish first (public when the tool is: it only restates the tool's parameters); and the preset's version. */
export function presetPlan(tool, id, entries) {
  const ns = id.split("/")[0];
  const json = presetSchema(tool);
  const [schema] = sameSchemas(json, entries).sort((a, b) => Number(b.id.startsWith(`${ns}/`)) - Number(a.id.startsWith(`${ns}/`)));
  const versions = entries.filter((e) => e.kind === "config" && e.id === id).sort(byVersion);
  const version = versions.length ? nextVersion(versions.at(-1).version) : "1.0.0";
  if (schema) return { schema, version };
  const schemaId = presetSchemaId(ns, tool);
  const taken = entries.filter((e) => e.kind === "schema" && e.id === schemaId).map((e) => e.version);
  return { newSchema: { id: schemaId, version: nextMajor(taken), visibility: tool.visibility === "public" ? "public" : "owner" },
           version };
}

/** The draft with the preset's values set on step `stepName` as constants; other inputs are left as they are. */
export function applyPreset(draft, stepName, tool, value) {
  let d = draft;
  for (const [name, v] of Object.entries(value)) {
    if (tool.inputs.some((p) => p.name === name)) d = setSource(d, stepName, name, { value: v });
  }
  return d;
}

/** A new preset schema's id in namespace `ns`: <ns>/<tool name>-preset. */
export const presetSchemaId = (ns, tool) => `${ns}/${tool.id.split("/").pop().slice(0, NAME_ROOM).replace(/[.-]+$/, "")}-preset`;

/** The version for a new schema under an id that already has `versions` (with other content): the next major. */
export function nextMajor(versions) {
  const majors = versions.map((v) => Number(v.split(".")[0])).filter(Number.isInteger);
  return majors.length ? `${Math.max(...majors) + 1}.0.0` : "1.0.0";
}
