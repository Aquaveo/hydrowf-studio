// What a run keeps, and publishing a kept output (hydrowf-ogc docs/ogc.md "Where a job's outputs go, and keeping
// them", "Publishing a kept output"). Pure: main.js draws the forms.
import { LINKABLE_OUTPUT, SEMVER, byVersion, chosenFormat, key, entryIdProblem } from "./pipeline.js";
import { readTags } from "./ids.js";

export const MAX_KEEP = 64;                               // /ogc's limit on outputs kept by one run
export const VISIBILITIES = ["owner", "public"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The step outputs a run of `draft` may keep: every file and directory output, as {ref: "<step>/<output>", step,
 *  output, type}, in step order. A step whose tool isn't known offers none. */
export function keepChoices(draft, tools) {
  return draft.steps.flatMap((step) => (tools[key(step.tool)]?.outputs ?? [])
    .filter((port) => LINKABLE_OUTPUT.includes(port.type))
    .map((port) => ({ ref: `${step.name}/${port.name}`, step: step.name, output: port.name, type: port.type })));
}

/** The execute body: the inputs, and what to keep when anything is. */
export function runBody(inputs, keep = []) {
  return keep.length ? { inputs, keep: [...keep] } : { inputs };
}

const validDay = (text) => DAY.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`))
  && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);      // not 2021-02-30

/** Why the publish form's `fields` ({id, version, title, description, tags, visibility, start, end}: what was typed)
 *  won't do, or null; `what` names the entry in the messages ("config" for the save-as-config form, which has no
 *  period). /ogc and the registry check again. Public data says when it is: without a period, /ogc
 *  reads it from the output's manifest, and refuses (422) when there is none. */
export function publishProblem(fields, what = "data") {
  const idProblem = entryIdProblem(String(fields.id ?? "").trim(), what);
  if (idProblem) return idProblem;
  const version = String(fields.version ?? "").trim();
  if (!SEMVER.test(version) || version.length > 32) return "the version is three numbers: 1.0.0";
  const title = String(fields.title ?? "").trim();
  if (!title) return `the ${what} needs a title`;
  if (title.length > 200) return "the title is at most 200 characters";
  if (!VISIBILITIES.includes(fields.visibility)) return `visibility is ${VISIBILITIES.join(" or ")}`;
  const tagProblem = readTags(fields.tags).problem;
  if (tagProblem) return tagProblem;
  const start = String(fields.start ?? "").trim();
  const end = String(fields.end ?? "").trim();
  if (Boolean(start) !== Boolean(end)) return "a period needs both a start and an end (or neither)";
  if (start && (!validDay(start) || !validDay(end))) return "a period's days are YYYY-MM-DD";
  if (start && start > end) return "the period starts after it ends";
  return null;
}

/** `tags` for a body when any were typed: none sends no key, so an /ogc before tags takes the body. */
function tagged(fields) {
  const { tags } = readTags(fields.tags);
  return tags.length ? { tags } : {};
}

/** The body /ogc's publish takes, from fields publishProblem accepted: a period as whole UTC days. */
export function publishBody(fields) {
  const description = String(fields.description ?? "").trim();
  const start = String(fields.start ?? "").trim();
  return {
    id: String(fields.id).trim(), version: String(fields.version).trim(), title: String(fields.title).trim(),
    visibility: fields.visibility,
    ...(description ? { description } : {}),
    ...tagged(fields),
    ...(start ? { extent: { start_datetime: `${start}T00:00:00Z`, end_datetime: `${String(fields.end).trim()}T00:00:00Z` } } : {}),
  };
}

/** The results of a job that can be saved as configs (hydrowf-ogc "Saving an output as a config"): the pipeline
 *  outputs whose tool writes a file of a datatype naming a config schema (its newest version's `config_schema`), as
 *  [{result, step, output, schema: "<id>@<version>"}] for the ones in `results`. A fan-out copy is the result
 *  `<output>_<n>` of the step `<step>-<n>` (`branches`: copy -> {step}). A tool or datatype not known offers none. */
export function configResults(pipeline, tools, entries, branches, results) {
  const found = [];
  for (const [name, ref] of Object.entries(pipeline?.outputs ?? {})) {
    const step = pipeline.steps.find((s) => s.name === ref.step);
    const port = step && tools[key(step.tool)]?.outputs?.find((o) => o.name === ref.output);
    if (port?.type !== "file") continue;
    const written = chosenFormat(step, port);
    const datatype = entries.filter((e) => e.kind === "datatype" && e.id === written).sort(byVersion).at(-1);
    const schema = datatype?.config_schema;
    if (!schema) continue;
    const copies = Object.entries(branches ?? {}).filter(([, b]) => b?.step === ref.step)
      .map(([copy]) => ({ result: `${name}_${copy.slice(ref.step.length + 1)}`, step: copy }));
    for (const { result, step: ran } of copies.length ? copies : [{ result: name, step: ref.step }]) {
      if (Object.hasOwn(results ?? {}, result)) found.push({ result, step: ran, output: ref.output, schema: `${schema.id}@${schema.version}` });
    }
  }
  return found;
}

/** The body /ogc's save-as-config takes, from fields publishProblem(fields, "config") accepted. */
export function configBody(fields, schema) {
  const description = String(fields.description ?? "").trim();
  return {
    id: String(fields.id).trim(), version: String(fields.version).trim(), title: String(fields.title).trim(),
    visibility: fields.visibility, schema, ...(description ? { description } : {}), ...tagged(fields),
  };
}

// ---- a config added from a file (docs/design/library.md §3): read as text by config-text/, published as an entry

export const MAX_CONFIG_FILE = 2 * 1024 * 1024;           // larger files can't hold a config (256 KB as JSON): not read

/** The schemas a config can follow, for the Add dialog: every version the user can see, by id, newest first. */
export function schemaChoices(entries) {
  return entries.filter((e) => e.kind === "schema").sort((a, b) => (a.id === b.id ? byVersion(b, a) : a.id < b.id ? -1 : 1));
}

/** Why a value read from a file can't be a config, or null: a config is an object of settings. */
export function configValueProblem(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? null
    : "a config is an object of settings ({…}), not a list or a single value";
}

export const SET_BY_STUDIO = ["id", "image", "kind", "version", "visibility", "owner"];   // never the contract's
const ABOUT = ["title", "description", "tags"];                                             // the About fields'

/** A tool entry: the contract (how it runs) with the About fields and the pinned image, which win over anything
 *  the contract holds of theirs. The registry checks it with hydrowf-core's Tool. */
export function toolBody(fields, image, contract) {
  const rest = Object.entries(contract).filter(([key]) => !SET_BY_STUDIO.includes(key) && !ABOUT.includes(key));
  return { ...Object.fromEntries(rest), kind: "tool", ...publishBody(fields), image };
}

/** The entry publishing a config read from a file: the fields publishProblem(fields, "config") accepted, as data's
 *  are sent, and the schema it follows ("<id>@<version>") as {id, version}. */
export function configEntry(fields, schema, value) {
  const at = schema.lastIndexOf("@");
  return { kind: "config", ...publishBody(fields), type: { id: schema.slice(0, at), version: schema.slice(at + 1) }, value };
}
