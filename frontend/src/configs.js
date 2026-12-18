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

export const OUTLINE_ROWS = 200;                           // rows under one key in the outline: the rest are in the text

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

/** The outline's rows for `node` (at `path` in the config): [{key, text, value, path}], a plain value as it is and an
 *  object or list by its size. `path` (an array: a key holding a dot or bracket is never split) is null when there is
 *  nothing to open. A plain root is one row; at most OUTLINE_ROWS rows, then one saying how many more. */
export function outlineRows(node, path = []) {
  const items = nested(node) ? entriesOf(node) : [["value", node]];
  const rows = items.slice(0, OUTLINE_ROWS).map(([k, item]) => {
    const text = rowText(item);
    return { key: typeof k === "number" ? `[${k}]` : k, text, value: item,
             path: nested(item) && text !== "[]" && text !== "{}" ? [...path, k] : null };
  });
  if (items.length > OUTLINE_ROWS) rows.push({ key: "…", text: `${items.length - OUTLINE_ROWS} more (in the text)`, value: null, path: null });
  return rows;
}

// The graph of a config whose schema carries x-hydrowf-graph (hydrowf-core graph-hint.md §3; graph-tab.md)
const at = (root, pointer) => pointer.split("/").slice(1).reduce((v, key) => (nested(v) ? v[key] : undefined), root);

function edgesAt(holder, hint) {
  const found = at(holder, hint.edges);
  if (Array.isArray(found)) {
    return found.filter(nested).map((e) => ({ from: e[hint.from], to: e[hint.to],
      out: hint.from_port ? e[hint.from_port] : null, in: hint.to_port ? e[hint.to_port] : null }));
  }
  if (!nested(found) || !hint.separator) return [];
  const split = (address) => {
    const text = String(address), i = text.indexOf(hint.separator);
    return i < 0 ? [text, null] : [text.slice(0, i), text.slice(i + hint.separator.length)];
  };
  return Object.entries(found).map(([target, source]) => {
    const [to, input] = split(target), [from, out] = split(source);
    return { from, to, out, in: input };
  });
}

function rowOf(holder, hint, defaults, label) {
  const listed = at(holder, hint.nodes);                // read, not schema-checked: any shape may come here
  const nodes = [...new Set(Array.isArray(listed) ? listed.filter((n) => typeof n === "string") : [])];
  const sources = hint.sources || [];
  const kept = new Map();                              // by target and input: a later edge replaces an earlier one
  for (const e of defaults ? edgesAt(defaults, hint) : []) {
    const before = hint.ordered ? nodes.slice(0, nodes.indexOf(e.to)) : nodes;
    if (nodes.includes(e.to) && (sources.includes(e.from) || before.includes(e.from))) {
      kept.set(JSON.stringify([e.to, e.in]), { ...e, set: false });
    }
  }
  for (const e of edgesAt(holder, hint)) kept.set(JSON.stringify([e.to, e.in]), { ...e, set: true });
  const edges = [...kept.values()];
  const named = new Set(edges.flatMap((e) => [e.from, e.to]));
  return { label, nodes, edges, sources: sources.filter((s) => named.has(s)),
           others: [...named].filter((n) => !nodes.includes(n) && !sources.includes(n)) };
}

export const NOT_GIVEN = "not given";                    // the source an input reads when nothing gives its name

/** The inputs shape's row (graph-hint.md §2.1, §3): each node object's inputs, from the catalog, read the name its
 *  node_inputs maps them to (else their own), from the one other node or source giving it. An arrow is `set` when the
 *  config names what the input reads, else it reads by its own name. A node the catalog lacks has only its mapped
 *  inputs and is listed in `unknown`; nothing giving a name: from NOT_GIVEN; two or more giving it: an arrow from each,
 *  each a `clash`. */
function inputsRowOf(holder, hint, catalog, label) {
  const listed = at(holder, hint.nodes);
  const parts = (Array.isArray(listed) ? listed.filter(nested) : []).map((node) => {
    const name = String(at(node, hint.node_name) ?? "?");
    const known = nested(catalog?.nodes) && Object.hasOwn(catalog.nodes, name) ? catalog.nodes[name] : undefined;
    const names = hint.node_inputs && nested(at(node, hint.node_inputs)) ? at(node, hint.node_inputs) : {};
    return { box: known?.label ?? name, known, names };
  });
  const gives = new Map();                                  // a name -> the boxes giving it
  parts.forEach((p, i) => Object.keys(nested(p.known?.outputs) ? p.known.outputs : {}).forEach((out) => {
    const given = Object.hasOwn(p.names, out) ? String(p.names[out]) : out;
    gives.set(given, [...(gives.get(given) ?? []), i]);
  }));
  const sources = Object.entries(catalog?.sources ?? {});
  const inputsOf = (p) => Object.keys(p.known ? (nested(p.known.inputs) ? p.known.inputs : {}) : p.names);
  const edges = parts.flatMap((p, i) => (catalog ? inputsOf(p) : []).flatMap((input) => {
    const set = Object.hasOwn(p.names, input), read = set ? String(p.names[input]) : input;
    const from = [...(gives.get(read) ?? []).filter((j) => j !== i).map((j) => parts[j].box),
                  ...sources.filter(([, given]) => nested(given) && Object.hasOwn(given, read)).map(([source]) => source)];
    const clash = from.length > 1;
    return (from.length ? from : [NOT_GIVEN]).map((f) => ({ from: f, to: p.box, out: read, in: input, set, clash }));
  }));
  const nodes = [...new Set(parts.map((p) => p.box))];
  const used = new Set(edges.map((e) => e.from));
  return { label, nodes, edges, sources: [...sources.map(([source]) => source), NOT_GIVEN].filter((n) => used.has(n)), others: [],
           unknown: catalog ? [...new Set(parts.filter((p) => !p.known).map((p) => p.box))] : [] };
}

/** The graph's rows (the value, then each group) and its arrows: one per row, source and target, with every
 * [output, input, set] it carries (set: in the config, not a default; a fourth `true`: a clash); `set` when any is, and
 * `clash` when any is. `defaults` is the defaults config's value, or null; for the inputs shape (a hint with node_name),
 * the catalog config's value, or null. `unset` says what a port not set is: a default, or read by its own name. */
export function graphOf(value, hint, defaults) {
  const listed = hint.groups ? at(value, hint.groups) : null;
  const inputs = Boolean(hint.node_name);
  const groups = Array.isArray(listed) ? listed.filter(nested).map((g, i) => [g,
    hint.group_label && g[hint.group_label] != null ? [g[hint.group_label]].flat().join(", ") : `group ${i + 1}`])
    : inputs && nested(listed) ? Object.entries(listed).filter(([, g]) => nested(g)).map(([k, g]) => [g, k]) : [];
  const row = (holder, label) => (inputs ? inputsRowOf(holder, hint, defaults, label) : rowOf(holder, hint, defaults, label));
  const rows = [row(hint.root ? at(value, hint.root) : value, null),   // a catchment with no modules of its own: no row
    ...groups.map(([g, label]) => row(g, label)).filter((r) => !inputs || r.nodes.length)];
  const arrows = new Map();
  rows.forEach((r, row) => r.edges.forEach((e) => {
    const key = JSON.stringify([row, e.from, e.to]);          // one arrow between two boxes: one path, one label
    if (!arrows.has(key)) arrows.set(key, { row, from: e.from, to: e.to, set: false, ports: [] });
    const arrow = arrows.get(key);
    arrow.set ||= e.set;
    arrow.ports.push(e.clash ? [e.out, e.in, e.set, true] : [e.out, e.in, e.set]);
    if (e.clash) arrow.clash = true;
  }));
  return { rows: rows.map(({ edges, ...r }) => r), edges: [...arrows.values()], ...(inputs ? { unset: "by its own name" } : {}) };
}

// The graph's layout (graph-tab.md §2), pure: each row a line of boxes (sources used, nodes in order, names not in the
// graph); arrows arc above when forward and below when backward, 18px higher per column spanned. An arrow's label is a
// count of the pairs it carries, at its arc's peak: arcs of one span peak a column apart, and of another at least a
// badge higher, so two never overlap. The pairs themselves show when an arrow or box is picked (`picked`).
// Arrows that leave or reach one side of a box spread along it, the longer ones outside, so they nest, not cross.
export const BOX = { w: 150, h: 36, gap: 110, title: 22, arc: 26, step: 18, line: 13, rowGap: 40, badge: 16 };
const lift = (steps) => BOX.arc + BOX.step * Math.abs(steps);

export function graphLayout(graph) {
  let top = 0;
  const rows = graph.rows.map((row, r) => {
    const names = [...new Set([...row.sources, ...row.nodes, ...row.others])];
    const col = new Map(names.map((n, i) => [n, i]));
    const x = (n) => col.get(n) * (BOX.w + BOX.gap);
    const title = row.label ?? (graph.rows.length > 1 ? "top level" : null);
    const mine = graph.edges.map((e, edge) => ({ ...e, edge, steps: col.get(e.to) - col.get(e.from) })).filter((e) => e.row === r);
    const at = new Map();                    // edge -> [x1, x2]: its slots along the halves of its two boxes
    const spread = (box, side, list, outerFirst, lo, hi) => {
      list.sort((a, b) => (outerFirst ? -1 : 1) * (Math.abs(a.steps) - Math.abs(b.steps)));
      list.forEach((e, i) => { (at.get(e.edge) ?? at.set(e.edge, []).get(e.edge))[side] = x(box) + BOX.w * (lo + (hi - lo) * (i + 1) / (list.length + 1)); });
    };
    for (const n of names) {
      const fwd = (e) => e.steps > 0;
      spread(n, 0, mine.filter((e) => e.from === n && fwd(e)), true, 0.55, 0.95);    // above, out of the right half
      spread(n, 1, mine.filter((e) => e.to === n && fwd(e)), false, 0.05, 0.45);     // above, into the left half
      spread(n, 0, mine.filter((e) => e.from === n && !fwd(e)), false, 0.05, 0.45);  // below, out of the left half
      spread(n, 1, mine.filter((e) => e.to === n && !fwd(e)), true, 0.55, 0.95);     // below, into the right half
    }
    const arrows = mine.map((e) => {                                       // y relative to the boxes' top edge
      const [x1, x2] = at.get(e.edge), forward = e.steps > 0;
      const y0 = forward ? 0 : BOX.h, cy = y0 + (forward ? -2 : 2) * lift(e.steps);   // a quadratic peaks at half
      const cx = (x1 + x2) / 2 + (e.steps ? 0 : BOX.w / 3);
      const n = e.ports.length, text = String(n), w = 10 + 7 * text.length;
      const peak = { x: (x1 + 2 * cx + x2) / 4, y: (y0 + cy) / 2 };
      return { edge: e.edge, from: e.from, to: e.to, set: e.set, clash: Boolean(e.clash), x1, x2, y0, cx, cy,
               label: { text, x: peak.x, y: peak.y, w, h: BOX.badge },
               tip: Math.atan2(y0 - cy, x2 - cx),
               title: `${e.from} → ${e.to}: ${n} connection${n === 1 ? "" : "s"}${e.set ? "" : ` (${graph.unset ?? "default"})`}${e.clash ? "; a clash: more than one gives a name" : ""}; click for the list` };
    });
    const ext = arrows.flatMap((a) => [a.label.y - BOX.badge / 2, a.label.y + BOX.badge / 2]);   // the drawing's extent
    const up = -Math.min(0, ...ext), down = Math.max(BOX.h, ...ext);
    const boxY = top + (title === null ? 0 : BOX.title) + up + 4;
    const out = { title, top, y: boxY, arrows: arrows.map((a) => ({ ...a, y0: a.y0 + boxY, cy: a.cy + boxY,
                                                                    label: { ...a.label, y: a.label.y + boxY } })),
                  boxes: names.map((n) => ({ name: n, x: x(n), y: boxY,
                    kind: row.sources.includes(n) ? "source" : row.unknown?.includes(n) ? "unknown"
                      : row.nodes.includes(n) ? "node" : "outside" })) };
    top = boxY + down + BOX.rowGap;
    return out;
  });
  return { rows, width: Math.max(0, ...rows.map((r) => r.boxes.length)) * (BOX.w + BOX.gap) - BOX.gap, height: top };
}

/** The graph's arrows a pick selects, as indexes into graph.edges: {edge} that one, {row, box} every arrow touching
 * that box in that row, null none. */
export function picked(graph, pick) {
  if (!pick) return [];
  if ("edge" in pick) return graph.edges[pick.edge] ? [pick.edge] : [];
  return graph.edges.flatMap((e, i) => (e.row === pick.row && (e.from === pick.box || e.to === pick.box) ? [i] : []));
}
