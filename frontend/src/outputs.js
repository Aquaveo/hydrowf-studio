// What a run keeps, and publishing a kept output (hydrowf-ogc docs/ogc.md "Where a job's outputs go, and keeping
// them", "Publishing a kept output"). Pure: main.js draws the forms.
import { LINKABLE_OUTPUT, SEMVER, key, entryIdProblem } from "./pipeline.js";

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

/** Why the publish form's `fields` ({id, version, title, description, visibility, start, end}: what was typed)
 *  won't do, or null. /ogc and the registry check again. Public data says when it is: without a period, /ogc
 *  reads it from the output's manifest, and refuses (422) when there is none. */
export function publishProblem(fields) {
  const idProblem = entryIdProblem(String(fields.id ?? "").trim(), "data");
  if (idProblem) return idProblem;
  const version = String(fields.version ?? "").trim();
  if (!SEMVER.test(version) || version.length > 32) return "the version is three numbers: 1.0.0";
  const title = String(fields.title ?? "").trim();
  if (!title) return "the data needs a title";
  if (title.length > 200) return "the title is at most 200 characters";
  if (!VISIBILITIES.includes(fields.visibility)) return `visibility is ${VISIBILITIES.join(" or ")}`;
  const start = String(fields.start ?? "").trim();
  const end = String(fields.end ?? "").trim();
  if (Boolean(start) !== Boolean(end)) return "a period needs both a start and an end (or neither)";
  if (start && (!validDay(start) || !validDay(end))) return "a period's days are YYYY-MM-DD";
  if (start && start > end) return "the period starts after it ends";
  return null;
}

/** The body /ogc's publish takes, from fields publishProblem accepted: a period as whole UTC days. */
export function publishBody(fields) {
  const description = String(fields.description ?? "").trim();
  const start = String(fields.start ?? "").trim();
  return {
    id: String(fields.id).trim(), version: String(fields.version).trim(), title: String(fields.title).trim(),
    visibility: fields.visibility,
    ...(description ? { description } : {}),
    ...(start ? { extent: { start_datetime: `${start}T00:00:00Z`, end_datetime: `${String(fields.end).trim()}T00:00:00Z` } } : {}),
  };
}
