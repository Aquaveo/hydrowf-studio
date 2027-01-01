// The library's rules: which tools, data, configs and pipelines a search, the picked tags or the selected step let
// through, split into the user's own and the public. Pure: main.js draws the library. Built to stay usable with
// hundreds of entries: the user narrows, never scrolls a flat list.
import * as P from "./pipeline.js";

const namespace = (entry) => String(entry.id).split("/")[0];
/** The name in an entry's id: what follows its namespace. */
export const nameOf = (entry) => entry.id.slice(entry.id.indexOf("/") + 1);
export const PLATFORM = "hydrowf";                              // the platform's namespace: its tags are the official ones

/** The datatypes an entry is about: a tool's ports (their `data` and output `formats`), a data source's type. */
function datatypes(entry) {
  if (entry.kind === "data" || entry.kind === "config") return [entry.type?.id ?? ""];   // a config: its schema
  if (entry.kind === "pipeline") return [];                // its outputs are a map, not ports; its tools carry the types
  return [...(entry.inputs ?? []), ...(entry.outputs ?? [])].flatMap((p) => [p.data, ...(p.formats ?? [])]).filter(Boolean);
}

/** Whether every word of `query` is in the entry's id, title, description, datatypes or tags, ignoring case, and the
 *  entry carries every one of the `picked` tags. */
export function matches(entry, query, picked = []) {
  const tags = entry.tags ?? [];
  const text = [entry.id, entry.title, entry.description, ...datatypes(entry), ...tags].filter(Boolean).join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word))
    && picked.every((tag) => tags.includes(tag));
}

/** The user's own entries (in one of their namespaces) and the public ones (the rest they can see), each in the
 *  order of the name in their id, as the rows show it (rowName), then by namespace; an empty group is left out:
 *  [{key: "mine"|"public", label, hint, entries}]. Yours' hint names the namespaces its entries are in. */
export function groups(entries, mine = []) {
  const sorted = (list) => list.sort((a, b) => nameOf(a).localeCompare(nameOf(b)) || namespace(a).localeCompare(namespace(b)));
  const own = (e) => mine.includes(namespace(e));
  const yours = sorted(entries.filter(own));
  const hint = `in ${[...new Set(yours.map(namespace))].sort().join(", ")}`;
  return [{ key: "mine", label: "Yours", hint, entries: yours },
          { key: "public", label: "Public", hint: "", entries: sorted(entries.filter((e) => !own(e))) }].filter((g) => g.entries.length);
}

/** The tags `entries` carry: official ones first (carried by an entry in the platform's namespace), then the rest,
 *  each by how many entries carry it, then by name: [{tag, official, count}]. */
export function tagChoices(entries) {
  const count = new Map(), official = new Set();
  for (const e of entries) {
    for (const tag of new Set(e.tags ?? [])) {
      count.set(tag, (count.get(tag) ?? 0) + 1);
      if (namespace(e) === PLATFORM) official.add(tag);
    }
  }
  return [...count].map(([tag, n]) => ({ tag, official: official.has(tag), count: n }))
    .sort((a, b) => b.official - a.official || b.count - a.count || a.tag.localeCompare(b.tag));
}

/** The tags offered while typing: those holding the last word typed (any case), the ones starting with it first, else in
 *  `choices`' order (tagChoices); never one in `picked`; none until a word is typed (a space ends one). At most `limit`. */
export function tagSuggestions(choices, query, picked = [], limit = 8) {
  const word = query.toLowerCase().split(/\s+/).at(-1);
  if (!word) return [];
  const taken = new Set(picked);
  const open = choices.filter(({ tag }) => !taken.has(tag) && tag.includes(word));
  return [...open.filter(({ tag }) => tag.startsWith(word)), ...open.filter(({ tag }) => !tag.startsWith(word))].slice(0, limit);
}

/** The search without its last word: what is left once that word became a tag chip. */
export const withoutLastWord = (query) => query.replace(/\S+$/, "");

/** The selected step's data and config inputs nothing feeds yet, with the step and its tool; null when there is no such step. */
export function openInputs(draft, tools, stepName) {
  const step = draft.steps.find((s) => s.name === stepName);
  const tool = step && tools[P.key(step.tool)];
  if (!tool) return null;
  return { step, tool, ports: tool.inputs.filter((p) => P.BLOCK_PORT.includes(p.type) && step.inputs[p.name] == null) };
}

/** Whether `tool`, added as a new step, could feed one of the selected step's open inputs (in any format its
 *  output offers) or read one of its outputs: the same check a link drawn on the canvas gets. */
export function toolFits(draft, tools, stepName, tool, dataSources = []) {
  return fitLink(draft, tools, stepName, tool, dataSources) !== null;
}

/** The first link `tool`, added to the draft as P.addStep names it, would make with the selected step: its output
 *  (in `format`, when it offers several) into one of the step's open inputs, side "before"; else one of the step's
 *  outputs into its input, side "after". null when it fits neither way. */
export function fitLink(draft, tools, stepName, tool, dataSources = []) {
  const open = openInputs(draft, tools, stepName);
  if (!open) return null;
  const added = P.addStep(draft, tool);
  const fits = (d, from, to) => !P.linkProblem(d, tools, from, to, dataSources);
  for (const port of open.ports) {
    for (const o of tool.outputs) {
      const from = { step: added.name, output: o.name }, to = { step: stepName, port: port.name };
      const format = (o.formats?.length ? o.formats : [null])
        .find((f) => fits(f ? P.setFormat(added.draft, added.name, o.name, f) : added.draft, from, to));
      if (format !== undefined) return { side: "before", from, to, format };
    }
  }
  for (const o of open.tool.outputs) {
    for (const port of tool.inputs) {
      const from = { step: stepName, output: o.name }, to = { step: added.name, port: port.name };
      if (fits(added.draft, from, to)) return { side: "after", from, to, format: null };
    }
  }
  return null;
}

/** The data sources and configs that could fill one of the selected step's open inputs: "id@version" -> the
 *  first such port. */
export function dataFits(draft, tools, stepName, dataSources = []) {
  const open = openInputs(draft, tools, stepName);
  const fits = new Map();
  for (const port of open?.ports ?? []) {
    const choices = [...P.configChoices(port, dataSources),
                     ...(port.type === "config" ? [] : P.dataChoices(port, open.tool, dataSources))];
    for (const entry of choices) if (!fits.has(P.key(entry))) fits.set(P.key(entry), port);
  }
  return fits;
}

/** What dropping a list entry on the canvas does: a tool, or anything dropped off a step, is placed where it was
 *  dropped ({place}); data or a config dropped on `step` feeds that step's first open input it fits ({feed: port}),
 *  else is placed and `why` says so. */
export function dropPlan(kind, entry, draft, tools, step, dataSources = []) {
  if (kind === "tools" || !step) return { place: true };
  const port = dataFits(draft, tools, step, dataSources).get(P.key(entry));
  return port ? { feed: port } : { place: true, why: `${entry.id}@${entry.version} fits no open input of ${step}` };
}

/** What a list row calls an entry: the name in its id, or the whole id when another entry in `peers` (the list's
 *  entries of its kind, whatever the search shows) has that name in another namespace. */
export function rowName(entry, peers) {
  const name = nameOf(entry);
  return peers.some((e) => e.id !== entry.id && nameOf(e) === name) ? entry.id : name;
}

/** What Edit details sends (hydrowf-core labels.md): `set`, the labels whose value changed from `opened` (the newest
 *  version's, as stored), and `was`, those same labels as opened; null when nothing changed. Spaces around text and
 *  Windows line ends (a textarea gives \n) don't count as a change. */
export function labelEdit(opened, values) {
  const plain = (value) => JSON.stringify(typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : value);
  const changed = ["title", "description", "tags"].filter((key) => plain(values[key]) !== plain(opened[key]));
  if (!changed.length) return null;
  return { set: Object.fromEntries(changed.map((key) => [key, values[key]])),
           was: Object.fromEntries(changed.map((key) => [key, opened[key]])) };
}

/** The steps that use a tool (any version), in the draft's order: for "on canvas ×N". */
export const stepsUsing = (draft, toolId) => draft.steps.filter((s) => s.tool.id === toolId).map((s) => s.name);

/** An entry on show in the panel: its versions, newest first, and the one to show: `version` while it is there, else
 *  the newest (that one was removed), else null (the entry is gone). */
export function entryOnShow(entries, id, version) {
  const versions = entries.filter((e) => e.id === id).sort((a, b) => P.byVersion(b, a));
  return { versions, picked: versions.find((v) => v.version === version) ?? versions[0] ?? null };
}

/** A port as a tool's pane lists it: its type, what it carries (datatype, formats, schema versions, values), and
 *  list / optional / default ("file · hydrowf/hydrofabric · optional"). */
export function portLine(port) {
  const carries = port.formats?.length ? `formats ${port.formats.join(", ")}` : port.data
    ?? (port.schemas?.length ? port.schemas.map(P.key).join(", ") : port.symbols?.length ? `one of ${port.symbols.join(", ")}` : null);
  const shown = (v) => (Array.isArray(v) ? v.join(" ") : v === "" ? '""' : String(v));   // an empty text, seen
  return [port.many ? `list of ${port.type}` : port.type, carries, port.optional && "optional",
    port.default != null && `default ${shown(port.default)}`].filter(Boolean).join(" · ");
}
