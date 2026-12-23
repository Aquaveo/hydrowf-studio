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

/** A list item's properties as a table's columns: each one plain value (no lists, nothing nested), else null. */
function columnsOf(items) {
  if (typeof items !== "object" || items === null || COMPOSED.some((k) => k in items)) return null;
  const { fields, rest } = schemaFields(items);
  return fields.length && !rest.length && fields.every((f) => !f.many) ? fields : null;
}

/** The schema's top-level properties as form fields, in the schema's order: {fields: [{name, title, description,
 *  type: string|int|float|boolean|enum|table, symbols?, columns?, many, required}], rest: [names edited as
 *  JSON/YAML only]}. A list of flat objects is a table: one row per item, a column per property. */
export function schemaFields(schema) {
  const props = schema?.type === "object" || schema?.properties ? schema.properties ?? {} : {};
  const required = new Set(Array.isArray(schema?.required) ? schema.required : []);
  const fields = [];
  const rest = [];
  for (const [name, prop] of Object.entries(props)) {
    const many = prop?.type === "array" && !COMPOSED.some((k) => k in prop);
    const columns = many ? columnsOf(prop.items) : null;
    const kind = columns ? { type: "table", columns } : many ? scalarOf(prop.items) : scalarOf(prop);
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

const PLAIN = new Set(["string", "number", "boolean"]);

/** Whether a table can show `value`: absent, or a list of objects whose column cells are each absent or one plain
 *  value. Anything else (a nested cell, null, a row that isn't an object) is left to the JSON / YAML editor. */
export function tableHolds(field, value) {
  return value === undefined || (Array.isArray(value) && value.every((row) => row && typeof row === "object" && !Array.isArray(row)
    && field.columns.every((c) => row[c.name] === undefined || PLAIN.has(typeof row[c.name]))));
}

/** A row added to a table: its required checkboxes start unchecked, as they are shown; the rest is left out. */
export function newRow(field) {
  return Object.fromEntries(field.columns.filter((c) => c.type === "boolean" && c.required).map((c) => [c.name, false]));
}

/** `rows` with row `i`'s `column` set to what was typed there (a new list; the other cells stay as they are). */
export function withCell(rows, i, column, raw) {
  return rows.map((row, j) => (j === i ? withField(row, column.name, fieldValue(column, raw)) : row));
}

/** A table's rows as the field's value, checked but not rewritten: {value}, {value, problem} naming the first bad
 *  or missing cell, or {} for an empty optional table. */
export function tableValue(field, rows) {
  if (!rows.length) return field.required ? { value: [], problem: "required" } : {};
  for (const [i, row] of rows.entries()) {
    for (const column of field.columns) {
      const cell = row[column.name];
      if (cell === undefined && !column.required) continue;
      const { problem } = column.type === "boolean"
        ? (typeof cell === "boolean" ? {} : { problem: cell === undefined ? "required" : "true or false" })
        : fieldValue(column, fieldText(column, cell));
      if (problem) return { value: rows, problem: `row ${i + 1}: ${column.name} is ${problem}` };
    }
  }
  return { value: rows };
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

// ---- the config view's outline (docs/design/config-view.md): a value as rows, each object or list opening in place

export const OUTLINE_ROWS = 200;                           // rows under one key in the outline at first: more on request

const nested = (v) => typeof v === "object" && v !== null;
const entriesOf = (v) => (Array.isArray(v) ? v.map((item, i) => [i, item]) : Object.entries(v));

/** What a row shows for a value: a plain one as it is, an object or list by its size. */
function rowText(v) {
  if (!nested(v)) return v === null ? "null" : String(v);
  const n = Array.isArray(v) ? v.length : Object.keys(v).length;
  if (!n) return Array.isArray(v) ? "[]" : "{}";
  return Array.isArray(v) ? `[${n} item${n === 1 ? "" : "s"}]` : `{${n} key${n === 1 ? "" : "s"}}`;
}

/** The open set that shows every object or list down to `depth` (the root is 0): 1 to start, Infinity for all. */
export function openTo(value, depth, path = [], open = new Set()) {
  if (!nested(value) || path.length > depth) return open;
  open.add(JSON.stringify(path));
  for (const [k, v] of entriesOf(value).slice(0, OUTLINE_ROWS)) openTo(v, depth, [...path, k], open);   // what is drawn
  return open;
}

/** The outline's rows for `node` (at `path` in the config): [{key, text, value, path, at}], a plain value as it is
 *  and an object or list by its size. `at` is the row's own path (an array: a key holding a dot or bracket is never
 *  split); `path` is the same when there is something to open, else null. A plain root is one row, at []; at most
 *  `limit` rows, then one ({more}) saying how many are left. */
export function outlineRows(node, path = [], limit = OUTLINE_ROWS) {
  const items = nested(node) ? entriesOf(node) : [["value", node]];
  const rows = items.slice(0, limit).map(([k, item]) => {
    const text = rowText(item), at = nested(node) ? [...path, k] : path;
    return { key: typeof k === "number" ? `[${k}]` : k, text, value: item, at,
             path: nested(item) && text !== "[]" && text !== "{}" ? at : null };
  });
  if (items.length > limit) rows.push({ key: "…", text: `${items.length - limit} more`, more: items.length - limit, value: null, path: null, at: null });
  return rows;
}

/** Where each setting is in JSON.stringify(value, null, 2), the text the view shows once it reads: a Map of the path
 *  (as JSON) to its [first, last] line, counted from 1. A key's first line is the one its value starts on; an object
 *  or list ends on its closing bracket. */
export function jsonLines(value) {
  const spans = new Map();
  const walk = (v, path, first) => {
    let last = first;
    if (nested(v) && entriesOf(v).length) {
      for (const [k, item] of entriesOf(v)) last = walk(item, [...path, k], last + 1);
      last += 1;                                           // the closing bracket
    }
    spans.set(JSON.stringify(path), [first, last]);
    return last;
  };
  walk(value, [], 1);
  return spans;
}

/** The setting a line of that text belongs to: the innermost path whose lines hold it ([] for the root). */
export function pathAtLine(spans, line) {
  let best = "[]", start = 0;
  for (const [key, [first, last]] of spans) if (first <= line && line <= last && first >= start) [best, start] = [key, first];
  return JSON.parse(best);
}

/** The value at `path` in `value`, or undefined when there is none. */
export function valueAt(value, path) {
  return path.reduce((v, k) => (nested(v) ? v[k] : undefined), value);
}

/** Whether `v` can be the outline's root: an object or list with something in it. */
export const focusable = (v) => nested(v) && entriesOf(v).length > 0;

/** The breadcrumb over the outline: All, then each level of the selected setting's path (or of the focus, when
 *  nothing inside it is selected). [{label, path, focusable, current}]: `current` is the outline's root. */
export function crumbs(value, focus, selected) {
  const inside = selected && focus.every((k, i) => selected[i] === k);
  const path = inside ? selected : focus;
  return [[], ...path.map((_, i) => path.slice(0, i + 1))].map((p) => ({
    label: p.length ? (typeof p.at(-1) === "number" ? `[${p.at(-1)}]` : p.at(-1)) : "All",
    path: p, focusable: focusable(valueAt(value, p)), current: p.length === focus.length,
  }));
}

export const SEARCH_ROWS = 200;                            // matches listed: the rest are counted

/** The settings whose key or plain value holds `query` (any case), in the text's order: {rows: [{at, key, text,
 *  size}], total}, `size` when the text is an object's or list's size. A list item's key is its place ([0]) and isn't searched; an object or list matches by its key alone. */
export function searchRows(value, query) {
  const q = query.trim().toLowerCase(), rows = [];
  let total = 0;
  const walk = (v, path) => {
    for (const [k, item] of entriesOf(v)) {
      const at = [...path, k], text = rowText(item);
      const hit = (typeof k === "string" && k.toLowerCase().includes(q)) || (!nested(item) && text.toLowerCase().includes(q));
      if (hit && total++ < SEARCH_ROWS) rows.push({ at, key: typeof k === "number" ? `[${k}]` : k, text, size: nested(item) });
      if (nested(item)) walk(item, at);
    }
  };
  if (q && nested(value)) walk(value, []);
  else if (q && rowText(value).toLowerCase().includes(q)) rows.push({ at: [], key: "value", text: rowText(value), size: false }), total = 1;
  return { rows, total };
}

/** Raises `shown` (a list's path, as JSON -> how many of its rows are drawn) so each level of `path` in `value` is
 *  drawn: a setting chosen from the text or the search may sit past a list's first OUTLINE_ROWS rows. */
export function widenTo(value, path, shown) {
  for (let i = 0; i < path.length; i++) {
    const parent = valueAt(value, path.slice(0, i)), key = JSON.stringify(path.slice(0, i));
    if (!nested(parent)) return shown;
    const index = Array.isArray(parent) ? path[i] : Object.keys(parent).indexOf(path[i]);
    const needed = Math.ceil((index + 1) / OUTLINE_ROWS) * OUTLINE_ROWS;
    if (needed > (shown.get(key) ?? OUTLINE_ROWS)) shown.set(key, needed);
  }
  return shown;
}

export const TABLE_COLUMNS = 40;                           // columns a table shows: the rest are counted

const plainObject = (v) => nested(v) && !Array.isArray(v);
const label = (k) => (typeof k === "number" ? `[${k}]` : k);

/** A relative path as it reads in a table's header: keys joined by dots, list places in brackets. */
export const pathLabel = (path) => path.map((k, i) => (typeof k === "number" ? `[${k}]` : i ? `.${k}` : k)).join("");

/** Whether `v` can show as a table: two or more children, each an object, with a key they all have (alike, not just
 *  objects: a config's top-level sections aren't rows of one table). */
export function tableable(v) {
  const kids = nested(v) ? entriesOf(v).map(([, x]) => x) : [];
  return kids.length >= 2 && kids.every(plainObject) && Object.keys(kids[0]).some((k) => kids.every((x) => k in x));
}

/** Every plain value under `v` (an empty object or list counts as one), with its path from `v`. */
function leaves(v, rel = [], out = []) {
  if (focusable(v)) for (const [k, x] of entriesOf(v)) leaves(x, [...rel, k], out);
  else out.push([rel, rowText(v)]);
  return out;
}

/** `node`'s children as a table of the settings that differ between them: {rows: [{key, k, cells}], columns (paths
 *  from each child), prefix (the start every column shares, shown once), labels, same (settings equal in every row),
 *  more (differing settings past TABLE_COLUMNS)}. A cell is the setting's text, or null where that child has none. */
export function siblingTable(node) {
  const children = entriesOf(node).map(([k, item]) => ({ k, cells: new Map(leaves(item).map(([rel, text]) => [JSON.stringify(rel), text])) }));
  const order = [...new Set(children.flatMap((c) => [...c.cells.keys()]))];
  const differs = order.filter((col) => new Set(children.map((c) => c.cells.get(col) ?? null)).size > 1);
  const columns = differs.slice(0, TABLE_COLUMNS).map((col) => JSON.parse(col));
  let shared = 0;                                          // leading keys every column has, each keeping its last
  while (columns.length && columns.every((c) => shared < c.length - 1 && c[shared] === columns[0][shared])) shared++;
  const prefix = columns.length ? columns[0].slice(0, shared) : [];
  return {
    rows: children.map((c) => ({ key: label(c.k), k: c.k, cells: columns.map((col) => c.cells.get(JSON.stringify(col)) ?? null) })),
    columns, prefix, labels: columns.map((c) => pathLabel(c.slice(prefix.length))),
    same: order.length - differs.length, more: differs.length - columns.length,
  };
}
