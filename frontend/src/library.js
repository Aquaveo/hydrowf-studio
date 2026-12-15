// The library's rules: which tools and data a search or the selected step lets through, grouped by namespace. Pure:
// main.js draws the library. Built to stay usable with hundreds of entries: the user narrows, never scrolls a flat list.
import * as P from "./pipeline.js";

const namespace = (entry) => String(entry.id).split("/")[0];

/** The datatypes an entry is about: a tool's ports (their `data` and output `formats`), a data source's type. */
function datatypes(entry) {
  if (entry.kind === "data" || entry.kind === "config") return [entry.type?.id ?? ""];   // a config: its schema
  return [...(entry.inputs ?? []), ...(entry.outputs ?? [])].flatMap((p) => [p.data, ...(p.formats ?? [])]).filter(Boolean);
}

/** Whether every word of `query` is in the entry's id, title, description or datatypes, ignoring case. */
export function matches(entry, query) {
  const text = [entry.id, entry.title, entry.description, ...datatypes(entry)].filter(Boolean).join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}

/** Entries by namespace, namespaces and entries in name order: [{namespace, entries}]. */
export function groups(entries) {
  const by = new Map();
  for (const entry of entries) by.set(namespace(entry), [...(by.get(namespace(entry)) ?? []), entry]);
  const name = (e) => (e.title || e.id).toLowerCase();
  return [...by].sort(([a], [b]) => a.localeCompare(b))
    .map(([ns, list]) => ({ namespace: ns, entries: list.sort((a, b) => name(a).localeCompare(name(b))) }));
}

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
  const open = openInputs(draft, tools, stepName);
  if (!open) return false;
  const added = P.addStep(draft, tool);
  const fits = (d, from, to) => !P.linkProblem(d, tools, from, to, dataSources);
  const feeds = (o, port) => (o.formats?.length ? o.formats : [null]).some((format) =>
    fits(format ? P.setFormat(added.draft, added.name, o.name, format) : added.draft,
         { step: added.name, output: o.name }, { step: stepName, port: port.name }));
  return open.ports.some((port) => tool.outputs.some((o) => feeds(o, port)))
    || open.tool.outputs.some((o) => tool.inputs.some((port) =>
      fits(added.draft, { step: stepName, output: o.name }, { step: added.name, port: port.name })));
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

/** The steps that use a tool (any version), in the draft's order: for "on canvas ×N". */
export const stepsUsing = (draft, toolId) => draft.steps.filter((s) => s.tool.id === toolId).map((s) => s.name);
