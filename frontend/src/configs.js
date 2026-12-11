// A config's form, from its schema (hydrowf-core design configs.md): the schema's simple top-level properties
// become fields, everything else is edited as JSON or YAML. Pure: main.js draws the panel. The registry checks
// the whole value against the schema when the config is published; the form only types what it shows.

const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;   // not Number()'s 0x10, 0b1, Infinity
const SCALAR = { string: "string", integer: "int", number: "float", boolean: "boolean" };
const COMPOSED = ["$ref", "oneOf", "anyOf", "allOf", "not", "if", "const"];   // what a plain field can't show

/** A property's field kind: {type, symbols?}, or null when it isn't one value a field can hold. */
function scalarOf(prop) {
  if (typeof prop !== "object" || prop === null || COMPOSED.some((k) => k in prop)) return null;
  if (Array.isArray(prop.enum)) {
    return prop.enum.length && prop.enum.every((s) => typeof s === "string") ? { type: "enum", symbols: prop.enum } : null;
  }
  return SCALAR[prop.type] ? { type: SCALAR[prop.type] } : null;
}

/** The schema's top-level properties as form fields, in the schema's order: {fields: [{name, title, description,
 *  type: string|int|float|boolean|enum, symbols?, many, required}], rest: [names edited as JSON/YAML only]}. */
export function schemaFields(schema) {
  const props = schema?.type === "object" || schema?.properties ? schema.properties ?? {} : {};
  const required = new Set(Array.isArray(schema?.required) ? schema.required : []);
  const fields = [];
  const rest = [];
  for (const [name, prop] of Object.entries(props)) {
    const many = prop?.type === "array" && !COMPOSED.some((k) => k in prop);
    const kind = many ? scalarOf(prop.items) : scalarOf(prop);
    if (!kind || (many && kind.type === "boolean")) { rest.push(name); continue; }   // a list of booleans: as JSON
    fields.push({ name, title: prop.title ?? "", description: prop.description ?? "", ...kind, many, required: required.has(name) });
  }
  return { fields, rest };
}

/** What a field's control shows for `value`: a list one item per line. */
export function fieldText(field, value) {
  if (value === undefined || value === null) return "";
  return field.many && Array.isArray(value) ? value.join("\n") : String(value);
}

/** One item typed into a field, as the schema types it: {value} or {value, problem}. */
function item(field, text) {
  if (field.type === "int") {
    return /^-?\d+$/.test(text) && Number.isSafeInteger(Number(text)) ? { value: Number(text) }
      : { value: text, problem: "a whole number that isn't too big" };
  }
  if (field.type === "float") {
    return JSON_NUMBER.test(text) && Number.isFinite(Number(text)) ? { value: Number(text) } : { value: text, problem: "a number" };
  }
  if (field.type === "enum" && !field.symbols.includes(text)) return { value: text, problem: `one of ${field.symbols.join(", ")}` };
  return { value: text };
}

/** What a field holds once `raw` is typed (a checkbox's true/false, or the control's text): {value}, {value,
 *  problem}, or {} for an empty optional field, which leaves its key out. */
export function fieldValue(field, raw) {
  if (field.type === "boolean" && !field.many) return { value: raw === true };
  const text = String(raw ?? "");
  const items = field.many ? text.split("\n").map((t) => t.trim()).filter(Boolean) : [text.trim()];
  if (!items.length || items[0] === "") {                   // emptied: an optional key is left out
    return field.required ? { value: field.many ? [] : "", problem: "required" } : {};
  }
  const parsed = items.map((t) => item(field, t));
  const problem = parsed.find((p) => p.problem)?.problem;
  const value = field.many ? parsed.map((p) => p.value) : parsed[0].value;
  return problem ? { value, problem: field.many ? `each line is ${problem}` : problem } : { value };
}

/** `value` with `name` set to what fieldValue gave (a new object): {} removes the key. */
export function withField(value, name, parsed) {
  const { [name]: _old, ...others } = value;
  return "value" in parsed ? { ...value, [name]: parsed.value } : others;
}

/** The version after `version`: the next patch (0.2.0 -> 0.2.1); "0.1.0" for anything that isn't x.y.z. */
export function nextVersion(version) {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? "");
  return parts ? `${parts[1]}.${parts[2]}.${Number(parts[3]) + 1}` : "0.1.0";
}
