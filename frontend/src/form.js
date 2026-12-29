// A step's panel: where each tool input gets its value, and what happens to each output.
// fieldsFor/outputsFor/parseValue are pure (tested); renderStep draws them.
import { DATA_PORT, LINKABLE_OUTPUT, MAX_ITEMS, byVersion, chosenFormat, configChoices, dataChoices, isLink, isRunInput, slotted, stepProblems, valueProblem } from "./pipeline.js";

const SCALARS = ["string", "int", "float", "boolean", "enum"];

/** The mode of a source: linked (an edge), run (asked when the pipeline runs), data, config, value, or unset. */
export function modeOf(src) {
  if (src == null) return "unset";
  if (isLink(src)) return "linked";
  if (isRunInput(src)) return "run";
  if ("data" in src) return "data";
  if ("config" in src) return "config";
  return "value";
}

/** One field per tool input: its port, its current source, and the modes it can take. `dataSources`: the
 *  registry's data sources and datatypes (a port is offered the data sources of its datatype it can
 *  take); `linkChoices(port)`: the step outputs
 *  that could feed it ("step.output"), so a link can be made without a pointer. */
export function fieldsFor(step, tool, dataSources = [], linkChoices = () => []) {
  return tool.inputs.map((port) => {
    const src = step.inputs[port.name];
    const data = DATA_PORT.includes(port.type) ? dataChoices(port, tool, dataSources) : [];
    const configs = configChoices(port, dataSources);        // a config port, or a file port whose datatype names a schema
    const links = DATA_PORT.includes(port.type) ? linkChoices(port) : [];
    const mode = modeOf(src);
    // one order in every row, so a choice is in the same place each time; a port shows only what it can take
    const modes = ["unset", ...(SCALARS.includes(port.type) ? ["value"] : []), ...(data.length || mode === "data" ? ["data"] : []),
                   ...(configs.length || mode === "config" ? ["config"] : []),
                   ...(links.length || mode === "linked" ? ["linked"] : []), "run"];
    return {
      name: port.name, port, mode, src, modes, dataChoices: data, configChoices: configs, linkChoices: links,
      required: !port.optional && port.default == null,
      linkedFrom: isLink(src) ? `${src.step}.${src.output}` : null,
      problem: mode === "value" ? valueProblem(port, src.value) : null,
    };
  });
}

/** fieldsFor's fields in three groups, each in the tool's order: `needed` (still has to be filled in or
 *  fixed), `set` (has a source that will do), `optional` (unset, and the tool can run without it). */
export function groupFields(fields) {
  // by the tool's contract, never by what is filled in: a field doesn't move away while it is being set
  return { required: fields.filter((f) => f.required), optional: fields.filter((f) => !f.required) };
}

/** Whether a field matches what's typed in the filter box: the text appears in its name, description, type or
 *  datatype, ignoring case. Nothing typed matches every field. */
export function fieldMatches(field, text) {
  const wanted = text.trim().toLowerCase();
  const { port } = field;
  return !wanted || [port.name, port.description, port.type, TYPE_WORD[port.type], port.data]
    .some((t) => t?.toLowerCase().includes(wanted));
}

export function outputsFor(step, tool, draft) {
  return tool.outputs.map((port) => ({
    name: port.name, port, linkable: LINKABLE_OUTPUT.includes(port.type),
    formats: port.formats ?? [], chosen: chosenFormat(step, port),
    kept: draft.results.includes(`${step.name}.${port.name}`),
  }));
}

/** {value} for what was typed into a scalar port's field (typed as the port says), or {value, problem} when
 *  hydrowf-core's value_problem would refuse it: the value is kept, and problems() blocks publishing. */
export function parseValue(port, raw) {
  if (port.many) {                          // typed as words, in order: "snow17 nom sac-sma" (commas work too)
    const words = Array.isArray(raw) ? raw : String(raw ?? "").split(/[\s,]+/).filter(Boolean);
    const value = words.map((w) => parseValue({ ...port, many: false }, w).value);
    const problem = valueProblem(port, value);
    return problem ? { value, problem } : { value };
  }
  let value;
  if (port.type === "boolean") value = raw === true || raw === "true";
  else {
    const text = String(raw ?? "").trim();
    if (port.type === "int") value = /^-?\d+$/.test(text) ? Number(text) : text;
    else if (port.type === "float") value = text !== "" && Number.isFinite(Number(text)) ? Number(text) : text;
    else value = text;
  }
  const problem = valueProblem(port, value);
  return problem ? { value, problem } : { value };
}

/** The words typed into a run dialog list field, in order ("snow17 nom sac-sma"; commas work too). */
export function runWords(text) {
  return String(text ?? "").split(/[\s,]+/).filter(Boolean);
}

/** Why a run dialog field won't do (/ogc checks again), or null. `field`: {name, type (the input element's),
 *  kind (the schema type), value, required, badInput (the browser couldn't read a number), pattern}. A checkbox
 *  always has a value: true or false. */
export function runProblem(field) {
  if (field.type === "checkbox") return null;
  if (field.badInput) return `${field.name} is a number`;
  const value = String(field.value ?? "").trim();
  if (value === "") return field.required ? `${field.name} is required` : null;
  if (/[{}$\x00-\x1f]/.test(value)) return `${field.name} can't hold {, }, $ or control characters`;   // as /ogc
  if (field.kind === "array") {             // words in order; `items`: each word's schema (type, enum)
    const words = runWords(value);
    if (words.length > MAX_ITEMS) return `${field.name} takes at most ${MAX_ITEMS} items`;
    const items = field.items ?? {};
    for (const word of words) {
      if (Array.isArray(items.enum) && !items.enum.includes(word)) return `${field.name}: ${word} is not one of ${items.enum.join(", ")}`;
      const problem = runProblem({ ...field, kind: items.type ?? "string", type: items.type === "integer" || items.type === "number" ? "number" : "text",
                                   value: word, required: true });
      if (problem) return `${problem} (item ${word})`;
    }
    return null;
  }
  if (field.type === "number" && !Number.isFinite(Number(value))) return `${field.name} is a number`;
  if (field.kind === "integer" && !/^-?\d+$/.test(value)) return `${field.name} is a whole number`;
  if (field.kind === "integer" && !Number.isSafeInteger(Number(value))) return `${field.name} is too large for this page to send exactly`;
  for (const pattern of [field.pattern, ...(field.patterns ?? [])].filter(Boolean)) {   // its own, then allOf's
    let re = null;
    try { re = new RegExp(`^(?:${pattern.replace(/^\^/, "").replace(/\$$/, "")})$`); } catch { /* /ogc checks */ }
    if (re && (!/^[\x00-\x7f]*$/.test(value) || !re.test(value))) return `${field.name} isn't in the form this input takes`;
  }
  return null;
}

// ---- drawing

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, "");
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c != null));
  return node;
}

/** A name as a panel's heading field (a step's name, a block's label): Enter, Tab or a click outside the canvas
 *  calls onRename with the trimmed text (a click on the canvas redraws the panel first, as for value fields),
 *  Escape puts the name back. */
export function nameField(name, onRename, { maxlength, ariaLabel, title, placeholder } = {}) {
  const input = el("input", { class: "step-name", value: name, spellcheck: "false", maxlength,
                               "aria-label": ariaLabel, title, placeholder });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") input.blur();
    if (e.key === "Escape") { input.value = name; input.blur(); }
  });
  input.addEventListener("change", () => { const to = input.value.trim(); if (to !== name) onRename(to); });
  return el("h3", { class: "step-name-row" }, input, el("span", { class: "step-name-pencil", "aria-hidden": "true" }, "✎"));
}

const FILTER_FROM = 9;                     // inputs a tool needs before its form gets a filter box
const filters = new Map();                 // step name -> filter text: the form is redrawn after every edit
const optionalOpen = new Map();            // step name -> whether its Optional inputs were opened or closed

const TYPE_WORD = { string: "text", int: "whole number", float: "number", boolean: "yes/no", enum: "choice",
                    directory: "folder", file: "file", config: "config" };   // the contract's types, as people say them
const MODE_LABEL = { unset: "default", value: "value", run: "ask when running", data: "data", config: "config", linked: "linked" };

function valueControl(field, readOnly, onSource) {
  const { port, src } = field;
  const label = `${field.name} value`;
  let control;
  if (port.type === "boolean") {
    control = el("input", { type: "checkbox", disabled: readOnly, "aria-label": label });
    control.checked = src?.value === true;
    control.addEventListener("change", () => onSource(parseValue(port, control.checked)));
  } else if (port.many) {                   // shortcut: a text field of words in order; a pick-and-reorder list if asked
    control = el("input", { type: "text", spellcheck: "false", disabled: readOnly, "aria-label": label,
                            placeholder: Array.isArray(port.default) ? `default: ${port.default.join(" ")}` : "" });
    control.value = Array.isArray(src?.value) ? src.value.join(" ") : "";
    control.addEventListener("change", () => onSource(parseValue(port, control.value)));
    const hint = port.symbols?.length ? `in order, from: ${port.symbols.join(" ")}` : "in order, separated by spaces";
    return [control, el("small", { class: "muted small" }, hint), problemLine(field)];
  } else if (port.type === "enum") {
    control = el("select", { disabled: readOnly, "aria-label": label }, ...port.symbols.map((s) => el("option", { value: s }, s)));
    control.value = String(src?.value ?? port.symbols[0]);
    control.addEventListener("change", () => onSource(parseValue(port, control.value)));
  } else {
    control = el("input", { type: "text", spellcheck: "false", disabled: readOnly, "aria-label": label,
                            placeholder: port.default != null ? `default: ${port.default}` : "" });
    control.value = String(src?.value ?? "");
    control.addEventListener("change", () => onSource(parseValue(port, control.value)));
  }
  return [control, problemLine(field)];
}

/** A field's problem, the pattern it must match as its tooltip: for tool authors, not in the words. */
function problemLine(field) {
  const fromPattern = /isn't in the form|^needs a value$/.test(field.problem ?? "");   // valueProblem's pattern words
  return el("small", { class: "field-problem", title: fromPattern && field.port.pattern ? `pattern: ${field.port.pattern}` : "" },
            field.problem ?? "");
}

function choiceControl(label, options, current, readOnly, onPick) {
  const control = el("select", { disabled: readOnly, "aria-label": label },
                     ...options.map(([value, text]) => el("option", { value }, text)));
  if (current) control.value = current;
  control.addEventListener("change", () => onPick(control.value));
  return control;
}

/** The panel for one step. `problems`: the whole draft's (pipeline.js problems()). Callbacks: onSource(port,
 *  source|null), onFormat(output, dataId), onResult(output, kept), onRemove(). */
export function renderStep(container, { step, tool, draft, dataSources, linkChoices, problems = [], readOnly, onSource, onFormat, onResult,
                                        onRemove, onRename }) {
  const chip = document.activeElement?.closest?.(".mode") && container.contains(document.activeElement) ? document.activeElement : null;
  container.replaceChildren();
  if (chip) {                                                 // a picked source redraws the form: keep the chip focused
    const { port, value } = { port: chip.dataset.port, value: chip.value };
    queueMicrotask(() => container.querySelector(`.mode input[data-port="${CSS.escape(port)}"][value="${value}"]`)?.focus());
  }
  container.append(onRename && !readOnly ? nameField(step.name, onRename, { maxlength: 40, ariaLabel: "step name",
                                                                       title: "Rename the step: lowercase letters, digits and -" })
                                         : el("h3", {}, step.name),
                   el("p", { class: "muted" }, `${tool.title || tool.id} · ${tool.id}@${tool.version}`));
  if (tool.description) container.append(el("p", { class: "muted small" }, tool.description));

  const fields = fieldsFor(step, tool, dataSources, linkChoices);
  const { required, optional } = groupFields(fields);
  const needed = fields.filter((f) => (f.mode === "unset" && f.required) || f.problem != null);   // a refused value blocks publishing
  const own = stepProblems(problems, step.name);
  const ready = !needed.length && !own.length;
  container.append(el("p", { class: own.length ? "field-problem" : ready ? "ready" : "muted" },
                      needed.length ? `${needed.length} of ${fields.length} inputs still need a value`
                        : own.length ? "every input is set; fix the problems below" : "✓ every input is ready"));
  if (own.length) container.append(el("ul", { class: "problems" }, ...own.map((p) => el("li", {}, p))));
  const titleOf = (id) => (dataSources ?? []).filter((e) => e.kind === "datatype" && e.id === id).sort(byVersion).at(-1)?.title;
  const row = (field) => inputRow(field, readOnly, onSource, titleOf);
  const box = el("div");
  const drawInputs = () => {                                    // only this part: typing keeps the filter box focused
    const text = fields.length >= FILTER_FROM ? filters.get(step.name) ?? "" : "";
    const [r, o] = [required, optional].map((group) => group.filter((f) => fieldMatches(f, text)));
    box.replaceChildren();
    if (r.length) box.append(el("h4", {}, `Required (${r.length})`), ...r.map(row));
    if (o.length) {
      const changed = optional.filter((f) => f.mode !== "unset" || f.problem != null).length;
      const open = Boolean(text.trim()) || (optionalOpen.get(step.name) ?? changed > 0);
      box.append(el("details", { class: "optional", open, ontoggle: (e) => optionalOpen.set(step.name, e.target.open) },
                    el("summary", {}, `Optional (${o.length}): ${changed ? `${changed} set, the rest` : "defaults"} used`),
                    ...o.map(row)));
    }
    if (text.trim() && !r.length && !o.length) box.append(el("p", { class: "muted" }, `no input matches "${text.trim()}"`));
  };
  if (fields.length >= FILTER_FROM) {
    container.append(el("input", { type: "search", class: "filter", placeholder: "filter inputs", "aria-label": "filter inputs",
                                   value: filters.get(step.name) ?? "",
                                   oninput: (e) => { filters.set(step.name, e.target.value); drawInputs(); } }));
  }
  drawInputs();
  container.append(box);

  container.append(el("h4", {}, "Outputs"));
  for (const out of outputsFor(step, tool, draft)) {
    const row = el("div", { class: "field", role: "group", "aria-label": out.name },
                   el("span", { class: "field-title" }, out.name, el("small", { class: "muted" }, ` ${TYPE_WORD[out.port.type] ?? out.port.type}`)));
    if (out.formats.length) {
      row.append(choiceControl(`${out.name} format`, out.formats.map((f) => [f, f]), out.chosen, readOnly,
                               (picked) => onFormat(out.name, picked)));
    } else if (out.chosen) {
      row.append(el("small", { class: "muted" }, out.chosen));
    }
    if (out.linkable && slotted(draft, step.name, out.name)) {
      row.append(el("small", { class: "muted" }, "drawn as a box after the step: select the box to keep what it holds"));
    } else if (out.linkable) {
      const keep = el("input", { type: "checkbox", disabled: readOnly });
      keep.checked = out.kept;
      keep.addEventListener("change", () => onResult(out.name, keep.checked));
      row.append(el("label", { class: "keep" }, keep, " keep as a result"));
    }
    container.append(row);
  }
  if (!readOnly) container.append(el("button", { class: "danger", onclick: onRemove }, "Remove step"));
}

/** One input's row: where its value comes from and, for that source, the control that sets it. */
let sourceGroups = 0;

function inputRow(field, readOnly, onSource, titleOf) {
  const { port } = field;
  const full = port.data && (titleOf(port.data) ?? port.data);
  const carries = full?.split(" (")[0];                        // a title's aside goes to the tooltip
  const kind = TYPE_WORD[port.type] ?? port.type;
  const title = el("span", { class: "field-title" }, port.name, field.required ? " *" : "",
                   el("small", { class: "muted", title: port.data ? `${full} · ${port.data}` : "" },
                      ` ${port.many ? `${kind} list` : kind}${carries ? ` · ${carries}` : ""}`));
  const row = el("div", { class: "field", role: "group", "aria-label": port.name }, title);
  if (port.description) row.append(el("small", { class: "field-help" }, port.description));
  const group = `source-${port.name}-${++sourceGroups}`;      // one radio group per row, even if the panel redraws
  const mode = el("div", { class: "mode", role: "radiogroup", "aria-label": `${port.name} source` },
                  ...field.modes.map((m) => el("label", { class: "chip" },
                    el("input", { type: "radio", name: group, value: m, "data-port": port.name, checked: m === field.mode, disabled: readOnly }),
                    m === "unset" && field.required ? "not set" : MODE_LABEL[m])));
  mode.addEventListener("change", (e) => {
    const picked = e.target.value;
    if (picked === "unset") onSource(port.name, null);
    else if (picked === "run") onSource(port.name, { input: true });
    else if (picked === "data" || picked === "config") {
      const choices = field[`${picked}Choices`];
      const first = choices[0].id;                              // the first id's newest version: a start, the
      const d = choices.filter((c) => c.id === first).at(-1);   // list below picks any copy
      onSource(port.name, { [picked]: { id: d.id, version: d.version } });
    } else if (picked === "linked") {
      const [stepName, output] = field.linkChoices[0].split(".");
      onSource(port.name, { step: stepName, output });
    } else {
      const start = port.default ?? (port.many ? (port.type === "enum" ? [port.symbols[0]] : []) :
        port.type === "enum" ? port.symbols[0] : port.type === "boolean" ? false : "");
      onSource(port.name, { value: parseValue(port, start).value });
    }
  });
  row.append(mode);
  if (field.mode === "run") row.append(el("small", { class: "field-help" }, "asked in the Run dialog each time the pipeline runs"));
  if (field.mode === "value") row.append(...valueControl(field, readOnly, (parsed) => onSource(port.name, { value: parsed.value })));
  if (field.mode === "data" || field.mode === "config") {
    const kind = field.mode;
    const ref = field.src[kind];
    row.append(choiceControl(`${port.name} ${kind === "data" ? "data source" : "config"}`,
                             field[`${kind}Choices`].map((d) => [`${d.id}@${d.version}`, `${d.title || d.id} ${d.version}`]),
                             ref ? `${ref.id}@${ref.version}` : "", readOnly, (picked) => {
      const [id, version] = picked.split("@");
      onSource(port.name, { [kind]: { id, version } });
    }));
  }
  if (field.mode === "linked") {
    const options = [...new Set([field.linkedFrom, ...field.linkChoices])].map((c) => [c, `from ${c}`]);
    row.append(choiceControl(`${port.name} linked from`, options, field.linkedFrom, readOnly, (picked) => {
      const [stepName, output] = picked.split(".");
      onSource(port.name, { step: stepName, output });
    }));
  }
  if (field.mode === "run" && typeof field.src.input === "string") row.append(el("small", { class: "muted" }, `as ${field.src.input}`));
  if (field.mode === "unset" && field.required) row.append(el("small", { class: "field-problem" }, "required"));
  if (field.mode === "unset" && !field.required) {
    row.append(el("small", { class: "muted" }, field.port.default != null ? `default: ${field.port.default}` : "left out"));
  }
  return row;
}
