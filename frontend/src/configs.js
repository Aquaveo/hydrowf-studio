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

// ---- the config view's cards (docs/design/config-view.md): a value as a tree of cards, one per object or list

export const CARD = { w: 260, gap: 60, head: 28, row: 22, space: 16, rows: 50 };

const nested = (v) => typeof v === "object" && v !== null;
const entriesOf = (v) => (Array.isArray(v) ? v.map((item, i) => [i, item]) : Object.entries(v));

/** A card's title: its key, a list item's as `list[i]`; the root is "settings". */
function titleOf(path) {
  if (!path.length) return "settings";
  const last = path.at(-1);
  return typeof last === "number" ? `${titleOf(path.slice(0, -1))}[${last}]` : last;
}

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
  for (const [k, v] of entriesOf(value)) openTo(v, depth, [...path, k], open);
  return open;
}

/** `value` laid out as cards, left to right: {cards: [{path, key, title, depth, x, y, h, rows: [{key, text,
 *  child?: {key, shown}}]}], links: [{from: card key, row: index, to: card key}]}. A card's key is its path as JSON
 *  (paths stay arrays: a key holding a dot or a bracket is never split). The root always shows; another object or
 *  list shows when its key is in `open`. A card holds at most CARD.rows rows, then one saying how many more. Each
 *  shown subtree takes its own band of y, so no two cards overlap. */
export function cardTree(value, open) {
  const cards = [];
  const links = [];
  function place(v, path, top) {
    const key = JSON.stringify(path);
    const items = nested(v) ? entriesOf(v) : [["value", v]];       // a plain root: one row
    const rows = items.slice(0, CARD.rows).map(([k, item]) => {
      const text = rowText(item);
      const child = JSON.stringify([...path, k]);
      return { key: typeof k === "number" ? `[${k}]` : k, text,
               ...(nested(item) && text !== "[]" && text !== "{}" ? { child: { key: child, shown: open.has(child) } } : {}) };
    });
    if (items.length > CARD.rows) rows.push({ key: "…", text: `${items.length - CARD.rows} more (in the text)` });
    const h = CARD.head + rows.length * CARD.row;
    cards.push({ path, key, title: titleOf(path), depth: path.length, x: path.length * (CARD.w + CARD.gap), y: top, h, rows });
    let below = top;
    rows.forEach((row, i) => {
      if (!row.child?.shown) return;
      links.push({ from: key, row: i, to: row.child.key });
      below += place(items[i][1], [...path, items[i][0]], below) + CARD.space;
    });
    return Math.max(h, below - top - (below > top ? CARD.space : 0));
  }
  place(value, [], 0);
  return { cards, links };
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

/** The graph's rows (the value, then each group) and its arrows: one per row, source and target, with every
 * [output, input, set] it carries (set: in the config, not a default); `set` when any is. `defaults` is the defaults
 * config's value, or null. */
export function graphOf(value, hint, defaults) {
  const listed = hint.groups ? at(value, hint.groups) : null;
  const groups = Array.isArray(listed) ? listed.filter(nested) : [];
  const rows = [rowOf(value, hint, defaults, null),
    ...groups.map((g, i) => rowOf(g, hint, defaults,
      hint.group_label && g[hint.group_label] != null ? [g[hint.group_label]].flat().join(", ") : `group ${i + 1}`))];
  const arrows = new Map();
  rows.forEach((r, row) => r.edges.forEach((e) => {
    const key = JSON.stringify([row, e.from, e.to]);          // one arrow between two boxes: one path, one label
    if (!arrows.has(key)) arrows.set(key, { row, from: e.from, to: e.to, set: false, ports: [] });
    const arrow = arrows.get(key);
    arrow.set ||= e.set;
    arrow.ports.push([e.out, e.in, e.set]);
  }));
  return { rows: rows.map(({ edges, ...r }) => r), edges: [...arrows.values()] };
}

// The graph's layout (graph-tab.md §2), pure: each row a line of boxes (sources used, nodes in order, names not in the
// graph); arrows arc above when forward and below when backward, 18px higher per column spanned. Labels sit at their
// arc's peak, trimmed to a column's width, so two never overlap: arcs of one span peak at one height a column apart,
// and of another span at least a line higher. `fit(text, room)` trims a label: {text, width} in pixels.
export const BOX = { w: 150, h: 36, gap: 110, title: 22, arc: 26, step: 18, line: 13, rowGap: 40 };
const lift = (steps) => BOX.arc + BOX.step * Math.abs(steps);

export function graphLayout(graph, fit) {
  let top = 0;
  const rows = graph.rows.map((row, r) => {
    const names = [...new Set([...row.sources, ...row.nodes, ...row.others])];
    const col = new Map(names.map((n, i) => [n, i]));
    const x = (n) => col.get(n) * (BOX.w + BOX.gap);
    const title = row.label ?? (graph.rows.length > 1 ? "top level" : null);
    const placed = [];
    const arrows = graph.edges.filter((e) => e.row === r).map((e) => {   // y relative to the boxes' top edge
      const steps = col.get(e.to) - col.get(e.from), forward = steps > 0;
      const x1 = x(e.from) + BOX.w * (forward ? 0.6 : 0.4), x2 = x(e.to) + BOX.w * (forward ? 0.4 : 0.6);
      const y0 = forward ? 0 : BOX.h, cy = y0 + (forward ? -2 : 2) * lift(steps);   // a quadratic peaks at half
      const cx = (x1 + x2) / 2 + (steps ? 0 : BOX.w / 3);
      const ports = e.ports.map(([out, put, set]) => [out, put].filter((p) => p !== null && p !== undefined).join(" → ")
        + (e.set && !set ? " (default)" : ""));
      const whole = (ports[0] || "") + (ports.length > 1 ? ` (+${ports.length - 1})` : "");
      let label = null;
      if (whole) {
        const { text, width } = fit(whole, BOX.w + BOX.gap - 30);
        const box = { x: (x1 + x2) / 2 + (steps ? 0 : BOX.w / 4) - width / 2, y: (y0 + cy) / 2 - (forward ? 4 + BOX.line : -2),
                      w: width, h: BOX.line };
        placed.push(box);
        label = { text, x: box.x + width / 2, y: box.y + BOX.line - 3 };
      }
      return { from: e.from, to: e.to, set: e.set, x1, x2, y0, cx, cy, label,
               tip: Math.atan2(y0 - cy, x2 - cx), title: `${e.from} → ${e.to}${e.set ? "" : " (default)"}\n${ports.join("\n")}` };
    });
    const reach = [0, ...arrows.map((a) => (a.y0 + a.cy) / 2), ...placed.map((p) => p.y)];   // the drawing's extent
    const up = -Math.min(...reach), down = Math.max(BOX.h, ...arrows.map((a) => (a.y0 + a.cy) / 2), ...placed.map((p) => p.y + p.h));
    const boxY = top + (title === null ? 0 : BOX.title) + up + 4;
    const out = { title, top, y: boxY, arrows: arrows.map((a) => ({ ...a, y0: a.y0 + boxY, cy: a.cy + boxY,
                                                                    label: a.label && { ...a.label, y: a.label.y + boxY } })),
                  boxes: names.map((n) => ({ name: n, x: x(n), y: boxY,
                    kind: row.sources.includes(n) ? "source" : row.nodes.includes(n) ? "node" : "outside" })) };
    top = boxY + down + BOX.rowGap;
    return out;
  });
  return { rows, width: Math.max(0, ...rows.map((r) => r.boxes.length)) * (BOX.w + BOX.gap) - BOX.gap, height: top };
}
