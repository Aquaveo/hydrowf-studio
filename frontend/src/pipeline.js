// A pipeline draft and the edits the editor makes to it. Every edit returns a new draft and leaves the old one
// alone. A draft is a hydrowf-core Pipeline in the making, plus what only the editor needs:
//
//   {id, version, title, description, tags: ["nextgen", ...],
//    steps: [{name, tool: {id, version}, inputs: {port: Source}, formats: {output: dataId}}],
//    inputs: {name: port},                  named run inputs (kept from a published pipeline: description etc.)
//    layout: {step: {x, y}, "data:id@version": {x, y}},   where steps and data blocks sit
//    results: ["step.output", ...],        the step outputs kept as the pipeline's outputs
//    data: ["id@version", ...]}            data blocks on the canvas (feeding inputs or not yet); editor-only
//
// Source is one of hydrowf-core's five shapes: {value}, {input} (asked when the pipeline runs: `true` for a
// new one named by toPipeline, or the name of a pipeline input), {step, output} (another step's output: an
// edge), {data: {id, version}} (a registered data source), {config: {id, version}} (a registered config). toPipeline() turns a draft into the JSON the registry
// publishes. The rules here are hydrowf-core's (models/entries.py, registry/validate.py), so what the editor
// allows the registry takes; the registry still has the last word.
//
// `tools` maps "id@version" to a tool as the registry serves it; `dataSources` is the registry's data, datatypes,
// configs and schemas, one list (`kind` tells them apart): a port names a datatype, a data source its datatype
// (`type`); a config port lists the schema versions it takes (`schemas`), a config the one it follows (`type`).

export const STEP_NAME = /^[a-z][a-z0-9-]*$/;            // StepName, also the Argo task name; at most 40
// EntryId (models/entries.py): <namespace>/<name>, the namespace a GitHub-style handle, the name a DNS-label-like part
export const ENTRY_ID = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/[a-z0-9](?:[a-z0-9.-]{0,61}[a-z0-9])?$/;
const RESERVED_NAMESPACES = ["users", "platform", "uploads", "admin", "api"];
/** Why `id` isn't an entry id hydrowf-core takes, or null; `what` names the entry in the message. */
export function entryIdProblem(id, what = "pipeline") {
  const rule = `the ${what} needs an id <namespace>/<name>: lowercase letters, digits and -, a name may also hold .`;
  if (typeof id !== "string" || !ENTRY_ID.test(id)) return rule;
  const [namespace, name] = id.split("/");
  if (RESERVED_NAMESPACES.includes(namespace)) return `the namespace ${namespace} is reserved`;
  if (["..", ".-", "-."].some((seq) => name.includes(seq))) return 'a name holds no "..", ".-" or "-."';
  return null;
}
export const SEMVER = /^\d+\.\d+\.\d+$/;                 // SemVer; at most 32
export const PORT_NAME = /^[a-z_][a-z0-9_]*$/;
export const LINKABLE_OUTPUT = ["file", "directory"];
export const DATA_PORT = ["file", "directory", "dataset"];
export const BLOCK_PORT = [...DATA_PORT, "config"];     // the inputs a block (data or config) can feed
export const key = (ref) => `${ref.id}@${ref.version}`;
import { readTags } from "./ids.js";

export const isLink = (src) => src != null && "step" in src;
export const isRunInput = (src) => src != null && "input" in src;

export const emptyDraft = () => ({ id: "", version: "0.1.0", title: "", description: "", tags: [], steps: [], inputs: {},
                                   layout: {}, results: [], data: [], labels: {} });

const semverKey = (v) => String(v).split(".").map((n) => n.padStart(10, "0")).join(".");
export const byVersion = (a, b) => (semverKey(a.version) < semverKey(b.version) ? -1 : semverKey(a.version) > semverKey(b.version) ? 1 : 0);

/** Where a datatype's data sits in a step's work folder (its `holds`): "ngen-run/" for a directory, the name for a
 *  file; null when the datatype does not say. */
export function holdsLabel(datatype) {
  const holds = datatype?.holds;
  return holds ? `${holds.name}${holds.kind === "directory" ? "/" : ""}` : null;
}

/** The datatype a step writes to its tool's `output`: the step's choice, else the port's first format. */
export function chosenFormat(step, port) {
  return step.formats?.[port.name] ?? port.formats?.[0] ?? port.data ?? null;
}

// ---- hydrowf-core's checks, in JavaScript

const VALUE_TYPES = { string: "string", enum: "string", int: "int", float: "number", boolean: "boolean" };

export const MAX_ITEMS = 32;              // a `many` port's list: 1 to MAX_ITEMS items (models/entries.py)

/** Why `value` can't be a constant of `port` (models/entries.py param_value_problem), or null: a `many` port takes
 *  a list of 1 to MAX_ITEMS items, each checked as one value. A pattern JavaScript can't compile (lookarounds
 *  aren't Rust's either, but some syntax differs) is left to the registry. */
export function valueProblem(port, value) {
  if (!port.many) return Array.isArray(value) ? `${JSON.stringify(value)} is a list, the parameter takes one ${port.type}` : itemProblem(port, value);
  if (!Array.isArray(value)) return `${JSON.stringify(value)} is not a list of ${port.type}`;
  if (value.length < 1 || value.length > MAX_ITEMS) return `a list of ${value.length} items: it takes 1 to ${MAX_ITEMS}`;
  for (const item of value) {
    const problem = itemProblem(port, item);
    if (problem) return `item ${problem}`;
  }
  return null;
}

function itemProblem(port, value) {
  const want = VALUE_TYPES[port.type];
  if (!want) return `a ${port.type} parameter can't take a constant`;
  const ok = want === "string" ? typeof value === "string"
    : want === "boolean" ? typeof value === "boolean"
      : want === "int" ? Number.isSafeInteger(value) : typeof value === "number" && Number.isFinite(value);
  if (!ok && want === "int" && Number.isInteger(value)) return `${value} is too large for this page to send exactly`;
  if (!ok) return `${JSON.stringify(value)} is not a ${port.type}`;
  if (typeof value === "string" && /[{}$\x00-\x1f]/.test(value)) {          // as core: Argo reads {{...}} in args
    return `${JSON.stringify(value)} can't hold {, }, $ or control characters`;
  }
  if (port.type === "enum" && !port.symbols.includes(value)) return `${JSON.stringify(value)} is not one of ${port.symbols.join(", ")}`;
  if (port.pattern != null) {
    let re = null;
    try { re = new RegExp(`^(?:${port.pattern})$`); } catch { /* left to the registry */ }
    if (re && (!/^[\x00-\x7f]*$/.test(value) || !re.test(value))) {   // the pattern itself: the field's tooltip
      return value === "" ? "needs a value" : `${JSON.stringify(value)} isn't in the form this input takes`;
    }
  }
  return null;
}

const ofKind = (entries, kind) => entries.filter((l) => l.kind === kind);
const PLACE = { stac: "location", external: "url", iceberg: "tables" };

/** Why `data` doesn't fit its datatype (registry/validate.py data_problem): the datatype isn't registered, or the
 *  place isn't the one its driver reads. */
export function dataProblem(data, datatypes) {
  const datatype = datatypes.find((t) => t.id === data.type?.id && t.version === data.type?.version);
  if (!datatype) return `type ${data.type?.id}@${data.type?.version} is not a registered datatype`;
  const driver = datatype.storage?.driver;
  const place = PLACE[driver];
  if (place && data[place] == null) {
    const given = Object.values(PLACE).find((name) => data[name] != null) ?? "place";
    return `${datatype.id} is ${driver} data, which is at a \`${place}\`, not a \`${given}\``;
  }
  if (driver === "stac" && datatype.storage.archive === "tgz" && !data.location.endsWith(".tgz")) {
    return `${datatype.id} keeps each copy as one .tgz, so its location ends in .tgz, not ${JSON.stringify(data.location)}`;
  }
  if (driver === "iceberg") {
    const want = Object.keys(datatype.storage.tables ?? {}).sort();
    const have = Object.keys(data.tables).sort();
    if (have.join(",") !== want.join(",")) return `its tables ${JSON.stringify(have)} are not ${datatype.id}'s ${JSON.stringify(want)}`;
  }
  return null;
}

/** Why hosted data at `location` can't feed a `portType` port (validate.py hosted_problem): Argo stages it as the
 *  file or directory the location names (a "/"-ended key, or one .tgz, is a directory); a dataset port reads
 *  files in place, so never a .tgz. */
export function hostedProblem(dataId, location, portType, archive = "none") {
  if (portType === "dataset") return archive === "tgz" ? `data ${dataId} is one .tgz (${location}): a dataset parameter reads files in place, not a .tgz` : null;
  const kind = location.endsWith("/") || archive === "tgz" ? "directory" : "file";
  return kind === portType ? null : `data ${dataId} is a ${kind} (${location}), the parameter wants a ${portType}`;
}

/** Why data source `data` can't feed `port` of `tool` (registry/validate.py data_input_problem), or null.
 *  `dataSources`: the registry's data sources and datatypes (required: without the datatypes nothing fits). */
export function dataSourceProblem(port, data, tool, dataSources) {
  if (!DATA_PORT.includes(port.type)) return `a ${port.type} parameter can't take a data source`;
  if (!data || data.kind !== "data") return "that data source isn't in the registry";
  if (port.data !== data.type?.id) return `data ${data.id} is ${data.type?.id}, the parameter wants ${port.data}`;
  const datatypes = ofKind(dataSources, "datatype");
  const problem = dataProblem(data, datatypes);
  if (problem) return `data ${data.id}: ${problem}`;
  const storage = datatypes.find((t) => t.id === data.type.id && t.version === data.type.version).storage;
  if (storage.driver === "external") {
    if (port.type !== "dataset") return `external data ${data.id} is read in place: it feeds a dataset parameter, not a ${port.type} parameter`;
    if (!tool.network) return `external data ${data.id} is read from the internet: ${tool.id} must declare network: true`;
    return null;
  }
  if (storage.driver === "stac") return hostedProblem(data.id, data.location, port.type, storage.archive);
  if (port.type !== "dataset") return `${storage.driver} data ${data.id} is read in place: it feeds a dataset parameter, not a ${port.type} parameter`;
  return null;
}

/** The schema versions a config fed to `port` may follow (hydrowf-core models.accepted_schemas): a config port's
 *  `schemas`, or the one a file port's datatype names (its newest version's `config_schema`, written into the
 *  step as the file); null when `port` takes no config. */
export function acceptedSchemas(port, dataSources = []) {
  if (port.type === "config") return port.schemas ?? [];
  if (port.type !== "file") return null;
  const datatype = dataSources.filter((d) => d.kind === "datatype" && d.id === port.data).sort(byVersion).at(-1);
  return datatype?.config_schema ? [datatype.config_schema] : null;
}

/** Why `config` can't feed `port`, or null: a config port takes the configs of the schema versions it lists, the
 *  pinned versions only (hydrowf-core argo.step_config), a file port those of its datatype's schema. */
export function configProblem(port, config, dataSources = []) {
  const accepted = acceptedSchemas(port, dataSources);
  if (!accepted) {
    return port.type === "file" ? `a file parameter takes a config only when its datatype names a schema (${port.data} names none)`
      : `a ${port.type} parameter can't take a config`;
  }
  if (!config || config.kind !== "config") return "that config isn't in the registry";
  const takes = accepted.map(key);
  if (!takes.includes(key(config.type))) return `config ${config.id} follows ${key(config.type)}, the parameter takes ${takes.join(" or ")}`;
  return null;
}

/** The configs `port` can take: by id, then oldest version first. */
export function configChoices(port, dataSources) {
  if (!acceptedSchemas(port, dataSources)) return [];
  return ofKind(dataSources, "config").filter((c) => !configProblem(port, c, dataSources))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : byVersion(a, b)));
}

/** The data a run input `spec` (a published pipeline input) can be given, from /ogc's /data answers: hosted data
 *  of its datatype, as {s3, label}, by label. A file or directory input takes the s3:// address; none for others. */
export function runDataChoices(spec, data) {
  if (!spec || !["file", "directory"].includes(spec.type) || !spec.data) return [];
  return (data ?? []).filter((d) => d.s3 && d.type?.id === spec.data)
    .map((d) => ({ s3: d.s3, label: `${d.title || d.id} (${d.id}@${d.version})` }))
    .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
}

/** A config's "<id>@<version>" as a name: "<name>_<version>", dots as dashes (hydrowf-core argo.config_label),
 *  for an input that /ogc says is named after it (x-hydrowf-default-from); "" when it isn't a config's. */
export function configLabel(ref) {
  const match = /^[a-z0-9-]+\/([a-z0-9.-]+)@([0-9]+\.[0-9]+\.[0-9]+)$/.exec(ref ?? "");
  return match ? `${match[1]}_${match[2]}`.replaceAll(".", "-") : "";
}

/** The configs a run input takes, as "<id>@<version>": `refs` is its x-hydrowf-schemas from /ogc's description
 *  ("<schema id>@<version>"), so the Run dialog offers what the step panel would. */
export function runConfigChoices(refs, dataSources) {
  const schemas = refs.map((ref) => ({ id: ref.slice(0, ref.lastIndexOf("@")), version: ref.slice(ref.lastIndexOf("@") + 1) }));
  return configChoices({ type: "config", schemas }, dataSources).map(key);
}

/** The data sources `port` of `tool` can take (their type is the port's datatype): copies of one datatype under
 *  several ids, so by id, then oldest version first. */
export function dataChoices(port, tool, dataSources) {
  return ofKind(dataSources, "data").filter((d) => d.type?.id === port.data && !dataSourceProblem(port, d, tool, dataSources))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : byVersion(a, b)));
}

/** Why the output `from` can't feed the input `to`, ignoring what feeds `to` now (validate.py source_problem):
 *  only file and directory outputs link; a link carries the datatype its step chose, and fits a port of the same
 *  type and datatype, or a dataset port of that datatype, read in place unless the datatype's newest version keeps
 *  outputs as one .tgz (linked_read_problem). */
export function linkFit(draft, tools, from, to, dataSources = []) {
  const source = draft.steps.find((s) => s.name === from.step);
  const target = draft.steps.find((s) => s.name === to.step);
  if (!source || !target) return "that step doesn't exist";
  const output = tools[key(source.tool)]?.outputs.find((o) => o.name === from.output);
  const port = tools[key(target.tool)]?.inputs.find((p) => p.name === to.port);
  if (!output) return `${from.step} has no output ${from.output}`;
  if (!port) return `${to.step} has no input ${to.port}`;
  if (!LINKABLE_OUTPUT.includes(output.type)) return `${from.step}.${from.output} is a ${output.type} output`;
  const data = chosenFormat(source, output);
  if (port.type === "dataset" && data === port.data) {
    const newest = ofKind(dataSources, "datatype").filter((d) => d.id === data).sort(byVersion).at(-1);   // render stores by it
    if (newest?.storage?.driver === "stac" && newest.storage.archive === "tgz") {
      return `${from.step}.${from.output} is stored as one .tgz (${data}): a dataset parameter can't read it in place`;
    }
    return null;
  }
  if (output.type !== port.type || data !== port.data) {
    return `${from.step}.${from.output} is ${output.type} of ${data}; ${to.step}.${to.port} wants ` +
      `${port.type}${port.data ? ` of ${port.data}` : ""}`;
  }
  return null;
}

/** Is there a path of links from step `from` to step `to`? */
function reaches(draft, from, to) {
  const seen = new Set();
  const stack = [from];
  while (stack.length) {
    const name = stack.pop();
    if (name === to) return true;
    if (seen.has(name)) continue;
    seen.add(name);
    for (const s of draft.steps) {
      if (Object.values(s.inputs).some((src) => isLink(src) && src.step === name)) stack.push(s.name);
    }
  }
  return false;
}

/** Why a new link from `from` to `to` can't be made, or null: linkFit, and no self link, no second link into
 *  one input, no cycle (Pipeline.order). */
export function linkProblem(draft, tools, from, to, dataSources = []) {
  if (from.step === to.step) return "a step can't feed itself";
  const target = draft.steps.find((s) => s.name === to.step);
  if (target && isLink(target.inputs[to.port])) return `${to.step}.${to.port} is already linked`;
  const unfit = linkFit(draft, tools, from, to, dataSources);
  if (unfit) return unfit;
  if (reaches(draft, to.step, from.step)) return "that link would make a cycle";
  return null;
}

/** The step outputs that could feed `to` now: "step.output" names, for choosing a link without a pointer. */
export function linkChoices(draft, tools, to, dataSources = []) {
  const unlinked = { ...draft, steps: draft.steps.map((s) => (s.name === to.step ? { ...s, inputs: { ...s.inputs, [to.port]: null } } : s)) };
  return draft.steps.flatMap((s) => (tools[key(s.tool)]?.outputs ?? [])
    .filter((o) => !linkProblem(unlinked, tools, { step: s.name, output: o.name }, to, dataSources))
    .map((o) => `${s.name}.${o.name}`));
}

// ---- edits

function stepName(draft, tool) {
  const base = (tool.id.split("/").pop().replace(/[^a-z0-9-]/g, "-").replace(/^[^a-z]+/, "") || "step").slice(0, 36);
  const taken = new Set(draft.steps.map((s) => s.name));
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
  return name;
}

export function addStep(draft, tool, at = { x: 40, y: 40 }) {
  const name = stepName(draft, tool);
  const step = { name, tool: { id: tool.id, version: tool.version }, inputs: {}, formats: {} };
  const results = [...draft.results, ...tool.outputs.filter((o) => LINKABLE_OUTPUT.includes(o.type))
    .map((o) => `${name}.${o.name}`)];                    // kept until something reads them
  return { draft: { ...draft, steps: [...draft.steps, step], layout: { ...draft.layout, [name]: { ...at } },
                    results }, name };
}

export function removeStep(draft, name) {
  const steps = draft.steps.filter((s) => s.name !== name).map((s) => ({
    ...s,
    inputs: Object.fromEntries(Object.entries(s.inputs).filter(([, src]) => !(isLink(src) && src.step === name))),
  }));
  const { [name]: _gone, ...layout } = draft.layout;
  return { ...draft, steps, layout, results: draft.results.filter((r) => !r.startsWith(`${name}.`)) };
}

/** Why `name` can't name a step (core's StepName), or null. */
export const stepNameProblem = (name) => (STEP_NAME.test(name) && name.length <= 40 ? null
  : "a step name is lowercase letters, digits and -, starting with a letter, at most 40");

/** The draft with step `from` named `to`: what reads its outputs, its place on the canvas and its kept results
 *  follow it. Throws with the problem. */
export function renameStep(draft, from, to) {
  if (to === from) return draft;
  const problem = stepNameProblem(to) ?? (draft.steps.some((s) => s.name === to) ? `there is already a step named ${to}` : null);
  if (problem) throw new Error(problem);
  const index = draft.steps.findIndex((s) => s.name === from);   // the one step: an imported draft may repeat a name
  const steps = draft.steps.map((s, i) => ({
    ...s, name: i === index ? to : s.name,
    inputs: Object.fromEntries(Object.entries(s.inputs).map(([port, src]) => [port, isLink(src) && src.step === from ? { ...src, step: to } : src])),
  }));
  const { [from]: at, ...layout } = draft.layout;
  return { ...draft, steps, layout: at ? { ...layout, [to]: at } : layout,
           results: draft.results.map((r) => (r.startsWith(`${from}.`) ? `${to}${r.slice(from.length)}` : r)) };
}

export function moveStep(draft, name, x, y) {
  return { ...draft, layout: { ...draft.layout, [name]: { x: Math.round(x), y: Math.round(y) } } };
}

function withStep(draft, name, change) {
  return { ...draft, steps: draft.steps.map((s) => (s.name === name ? change(s) : s)) };
}

/** A step input's source; null removes it (the tool's default, if any, applies). */
export function setSource(draft, name, port, source) {
  return withStep(draft, name, (s) => {
    const inputs = { ...s.inputs };
    if (source == null) delete inputs[port];
    else inputs[port] = source;
    return { ...s, inputs };
  });
}

export function setFormat(draft, name, output, dataId) {
  return withStep(draft, name, (s) => ({ ...s, formats: { ...s.formats, [output]: dataId } }));
}

export function setResult(draft, name, output, kept) {
  const id = `${name}.${output}`;
  const results = draft.results.filter((r) => r !== id);
  return { ...draft, results: kept ? [...results, id] : results };
}

/** The draft with the link; a value or data source set on that input is replaced. Throws with the problem. */
export function link(draft, tools, from, to, dataSources = []) {
  const problem = linkProblem(draft, tools, from, to, dataSources);
  if (problem) throw new Error(problem);
  const linked = setSource(draft, to.step, to.port, { step: from.step, output: from.output });
  return setResult(linked, from.step, from.output, false);     // read by the next step: no longer kept by default
}

/** Every link: {from: {step, output}, to: {step, port}}. */
export function links(draft) {
  return draft.steps.flatMap((s) => Object.entries(s.inputs)
    .filter(([, src]) => isLink(src))
    .map(([port, src]) => ({ from: { step: src.step, output: src.output }, to: { step: s.name, port } })));
}

// ---- the pipeline JSON

const PORT_FIELDS = ["type", "data", "schemas", "symbols", "many", "pattern", "optional", "default", "default_from",
                     "description"];

/** The port a run is asked for: a file port that takes a config (acceptedSchemas) is asked for a config of its
 *  schema, as the run picks a saved one (hydrowf-core writes it into the step as the file). */
function askedAs(port, dataSources) {
  const schemas = port.type === "file" ? acceptedSchemas(port, dataSources) : null;
  if (!schemas) return port;
  const { data: _data, pattern: _pattern, formats: _formats, ...rest } = port;
  return { ...rest, type: "config", schemas };
}

function portSpec(name, port) {
  const spec = { name };
  for (const f of PORT_FIELDS) {
    const v = port[f];
    const empty = v === undefined || v === null || ((f === "optional" || f === "many") && v === false) || (f === "description" && v === "") ||
      (Array.isArray(v) && !v.length);                       // a default of false or "" is a real default: kept
    if (!empty) spec[f] = v;
  }
  return spec;
}

/** Each step input asked when the pipeline runs, with the pipeline input it reads: a named one keeps its name
 *  (and its spec, from draft.inputs when it came from a published pipeline); a new one is named after its port,
 *  or step_port when that name is taken. A value set on a step is asked too, with that value as its default:
 *  changing it is a run's choice, not a new pipeline version. */
function runInputs(draft, tools) {
  const asked = [];
  for (const s of draft.steps) {
    for (const [name, src] of Object.entries(s.inputs)) {
      const port = tools[key(s.tool)]?.inputs.find((p) => p.name === name);
      if (isRunInput(src) && port) {
        const named = typeof src.input === "string" ? src.input : null;
        asked.push({ step: s.name, port, named, published: named !== null });
      } else if (src && "value" in src && port && VALUE_TYPES[port.type]) {   // as core: no constant files
        asked.push({ step: s.name, port, named: null, published: false, value: src.value });
      }
    }
  }
  const taken = new Set(asked.filter((a) => a.named).map((a) => a.named));   // a left-over published name nothing reads is free
  const fresh = asked.filter((x) => !x.named);
  const sharing = new Map();                                 // port name -> how many new inputs want it (counted first)
  for (const a of fresh) sharing.set(a.port.name, (sharing.get(a.port.name) ?? 0) + 1);
  for (const a of fresh) {
    let name = sharing.get(a.port.name) > 1 || taken.has(a.port.name) ? `${a.step.replace(/-/g, "_")}_${a.port.name}` : a.port.name;
    for (let i = 2; taken.has(name); i++) name = `${a.step.replace(/-/g, "_")}_${a.port.name}_${i}`;
    taken.add(name);
    a.named = name;
  }
  return asked;
}

/** The hydrowf-core Pipeline JSON for the registry. Run inputs become the pipeline's inputs (the tool port,
 *  without its `path`, or the published spec); kept outputs its outputs, named by the output when that is
 *  unique, else step-output. Inputs naming a port the tool doesn't have are left out (problems() says so). */
export function toPipeline(draft, tools, dataSources = []) {
  const asked = runInputs(draft, tools);
  const specs = new Map();
  for (const a of asked) {
    if (!specs.has(a.named)) {
      specs.set(a.named, a.published && draft.inputs?.[a.named] ? { ...draft.inputs[a.named], name: a.named }
        : "value" in a ? { ...portSpec(a.named, a.port), default: a.value } : portSpec(a.named, askedAs(a.port, dataSources)));
    }
  }
  for (const a of asked) {                                 // its config input replaced by a block: the tool's own spec
    if (specs.get(a.named)?.default_from && !specs.has(specs.get(a.named).default_from)) {
      specs.set(a.named, portSpec(a.named, askedAs(a.port, dataSources)));
    }
  }
  const steps = draft.steps.map((s) => {
    const tool = tools[key(s.tool)];
    const inputs = {};
    for (const [port, src] of Object.entries(s.inputs)) {
      if (tool && !tool.inputs.some((p) => p.name === port)) continue;
      const run = asked.find((a) => a.step === s.name && a.port.name === port);
      inputs[port] = run ? { input: run.named } : src;
    }
    return { name: s.name, tool: { ...s.tool }, inputs, ...(Object.keys(s.formats ?? {}).length ? { formats: { ...s.formats } } : {}),
             ...(s.for_each && specs.has(s.for_each) ? { for_each: s.for_each } : {}) };   // once per config of it; a block: once
  });
  const outputs = {};
  for (const r of draft.results) {
    const [step, output] = r.split(".");
    const name = draft.results.filter((x) => x.split(".")[1] === output).length > 1 ? `${step}-${output}` : output;
    outputs[name] = { step, output };
  }
  const read = new Set(steps.flatMap((s) => Object.values(s.inputs).filter(blockKind).map(blockKey)));   // core refuses a label nothing reads
  const labels = Object.fromEntries(Object.entries(draft.labels ?? {}).filter(([k]) => read.has(k)));
  return { kind: "pipeline", id: draft.id, version: draft.version, title: draft.title,
           description: draft.description, visibility: "owner", inputs: [...specs.values()], steps, outputs,
           ...(Object.keys(labels).length ? { labels } : {}),             // none: a registry before labels takes it
           ...(draft.tags?.length ? { tags: [...draft.tags] } : {}) };          // none: a registry before labels takes it
}

/** The values set on steps, by the pipeline input each is published as: a run's prefilled answers. */
export function runValues(draft, tools) {
  return Object.fromEntries(runInputs(draft, tools).filter((a) => "value" in a).map((a) => [a.named, a.value]));
}

/** What a run needs published: steps, links, blocks, inputs and outputs, without the inputs' defaults (values a
 *  run sends), titles or labels. Equal shapes run alike given the same answers. With `defaults`, the defaults too:
 *  equal when hydrowf-core's run_hash is (what a draft run recorded). */
export function pipelineShape(draft, tools, dataSources = [], { defaults = false } = {}) {
  const { inputs, steps, outputs } = toPipeline(draft, tools, dataSources);
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));   // not set order
  const spec = ({ default: value, ...rest }) => (defaults && value !== undefined ? { ...rest, default: value } : rest);
  return JSON.stringify({ inputs: inputs.map(spec).sort((a, b) => (a.name < b.name ? -1 : 1)),
                          steps: steps.map((s) => ({ ...s, inputs: sorted(s.inputs) })), outputs: sorted(outputs) });
}

/** How Run runs `draft`, whose pipelineShape() is `shape`: "published" (by its id@version) when it is that version
 *  as published (opened read-only, or unchanged since published from here: same id, version and shape; changed
 *  values alone are a run's answers), else "draft" (its pipeline sent, nothing published). */
export function runsAs(draft, shape) {
  const p = draft.published;
  return draft.readOnly || (p?.id === draft.id && p.version === draft.version && p.shape === shape) ? "published" : "draft";
}

/** `version` of pipeline `id`, or, when `pipelines` (the registry's) already hold it, the patch after the newest
 *  version of `id` there: a version Publish can take. */
export function nextVersion(id, version, pipelines = []) {
  const mine = pipelines.filter((p) => p.id === id);
  if (!mine.some((p) => p.version === version)) return version;
  const [major, minor, patch] = [...mine].sort(byVersion).at(-1).version.split(".").map(Number);
  return `${major}.${minor}.${patch + 1}`;
}

/** The pipeline published from here that runs what draft run `job` ({id, hash}) ran, as {id, version}: a draft
 *  opened from a run of the same pipeline (its run hash) and published unchanged (published.ran, set by Publish);
 *  null when there is none. A record from before the hash names the job instead. */
export function ranAs(drafts, job) {
  const d = Object.values(drafts).find((x) => x?.published?.ran && [job.hash, job.id].includes(x.published.ran));
  return d ? { id: d.published.id, version: d.published.version } : null;
}

/** What fed each input of a run's step, from the draft of the version it ran (fromPipeline) and the values the run
 *  recorded (null for a run from before the record): [{port, text, note}]. A run input the run didn't record shows
 *  its published default, said so. */
export function runStepInputs(draft, step, recorded, branch = null) {
  const shown = (v) => (v == null ? "not set" : Array.isArray(v) ? v.join(" ") : String(v));
  const s = draft.steps.find((x) => x.name === (branch?.step ?? step));     // a copy runs its step's inputs
  // `config`: the config (id@version) that fed the input, when one did, so its value can be shown
  const fed = (name, v) => (draft.inputs?.[name]?.type === "config" && typeof v === "string" ? { config: v } : {});
  return Object.entries(s?.inputs ?? {}).map(([port, src]) => {
    if (isRunInput(src)) {
      const name = src.input;                                               // published: always a name
      if (branch && Array.isArray(recorded?.[name])) {
        return { port, text: branch.config, note: `run input ${name}: this branch's`, config: branch.config };
      }
      if (branch && recorded?.[name] == null && draft.inputs?.[name]?.default_from) {
        return { port, text: configLabel(branch.config), note: `run input ${name}: named after this branch's config` };
      }
      if (recorded && Object.hasOwn(recorded, name)) {
        return { port, text: shown(recorded[name]), note: `run input ${name}`, ...fed(name, recorded[name]) };
      }
      const given = draft.inputs?.[name]?.default;
      return { port, text: shown(given), note: `run input ${name}: published default, not recorded`, ...fed(name, given) };
    }
    if ("value" in src) return { port, text: shown(src.value), note: "fixed in the pipeline" };
    if ("step" in src) return { port, text: `${src.step}.${src.output}`, note: "linked" };
    const k = blockKey(src);
    return { port, text: draft.labels?.[k] || k, note: blockKind(src), ...(blockKind(src) === "config" ? { config: k } : {}) };
  });
}

/** A job's step statuses as the canvas draws them: a step the run made once per config (`branches`, /ogc's
 *  {"<step>-<n>": {step, config}}) shows one status for all its copies, and `copies` says how many it made. */
export function foldStatuses(steps, branches) {
  const statuses = {};
  const copies = {};
  const of = {};                                             // drawn step -> its copies' statuses
  for (const [name, status] of Object.entries(steps ?? {})) {
    const step = branches?.[name]?.step;
    if (step) (of[step] ??= []).push(status);
    else statuses[name] = status;
  }
  for (const [step, all] of Object.entries(of)) {
    statuses[step] = combinedStatus(all);
    copies[step] = all.length;
  }
  return { statuses, copies };
}

/** One status for a step's copies, each one of pending, running, successful, failed, skipped, cached. */
export function combinedStatus(all) {
  // the first one any copy has: a failure shows at once, and successful only when every copy is
  return ["failed", "running", "pending", "skipped", "cached", "successful"].find((s) => all.includes(s)) ?? all[0];
}

/** A published pipeline opened as a draft: its inputs keep their names and specs, its outputs stay kept. */
export function fromPipeline(pipeline) {
  const steps = pipeline.steps.map((s) => ({
    name: s.name, tool: { ...s.tool }, formats: { ...(s.formats ?? {}) },
    inputs: Object.fromEntries(Object.entries(s.inputs ?? {}).map(([port, src]) => [port, { ...src }])),
    ...(s.for_each ? { for_each: s.for_each } : {}),
  }));
  const inputs = Object.fromEntries((pipeline.inputs ?? []).map((p) => [p.name, { ...p }]));
  const results = Object.values(pipeline.outputs ?? {}).map((l) => `${l.step}.${l.output}`);
  return arrange({ id: pipeline.id, version: pipeline.version, title: pipeline.title ?? "",
                   description: pipeline.description ?? "", tags: [...(pipeline.tags ?? [])], steps, inputs, layout: {}, results, data: [],
                   labels: { ...(pipeline.labels ?? {}) } });
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const SCALAR = (v) => ["string", "number", "boolean"].includes(typeof v);

/** Whether `src` is one of hydrowf-core's five Source shapes (extra keys are refused there, so here too). */
export function isSource(src) {
  if (!isObject(src)) return false;
  const keys = Object.keys(src).sort().join(",");
  if (keys === "value") return SCALAR(src.value) || (Array.isArray(src.value) && src.value.every(SCALAR));   // core's Value
  if (keys === "input") return src.input === true || (typeof src.input === "string" && PORT_NAME.test(src.input));
  if (keys === "output,step") return typeof src.step === "string" && typeof src.output === "string";
  if (keys === "data" || keys === "config") {
    const ref = src[keys];
    return isObject(ref) && typeof ref.id === "string" && typeof ref.version === "string";
  }
  return false;
}

/** A draft as it is stored or imported, checked and completed; throws Error when it isn't one. */
export function normalizeDraft(raw) {
  if (!isObject(raw) || !Array.isArray(raw.steps)) throw new Error("not a draft");
  const text = (v) => (typeof v === "string" ? v : "");
  const steps = raw.steps.map((s) => {
    if (!isObject(s) || typeof s.name !== "string" || !isObject(s.tool) || typeof s.tool.id !== "string" ||
        typeof s.tool.version !== "string") throw new Error("a step needs a name and a tool");
    const inputs = isObject(s.inputs) ? Object.fromEntries(Object.entries(s.inputs).filter(([, v]) => isSource(v))) : {};
    return { name: s.name, tool: { id: s.tool.id, version: s.tool.version }, inputs,
             formats: isObject(s.formats) ? { ...s.formats } : {},
             ...(typeof s.for_each === "string" && s.for_each ? { for_each: s.for_each } : {}) };
  });
  const data = Array.isArray(raw.data) ? [...new Set(raw.data.filter((k) => typeof k === "string" && /^[^@]+@[^@]+$/.test(k)))] : [];
  const layout = {};
  for (const name of [...steps.map((s) => s.name), ...dataBlocks({ steps, data }).map(blockId)]) {
    const at = isObject(raw.layout) ? raw.layout[name] : null;
    layout[name] = isObject(at) && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: at.x, y: at.y } : { x: 40, y: 40 };
  }
  const results = Array.isArray(raw.results) ? raw.results.filter((r) => typeof r === "string" && r.includes(".")) : [];
  const labels = isObject(raw.labels) ? Object.fromEntries(Object.entries(raw.labels).filter(([k, v]) =>
    /^[^@]+@[^@]+$/.test(k) && typeof v === "string" && v.trim() === v && v && !labelProblem(v))) : {};
  const published = isObject(raw.published) && ["id", "version", "shape"].every((f) => typeof raw.published[f] === "string")
    ? { id: raw.published.id, version: raw.published.version, shape: raw.published.shape,
        ...(typeof raw.published.ran === "string" && raw.published.ran ? { ran: raw.published.ran } : {}) } : undefined;
  const fromRun = isObject(raw.fromRun) && typeof raw.fromRun.job === "string" && raw.fromRun.job && typeof raw.fromRun.shape === "string"
    ? { job: raw.fromRun.job, shape: raw.fromRun.shape,                   // opened from a draft run: Publish names it
        ...(typeof raw.fromRun.hash === "string" && raw.fromRun.hash ? { hash: raw.fromRun.hash } : {}) } : undefined;
  // as the tags field reads them (lower case, each once); one core refuses stays, for problems() to say
  const tags = Array.isArray(raw.tags) ? readTags(raw.tags.filter((t) => typeof t === "string").join(" ")).tags : [];
  return { id: text(raw.id), version: text(raw.version) || "0.1.0", title: text(raw.title), description: text(raw.description),
           tags, steps, inputs: isObject(raw.inputs) ? raw.inputs : {}, layout, results, data, labels, ...(published ? { published } : {}),
           ...(fromRun ? { fromRun } : {}),
           ...(raw.readOnly === true ? { readOnly: true, ...(typeof raw.owner === "string" ? { owner: raw.owner } : {}) } : {}) };
}

/** What the registry would refuse that the editor can see: hints before publishing. */
export function problems(draft, tools, dataSources = []) {
  const found = [];
  const idProblem = entryIdProblem(draft.id);
  if (idProblem) found.push(idProblem);
  if (!SEMVER.test(draft.version) || draft.version.length > 32) found.push("the version is three numbers, like 0.1.0");
  if (!draft.title.trim()) found.push("the pipeline needs a title");
  if (draft.title.length > 200) found.push("the title is at most 200 characters");
  if (draft.description.length > 10000) found.push("the description is at most 10000 characters");
  const tagProblem = readTags((draft.tags ?? []).join(" ")).problem;
  if (tagProblem) found.push(tagProblem);
  if (!draft.steps.length) found.push("add at least one step");
  const dataByKey = new Map(dataSources.map((d) => [key(d), d]));
  const names = draft.steps.map((s) => s.name);
  for (const name of new Set(names.filter((n, i) => names.indexOf(n) !== i))) found.push(`step name ${name} is used twice`);
  for (const s of draft.steps) {
    const tool = tools[key(s.tool)];
    if (!tool) { found.push(`${s.name}: tool ${key(s.tool)} isn't in the registry`); continue; }
    if (stepNameProblem(s.name)) found.push(`${s.name}: ${stepNameProblem(s.name)}`);
    const ports = new Map(tool.inputs.map((p) => [p.name, p]));
    for (const name of Object.keys(s.inputs)) if (!ports.has(name)) found.push(`${s.name}: ${tool.id} has no input ${name}`);
    for (const port of tool.inputs) {
      const src = s.inputs[port.name];
      if (src == null) {
        if (!port.optional && port.default == null) found.push(`${s.name}: ${port.name} is required: give it a source on the step, or ask for it at run`);
      } else if ("value" in src) {
        const problem = valueProblem(port, src.value);
        if (problem) found.push(`${s.name}.${port.name}: ${problem}`);
      } else if ("data" in src) {
        const problem = dataSourceProblem(port, dataByKey.get(key(src.data)), tool, dataSources);
        if (problem) found.push(`${s.name}.${port.name}: ${problem}`);
      } else if ("config" in src) {
        const problem = configProblem(port, dataByKey.get(key(src.config)), dataSources);
        if (problem) found.push(`${s.name}.${port.name}: ${problem}`);
      } else if (isLink(src)) {
        const problem = linkFit(draft, tools, { step: src.step, output: src.output }, { step: s.name, port: port.name }, dataSources);
        if (problem) found.push(`${s.name}.${port.name}: ${problem}`);
      }
    }
    for (const [output, data] of Object.entries(s.formats ?? {})) {
      const port = tool.outputs.find((o) => o.name === output);
      if (!port?.formats?.includes(data)) found.push(`${s.name}: ${output} can't be written as ${data}`);
    }
  }
  return found;
}

/** A pipeline's id as /ogc names its process (one URL path segment): hydrowf-core's ogc_id, the first "/" as ":".
 *  studio-a/demo -> studio-a:demo; add "@<version>" for one version. */
export const ogcId = (id) => id.replace("/", ":");

/** The problems (problems()) that belong to the step named `name`, without its name in front:
 *  "run-2.ngen_run: …" becomes "ngen_run: …" for run-2, and is not run's. */
export function stepProblems(problems, name) {
  return problems.filter((p) => p.startsWith(`${name}:`) || p.startsWith(`${name}.`))
                 .map((p) => p.slice(name.length + 1).trimStart());
}

// ---- data blocks: data sources drawn on the canvas, wired into tool inputs. Editor-only: `data` lists the blocks
// placed (fed or not); an input reading data not placed (an imported pipeline) still draws its block. toPipeline
// ignores both.

const BLOCK_KINDS = ["data", "config"];
const blockKind = (src) => (src == null ? null : BLOCK_KINDS.find((k) => k in src) ?? null);   // what a block feeds
const blockKey = (src) => key(src[blockKind(src)]);
export const blockId = (key) => `data:${key}`;               // a block's layout name: never a step name (no ":")

/** The blocks to draw (data sources and configs), "id@version": those placed, then those step inputs read, each
 *  once. Registry ids are unique across kinds, so a key names one entry. */
export function dataBlocks(draft) {
  const fed = draft.steps.flatMap((s) => Object.values(s.inputs).filter(blockKind).map(blockKey));
  return [...new Set([...(draft.data ?? []), ...fed])];
}

/** The inputs blocks feed: [{from: "id@version", to: {step, port}}]. */
export function dataLinks(draft) {
  return draft.steps.flatMap((s) => Object.entries(s.inputs).filter(([, src]) => blockKind(src))
    .map(([port, src]) => ({ from: blockKey(src), to: { step: s.name, port } })));
}

/** The draft with a block for `data` placed at `at` (moved there if it is placed already). */
export function addData(draft, data, at = { x: 40, y: 40 }) {
  const k = key(data);
  return { ...draft, data: (draft.data ?? []).includes(k) ? draft.data : [...(draft.data ?? []), k],
           layout: { ...draft.layout, [blockId(k)]: { x: Math.round(at.x), y: Math.round(at.y) } } };
}

const SPOT_GAP = 24;                                       // between a new node and its neighbours

/** Where a new node `w` wide and `h` tall goes: `want`, kept inside `bounds` ({left, top, right, bottom}: the canvas
 *  on screen, in graph units), else the first place below it, then in the next column, that is clear of every node
 *  already laid out (`sizeOf(name)`: its {w, h}). When nothing on screen is clear, `want` as kept inside. */
export function freeSpot(draft, want, w, h, sizeOf, bounds) {
  const taken = Object.entries(draft.layout ?? {}).map(([name, at]) => ({ ...at, ...sizeOf(name) }));
  const clear = (x, y) => taken.every((t) => x + w + SPOT_GAP <= t.x || t.x + t.w + SPOT_GAP <= x
    || y + h + SPOT_GAP <= t.y || t.y + t.h + SPOT_GAP <= y);
  const inside = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  const start = { x: inside(want.x, bounds.left, bounds.right - w), y: inside(want.y, bounds.top, bounds.bottom - h) };
  for (let x = start.x, first = true; first || x + w <= bounds.right; x += w + SPOT_GAP, first = false) {
    const top = first ? start.y : bounds.top;               // the first column from where it was wanted, the rest from the top
    for (let y = top; y === top || y + h <= bounds.bottom; y += 16) {
      if (clear(x, y)) return { x: Math.round(x), y: Math.round(y) };
    }
  }
  return { x: Math.round(start.x), y: Math.round(start.y) };
}

/** The draft without the block, and without what it fed: those inputs are unset again. */
export function removeData(draft, k) {
  const steps = draft.steps.map((s) => ({
    ...s, inputs: Object.fromEntries(Object.entries(s.inputs).filter(([, src]) => !(blockKind(src) && blockKey(src) === k))),
  }));
  const { [blockId(k)]: _gone, ...layout } = draft.layout;
  const { [k]: _label, ...labels } = draft.labels ?? {};
  return { ...draft, steps, layout, data: (draft.data ?? []).filter((d) => d !== k), labels };
}

/** Why the block `k` can't feed `to` ({step, port}), as the step's form would say; null when it can. */
export function feedProblem(draft, tools, k, to, dataSources = []) {
  const step = draft.steps.find((s) => s.name === to.step);
  const tool = step && tools[key(step.tool)];
  const port = tool?.inputs.find((p) => p.name === to.port);
  if (!port) return `${to.step} has no input ${to.port}`;
  if (isLink(step.inputs[to.port])) return `${to.step}.${to.port} is already linked`;
  const entry = dataSources.find((d) => BLOCK_KINDS.includes(d.kind) && key(d) === k);
  if (entry?.kind === "config") return configProblem(port, entry, dataSources);
  return dataSourceProblem(port, entry, tool, dataSources);
}

/** The draft with block `k` feeding `to`, and placed: where it is, else left of that step. A block then leaves
 *  the canvas only when removed, never because an input stopped reading it. Throws with the problem. */
export function feedData(draft, tools, k, to, dataSources = []) {
  const problem = feedProblem(draft, tools, k, to, dataSources);
  if (problem) throw new Error(problem);
  const [id, version] = k.split("@");
  const kind = dataSources.find((d) => d.kind === "config" && key(d) === k) ? "config" : "data";
  const step = draft.layout[to.step] ?? { x: 300, y: 40 };
  const at = draft.layout[blockId(k)] ?? { x: Math.max(20, step.x - 260), y: step.y };   // on the canvas, not past its edge
  return addData(setSource(draft, to.step, to.port, { [kind]: { id, version } }), { id, version }, at);
}

/** The data slots: one per step output that a link reads or the pipeline keeps, as {id: "step.output", step,
 *  output, data (its datatype, as the step chose), readers: [{step, port}], kept}. Worked out from the links and
 *  results, never stored, so a pipeline saved before slots shows them too. */
export function slots(draft, tools) {
  const all = links(draft);                                // slotted() below says the same: read or kept
  const ids = [...new Set([...all.map((l) => `${l.from.step}.${l.from.output}`), ...draft.results])];
  return ids.flatMap((id) => {
    const [step, output] = id.split(".");
    const s = draft.steps.find((x) => x.name === step);
    if (!s) return [];
    const port = tools[key(s.tool)]?.outputs.find((o) => o.name === output);
    return [{ id, step, output, data: port ? chosenFormat(s, port) : null, kept: draft.results.includes(id),
              readers: all.filter((l) => l.from.step === step && l.from.output === output).map((l) => l.to) }];
  });
}

/** Whether step `step`'s output `output` has a slot: a link reads it or the pipeline keeps it. */
export const slotted = (draft, step, output) => draft.results.includes(`${step}.${output}`)
  || links(draft).some((l) => l.from.step === step && l.from.output === output);

/** The draft with the slot `id` filled by block `k`: every input that read the slot reads `k` instead, and the
 *  block sits at `at`. All or nothing: throws with the first input's problem. */
export function fillSlot(draft, tools, id, k, dataSources = [], at = undefined) {
  const slot = slots(draft, tools).find((s) => s.id === id);
  if (!slot?.readers.length) throw new Error(`nothing reads ${id}: link it to an input first`);
  let next = draft;
  for (const to of slot.readers) next = feedData(setSource(next, to.step, to.port, null), tools, k, to, dataSources);
  const [bid, version] = k.split("@");
  return at ? addData(next, { id: bid, version }, at) : next;
}

/** Why `text` can't label a block (core's Label, once trimmed), or null. */
export const labelProblem = (text) => (text.length > 64 ? "a label is at most 64 characters"
  : /[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]|\p{Cs}/u.test(text) ? "a label is plain text on one line" : null);

/** The draft with block `k` labelled `text` (trimmed), as this pipeline shows it in place of the entry's title;
 *  an empty text clears it. Throws with the problem. */
export function setLabel(draft, k, text) {
  const label = text.trim();
  const problem = labelProblem(label);
  if (problem) throw new Error(problem);
  const { [k]: _old, ...labels } = draft.labels ?? {};
  return { ...draft, labels: label ? { ...labels, [k]: label } : labels };
}

/** The draft with block `from` replaced by `to` (another version, or a copy): what it fed reads `to`, which sits
 *  where `from` sat. For a config saved as a new version from its panel. */
export function replaceBlock(draft, from, to) {
  const [id, version] = to.split("@");
  const steps = draft.steps.map((s) => ({
    ...s, inputs: Object.fromEntries(Object.entries(s.inputs).map(([port, src]) =>
      [port, blockKind(src) && blockKey(src) === from ? { [blockKind(src)]: { id, version } } : src])),
  }));
  const { [blockId(from)]: at, ...layout } = draft.layout;
  const { [from]: label, ...labels } = draft.labels ?? {};                   // the label is the block's: it follows
  return addData({ ...draft, steps, layout, data: (draft.data ?? []).filter((d) => d !== from),
                   labels: label ? { ...labels, [to]: label } : labels }, { id, version }, at);
}

export const BLOCK_H = 58;                                 // a data or config block: two title lines and its id

/** Columns by longest path from a step with no links in (data blocks first); the draft's order within a column. */
export const WIDEST = 390;                                        // a step and its slots (editor.js WIDTH + SLOT_GAP + SLOT_W), for wrapping

export function arrange(draft, height = () => 140, { left = 40, top = 40, columnGap = 420, rowGap = 40, width = Infinity,
                                                      tall = Infinity, bandGap = 60, down = false } = {}) {
  const column = new Map();
  const depth = (name, trail = new Set()) => {
    if (column.has(name)) return column.get(name);
    if (trail.has(name)) return 0;                       // a cycle: the registry refuses it; don't loop here
    trail.add(name);
    const step = draft.steps.find((s) => s.name === name);
    const sources = Object.values(step?.inputs ?? {}).filter(isLink).map((src) => src.step);
    const d = sources.length ? 1 + Math.max(...sources.map((src) => depth(src, trail))) : 0;
    column.set(name, d);
    return d;
  };
  // columns that don't fit `width` wrap onto another band below, left to right again
  const perBand = Math.max(1, Math.floor((width - left + columnGap - WIDEST) / columnGap));
  // a depth's column taller than `tall` goes on in the next column, and the later depths move right of it
  const depths = new Map();                              // depth column -> [{name, h, gap}], in draft order
  const blocks = dataBlocks(draft);
  const shift = blocks.length ? 1 : 0;                   // data blocks take the first column
  const add = (c, item) => depths.set(c, [...(depths.get(c) ?? []), item]);
  for (const k of blocks) add(0, { name: blockId(k), h: BLOCK_H, gap: 36 });
  // a step with no link either way (data included) goes in a grid under the pipeline, not in its first column
  const linked = new Set([...links(draft).flatMap((l) => [l.from.step, l.to.step]), ...dataLinks(draft).map((l) => l.to.step)]);
  const loose = draft.steps.filter((s) => !linked.has(s.name));
  for (const s of draft.steps.filter((s) => linked.has(s.name))) add(depth(s.name) + shift, { name: s.name, h: height(s), gap: rowGap });
  if (down) {                                             // top to bottom: a depth is a row, its steps across
    const layout = {};
    let y = top;
    for (const d of [...depths.keys()].sort((a, b) => a - b)) {
      const row = depths.get(d);
      row.forEach((item, j) => { layout[item.name] = { x: left + j * columnGap, y }; });
      y += Math.max(...row.map((item) => item.h)) + bandGap;
    }
    return { ...draft, layout: looseUnder(layout, y) };
  }
  const placed = [];
  let c = 0;
  for (const d of [...depths.keys()].sort((a, b) => a - b)) {
    let y = 0;
    for (const item of depths.get(d)) {
      if (y && y + item.h > tall) { c++; y = 0; }
      placed.push({ name: item.name, c, y, h: item.h });
      y += item.h + item.gap;
    }
    c++;
  }
  const bandHeight = [];
  for (const p of placed) {
    const band = Math.floor(p.c / perBand);
    bandHeight[band] = Math.max(bandHeight[band] ?? 0, p.y + p.h);
  }
  const bandTop = (band) => top + bandHeight.slice(0, band).reduce((sum, h) => sum + (h ?? 0) + bandGap, 0);
  const layout = Object.fromEntries(placed.map((p) => [p.name, {
    x: left + (p.c % perBand) * columnGap, y: bandTop(Math.floor(p.c / perBand)) + p.y }]));
  return { ...draft, layout: looseUnder(layout, placed.length ? bandTop(bandHeight.length) : top) };

  function looseUnder(layout, y) {                                     // the grid: perBand to a row, from y down
    for (let i = 0; i < loose.length; i += perBand) {
      const row = loose.slice(i, i + perBand);
      row.forEach((s, j) => { layout[s.name] = { x: left + j * columnGap, y }; });
      y += Math.max(...row.map(height)) + rowGap;
    }
    return layout;
  }
}
