// The Add dialog's tool contract as a form (design library.md 6.5): which fields each port type takes, what
// the form can't show, and the problems hydrowf-core's Tool and Parameter would refuse, as the author types.
// Pure: main.js draws the form from these and keeps one contract value for the form and the JSON / YAML view.

import { parseValue, runWords } from "./form.js";
import { SET_BY_STUDIO } from "./outputs.js";
import { DATA_PORT, PORT_NAME, key, valueProblem } from "./pipeline.js";

export const PORT_TYPES = ["string", "int", "float", "boolean", "enum", "file", "directory", "dataset", "config"];
export const RUNTIME_NAMES = ["workdir", "cpu", "run"];     // placeholders the runtime fills; no input takes them
const FIELDS = {                                            // what each type takes, past name, type, optional, description
  string: ["default", "many", "pattern"], int: ["default", "many"], float: ["default", "many"], boolean: ["default"],
  enum: ["symbols", "default", "many"], file: ["data", "formats", "pattern", "path"],
  directory: ["data", "formats", "pattern", "path"], dataset: ["data", "pattern"], config: ["schemas", "file_format", "path"],
};
const COMMON = ["name", "type", "optional", "description"];
const PORT_KEYS = [...new Set([...COMMON, ...Object.values(FIELDS).flat(), "default_from"])];
const FORM_KEYS = ["command", "args", "inputs", "outputs", "cpu", "ram_mb", "network", "memoizable", "runs_on"];
const MORE_KEYS = ["workdir", "env", "files"];              // Tool's, edited in the JSON / YAML view
const WORKDIR = "/work";                                    // Tool's workdir when none is given
const ABOUT = ["title", "description", "tags"];             // the About fields' (a label may carry them)
export const DEFAULTS = { cpu: 1, ram_mb: 1024, network: false, memoizable: false, runs_on: ["argo", "hpc"] };

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** A port key holding something: a label written in full (Tool.model_dump()) has null, false, [] or {} for what is
 *  unset, Tool's defaults. "" is a value: core reads pattern "" as matching only "", and refuses an empty path. */
const holds = (v) => v !== undefined && v !== null && v !== false && !(Array.isArray(v) && !v.length) && !(plain(v) && !Object.keys(v).length);
const sideName = (side) => (side === "inputs" ? "input" : "output");

/** The types a port on `side` may have: only inputs read a config. */
export const typesFor = (side) => (side === "outputs" ? PORT_TYPES.filter((t) => t !== "config") : PORT_TYPES);

/** The fields past name/type/optional/description a `type` port on `side` takes: outputs have no default, list or
 *  pattern; only outputs list several formats. */
export function portFields(side, type) {
  const own = FIELDS[type] ?? [];
  return side === "outputs" ? own.filter((f) => !["many", "pattern", "default"].includes(f)) : own.filter((f) => f !== "formats");
}

/** `port` as a `type` port: the fields the new type doesn't take are dropped, and so are a default and a pattern
 *  (typed for the old type: a data port's pattern matches its whole s3:// URL). */
export function withType(port, type, side) {
  const keep = [...COMMON, ...portFields(side, type)].filter((f) => !["default", "pattern"].includes(f) || type === port.type);
  return Object.fromEntries(Object.entries({ ...port, type }).filter(([k]) => keep.includes(k)));
}

/** A new port's row, named after the first free inputN / outputN. */
export function newPort(side, ports) {
  const names = new Set(ports.map((p) => p.name));
  let n = 1;
  while (names.has(`${sideName(side)}${n}`)) n += 1;
  return { name: `${sideName(side)}${n}`, type: side === "outputs" ? "file" : "string" };
}

/** Words typed into command or args: split at spaces and line breaks; "a word with spaces" or --name="a b" quoted
 *  (the quotes are dropped; an open quote runs to the end). */
export function words(text) {
  return [...String(text ?? "").matchAll(/(?:[^\s"]+|"[^"]*"?)+/g)].map((m) => m[0].replace(/"/g, ""));
}

/** Words as the command and args fields show them: one with spaces (or nothing) in quotes. A word holding a " can't
 *  be typed back: null, and that field is left to the JSON / YAML view. */
export function wordsText(list) {
  if (list.some((w) => typeof w !== "string" || w.includes('"'))) return null;
  return list.map((w) => (w === "" || /\s/.test(w) ? `"${w}"` : w)).join(" ");
}

/** What a port's field shows: lists as "a, b", a list default as words, nothing for an unset one. */
export function portText(port, field) {
  if (field === "data") return (port.formats?.length ? port.formats : port.data ? [port.data] : []).join(", ");
  if (field === "schemas") return (port.schemas ?? []).map((s) => (s.version ? key(s) : s.id)).join(", ");
  if (field === "symbols") return (port.symbols ?? []).join(", ");
  if (field === "default") return port.default == null ? "" : Array.isArray(port.default) ? port.default.join(" ") : String(port.default);
  return port[field] ?? "";
}

/** `port` with `field` set from what was typed: an empty field takes its key out (the contract stays minimal), several
 *  datatypes are `formats` (the first is the default), a schema is id@version. */
export function withPortField(port, field, raw) {
  const next = { ...port };
  delete next[field];
  if (field === "data") delete next.formats;
  const text = typeof raw === "string" ? raw.trim() : raw;
  if (field === "data") {
    const ids = runWords(text);
    if (ids.length === 1) next.data = ids[0];
    else if (ids.length > 1) next.formats = ids;
  } else if (field === "schemas") {
    const refs = runWords(text).map((w) => (w.lastIndexOf("@") > 0
      ? { id: w.slice(0, w.lastIndexOf("@")), version: w.slice(w.lastIndexOf("@") + 1) } : { id: w, version: "" }));
    if (refs.length) next.schemas = refs;
  } else if (field === "symbols") {
    const symbols = runWords(text);
    if (symbols.length) next.symbols = symbols;
  } else if (field === "default") {
    if (text !== "" && text != null) next.default = parseValue({ symbols: [], ...port }, text).value;   // an enum before its values
  } else if (field === "optional" || field === "many") {
    if (raw) next[field] = true;
    if (field === "many" && port.default != null) next.default = parseValue({ symbols: [], ...next }, portText(port, "default")).value;
  } else if (field === "name" || field === "type") {
    next[field] = text;
  } else if (text) {
    next[field] = text;                                     // path, file_format, description
  }
  return next;
}

/** `contract` with a top-level setting set: a Tool default or an empty list takes its key out (runs on nothing is
 *  kept: core takes it). */
export function withSetting(contract, name, value) {
  const next = { ...contract };
  delete next[name];
  const none = Array.isArray(value) && !value.length && name !== "runs_on";
  const empty = value == null || none || JSON.stringify(value) === JSON.stringify(DEFAULTS[name]);
  if (!empty) next[name] = value;
  return next;
}

/** What the contract holds that the form can't read: then only the JSON / YAML view edits it. [] when the form can. */
export function unreadable(contract) {
  if (!plain(contract)) return ["the contract isn't an object of settings"];
  const known = new Set([...FORM_KEYS, ...MORE_KEYS, ...ABOUT, ...SET_BY_STUDIO]);
  const found = Object.keys(contract).filter((k) => !known.has(k)).map((k) => `"${k}" isn't a tool setting`);
  if (contract.command != null && !(Array.isArray(contract.command) && contract.command.every((w) => typeof w === "string"))) {
    found.push("command isn't a list of words");
  }
  if (contract.args != null && !Array.isArray(contract.args)) found.push("args isn't a list");
  for (const side of ["inputs", "outputs"]) {
    const ports = contract[side];
    if (ports == null) continue;
    if (!Array.isArray(ports) || !ports.every(plain)) { found.push(`${side} isn't a list of ports`); continue; }
    for (const port of ports) {
      const who = `${sideName(side)} ${typeof port.name === "string" ? port.name : "?"}`;
      const odd = Object.keys(port).filter((k) => !PORT_KEYS.includes(k));
      if (odd.length) found.push(`${who}: ${odd.map((k) => `"${k}"`).join(", ")} isn't a port setting`);
      if (!PORT_TYPES.includes(port.type)) found.push(`${who}: "${port.type}" isn't a port type`);
      found.push(...shapeProblems(port).map((text) => `${who}: ${text}`));
    }
  }
  const strings = (v) => Array.isArray(v) && v.every((w) => typeof w === "string");
  if (contract.runs_on != null && !strings(contract.runs_on)) found.push("runs_on isn't a list of names");
  for (const name of ["cpu", "ram_mb"]) if (contract[name] != null && typeof contract[name] !== "number") found.push(`${name} isn't a number`);
  for (const name of ["network", "memoizable"]) if (contract[name] != null && typeof contract[name] !== "boolean") found.push(`${name} isn't true or false`);
  return found;
}

/** A port's settings of a shape the form can't hold (they'd be lost or misread by its fields). */
function shapeProblems(port) {
  const strings = (v) => Array.isArray(v) && v.every((w) => typeof w === "string");
  const words = (v) => strings(v) && v.every((w) => w !== "" && !/[\s,]/.test(w));   // the fields split at spaces and commas
  const found = [];
  for (const name of ["name", "type", "data", "path", "file_format", "description", "pattern", "default_from"]) {
    if (port[name] != null && typeof port[name] !== "string") found.push(`${name} isn't text`);
  }
  for (const name of ["optional", "many"]) if (port[name] != null && typeof port[name] !== "boolean") found.push(`${name} isn't true or false`);
  if (port.formats != null && !words(port.formats)) found.push("formats isn't a list of datatype ids");
  if (port.symbols != null && !words(port.symbols)) found.push("symbols isn't a list of values without spaces or commas");
  if (port.schemas != null && !(Array.isArray(port.schemas) && port.schemas.every((r) => plain(r) && typeof r.id === "string"
    && typeof r.version === "string" && Object.keys(r).length === 2))) found.push("schemas isn't a list of {id, version}");
  if (Array.isArray(port.default) && !port.default.every((v) => typeof v !== "string" || (v !== "" && !/[\s,]/.test(v)))) {
    found.push("a list default holds a value with a space or comma");
  }
  if (plain(port.default)) found.push("default isn't a value");
  return found;
}

/** The settings the form doesn't show, for "n more settings in the JSON / YAML view". */
export function moreSettings(contract) {
  const ports = [...(contract.inputs ?? []), ...(contract.outputs ?? [])];
  const unshown = ["inputs", "outputs"].flatMap((side) => (contract[side] ?? []).flatMap((p) => {
    const shown = [...COMMON, ...portFields(side, p.type), "pattern"];        // pattern: counted below
    return Object.keys(p).filter((k) => holds(p[k]) && !shown.includes(k) && !(k === "formats" && side === "outputs"))
      .map((k) => `${p.name}'s ${k}`);
  }));
  return [
    ...MORE_KEYS.filter((k) => contract[k] === null                          // workdir, env, files: null isn't Tool's
      || (holds(contract[k]) && !(k === "workdir" && contract[k] === WORKDIR))),
    ...((contract.args ?? []).some((a) => typeof a !== "string") ? ["args added when an input is set"] : []),
    ...(wordsText((contract.args ?? []).filter((a) => typeof a === "string")) === null ? ["args holding a \""] : []),
    ...(wordsText(contract.command ?? []) === null ? ["command holding a \""] : []),
    ...ports.filter((p) => holds(p.pattern)).map((p) => `${p.name}'s pattern`),
    ...unshown,
  ];
}

/** What hydrowf-core's Tool would refuse, as {at, text, warn}: `at` names the field ("inputs.0.data", "args"). `warn`:
 *  this page can't be sure (a datatype or schema it hasn't seen, which may be newer than the page; a pattern JavaScript
 *  reads otherwise than Rust): said, never blocking. `known`: the datatype ids and schema keys (id@version) the user
 *  can see. */
export function toolProblems(contract, known = { datatypes: null, schemas: null }) {
  const problems = [];
  const say = (at, text, warn = false) => problems.push({ at, text, warn });
  const inputs = contract.inputs ?? [];
  const outputs = contract.outputs ?? [];
  const formatNames = new Map(outputs.filter((p) => p.formats?.length).map((p) => [`${p.name}_format`, p.name]));
  for (const side of ["inputs", "outputs"]) {
    const ports = side === "inputs" ? inputs : outputs;
    const seen = new Set();
    ports.forEach((port, i) => {
      const at = `${side}.${i}`, who = `${sideName(side)} ${port.name || i + 1}`;
      if (!PORT_NAME.test(port.name ?? "")) say(`${at}.name`, `${who}: a name is a-z, 0-9 and _, not starting with a digit`);
      else if (seen.has(port.name)) say(`${at}.name`, `${who}: the name is used twice`);
      seen.add(port.name);
      if (side === "inputs" && RUNTIME_NAMES.includes(port.name)) say(`${at}.name`, `${who}: the name is the runtime's {${port.name}}`);
      if (side === "inputs" && formatNames.has(port.name)) say(`${at}.name`, `${who}: the name is output ${formatNames.get(port.name)}'s format`);
      const ids = port.formats?.length ? port.formats : port.data ? [port.data] : [];
      if (DATA_PORT.includes(port.type) && !ids.length) say(`${at}.data`, `${who}: pick the datatype it carries`);
      if (ids.length > 1 && (side === "inputs" || port.type === "dataset")) say(`${at}.data`, `${who}: only file and directory outputs take several datatypes`);
      if (ids.length > 1 && new Set(ids).size !== ids.length) say(`${at}.data`, `${who}: a datatype is listed twice`);
      for (const id of known.datatypes ? ids.filter((d) => !known.datatypes.has(d)) : []) say(`${at}.data`, `${who}: ${id} isn't a datatype you can see`, true);
      if (side === "outputs" && ["file", "directory"].includes(port.type) && !port.path) say(`${at}.path`, `${who}: say the path it is written to`);
      if (port.type === "config") {
        const refs = port.schemas ?? [];
        if (!refs.length) say(`${at}.schemas`, `${who}: pick the schema versions it takes`);
        for (const ref of refs.filter((r) => !r.version)) say(`${at}.schemas`, `${who}: name ${ref.id} with its version (id@version)`);
        for (const ref of known.schemas ? refs.filter((r) => r.version && !known.schemas.has(key(r))) : []) {
          say(`${at}.schemas`, `${who}: ${key(ref)} isn't a schema version you can see`, true);
        }
      }
      if (port.type === "enum" && !port.symbols?.length) say(`${at}.symbols`, `${who}: list the values it takes`);
      if (port.default != null && (port.type !== "enum" || port.symbols?.length)) {
        const problem = valueProblem({ symbols: [], ...port, pattern: null }, port.default);
        const pattern = !problem && valueProblem({ symbols: [], ...port }, port.default);
        const unmatched = pattern && `${JSON.stringify(port.default)} doesn't match ${port.pattern}`;   // the author's own pattern
        if (problem || pattern) say(`${at}.default`, `${who}: default ${problem || unmatched}`, !problem);
      }
    });
  }
  const names = new Set([...inputs.map((p) => p.name), ...RUNTIME_NAMES, ...formatNames.keys()]);
  const argWords = (contract.args ?? []).flatMap((a) => (typeof a === "string" ? [a] : Array.isArray(a?.args) ? a.args : []));
  for (const name of new Set(argWords.flatMap((w) => [...String(w).matchAll(/\{([a-z_][a-z0-9_]*)\}/g)].map((m) => m[1])))) {
    if (!names.has(name)) say("args", `args: {${name}} is not an input`);
  }
  const told = [...(contract.args ?? []).filter((a) => typeof a === "string"), ...Object.values(contract.env ?? {})].join(" ");
  for (const [name, output] of formatNames) {
    if (!told.includes(`{${name}}`)) say("args", `output ${output}: put {${name}} in args so the tool hears which format to write`);
  }
  if ((contract.command ?? []).some((w) => /\{[a-z_][a-z0-9_]*\}/.test(w))) say("command", "command: placeholders go in args");
  return problems;
}

/** The one-line JSON for `LABEL org.hydrowf.tool`: the contract and the About fields given, never what the studio sets. */
export function labelJson(contract, about = {}) {
  const given = Object.fromEntries(Object.entries(about).filter(([, v]) => (Array.isArray(v) ? v.length : v)));
  return JSON.stringify(Object.fromEntries(Object.entries({ ...contract, ...given }).filter(([k]) => !SET_BY_STUDIO.includes(k))));
}

/** How it runs in one line, for a contract read from a label: what it takes and gives (names, the first SUMMARY_NAMES
 *  of each), its cpu and memory. */
export const SUMMARY_NAMES = 4;
export function summaryLine(contract) {
  const names = (ports) => {
    const named = (Array.isArray(ports) ? ports : []).map((p) => p?.name).filter(Boolean);
    if (!named.length) return "nothing";
    const more = named.length - SUMMARY_NAMES;
    return named.slice(0, SUMMARY_NAMES).join(", ") + (more > 0 ? ` and ${more} more` : "");
  };
  return `takes ${names(contract.inputs)} → gives ${names(contract.outputs)} · cpu ${contract.cpu ?? DEFAULTS.cpu} · ` +
    `${contract.ram_mb ?? DEFAULTS.ram_mb} MB`;
}

/** What each args chip puts in, by its name: an input's value, an output's chosen format, and the runtime's names
 *  (hydrowf-core's argo adapter fills them). One meaning per RUNTIME_NAMES name: a new one without it fails a test. */
const RUNTIME_MEANINGS = {
  workdir: (c) => `the working folder (${typeof c.workdir === "string" && c.workdir ? c.workdir : WORKDIR})`,
  cpu: () => "the cpu count (Resources)",
  run: () => "this run's id",
};
export function chipMeanings(contract) {
  const ports = (side) => (Array.isArray(contract[side]) ? contract[side] : []).filter((p) => p?.name);
  return {
    ...Object.fromEntries(ports("inputs").map((p) => [p.name, `the value of the input ${p.name}`])),
    ...Object.fromEntries(ports("outputs").filter((p) => p.formats?.length).map((p) => [`${p.name}_format`,
      `the name (without its namespace) of the datatype the step picks for the output ${p.name}, else its first format`])),
    ...Object.fromEntries(RUNTIME_NAMES.map((n) => [n, RUNTIME_MEANINGS[n]?.(contract) ?? "filled by the runtime"])),
  };
}
