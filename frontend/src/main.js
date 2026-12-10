// The studio page: a pipeline draft in the editor, published to the registry and run on /ogc as the user.
// Drafts live in this browser (localStorage), with export and import as JSON files; everything else lives in
// the services. While a job is shown, its steps are read every poll-seconds; nothing here runs a pipeline.
import { Api, ApiError, newest } from "./api.js";
import { Editor, heightOf, refit } from "./editor.js";
import { renderStep, runProblem, runWords } from "./form.js";
import { dataFits, groups, matches, stepsUsing, toolFits } from "./library.js";
import { atQuota, catalogLinks, deletedText, fileLinks, idParts, sharedOrPublic, size, usageText } from "./data.js";
import { AwsClient } from "aws4fetch";
import { MAX_KEEP, keepChoices, publishBody, publishProblem } from "./outputs.js";
import { StorageRefused, StorageUnreachable, nextStep, selection, uploadFailure, uploadPlan, uploadPublishBody, uploadTypes,
  writeAll } from "./upload.js";
import * as P from "./pipeline.js";
import { composeId, splitId } from "./ids.js";
import { asShown } from "./logs.js";

const root = document.getElementById("root");
const api = new Api(root.dataset.api);
const POLL_MS = Math.max(2, Number(root.dataset.pollSeconds) || 10) * 1000;
const STAC_BROWSER = root.dataset.stacBrowser ?? "";
const NAMESPACES = (root.dataset.namespaces ?? "").split(" ").filter(Boolean);   // a hint from the login: the registry decides
const STORE = "hydrowf-studio.drafts";
const ACTIVE = ["accepted", "running"];
// kept outputs published or deleted from this page, per job id: /ogc keeps listing them under `kept` (the run's
// record), so a reopened job remembers them while the page is open (a reload forgets: /ogc then answers for itself)
const handled = new Map();
const handledOf = (jobId) => handled.get(jobId) ?? handled.set(jobId, { published: new Set(), deleted: new Set() }).get(jobId);
const $ = (id) => document.getElementById(id);

const state = {
  tools: {},                 // "id@version" -> tool (every version the user may see)
  dataSources: [],             // data sources and datatypes (pipeline.js tells them apart by kind)
  pipelines: [],             // the newest version of each pipeline the user may see: templates
  pipelineVersions: null,    // every version of them (a run's canvas); null until the registry answers
  drafts: load(),            // key -> draft
  current: null,             // the open draft's key
  selected: null,
  job: null,                 // {id, generation, record, steps, results}: the job shown
};
let pollTimer = null;
let generation = 0;          // which job view a poll belongs to: a late answer for an older one is dropped

/** The stored drafts that still read as drafts; the rest are dropped, so one bad draft can't stop the page. */
function load() {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; }
  const drafts = {};
  for (const [key, raw] of Object.entries(stored && typeof stored === "object" ? stored : {})) {
    try { drafts[key] = P.normalizeDraft(raw); } catch { /* dropped */ }
  }
  return drafts;
}

function store() {
  try { localStorage.setItem(STORE, JSON.stringify(state.drafts)); } catch { say("this browser won't keep drafts: export them"); }
}

const draft = () => state.drafts[state.current];

// ---- messages

function say(text, kind = "info") {
  const bar = $("messages");
  bar.textContent = text;
  bar.className = `messages ${kind}`;
}

function answered() {
  $("login").hidden = true;                                   // a call went through: the login is fine again
}

/** Show what went wrong. A failure that isn't the API's is a bug: logged, and the user told something did. */
function failed(err, where = say, unknown = "look in Runs before trying again") {
  if (!(err instanceof ApiError)) {
    console.error(err);
    where("something went wrong in the page; reload it, your drafts are kept", "error");
    return;
  }
  if (err.login && err.login.startsWith("/") && !err.login.startsWith("//")) {
    $("login").hidden = false;
    $("login-link").href = err.login;
  }
  where(err.outcome === "unknown" ? `${err.message} — ${unknown}` : err.message, "error");
}

// ---- the editor and the side panel

const editor = new Editor($("canvas"), {
  tint: (ns) => tintOf(ns),                                  // a step's title strip wears its namespace's basin
  onChange: (d) => update(d),                                // redraw: the nodes count problems the edit changed
  onSelect: (selection) => {
    if ($("studio").dataset.view === "runs") return;       // a run's step: the inspector edits the draft's
    const before = state.selected?.id;
    state.selected = selection;
    panel();
    if (selection?.id !== before) palette();                   // "fits" follows the selected step
  },
  onProblem: (text) => say(text, "error"),
});

function update(next) {
  state.drafts[state.current] = next;
  store();
  draftList();
  show();
}

/** The pipeline a job ran, laid out: the registry's version its steps answer names ({id, version}), once per
 *  job. null until both are read, for a job from an /ogc that doesn't name it, and when the registry no longer
 *  has that version (said once). */
function runDraft(job) {
  if (!job?.pipeline || !state.pipelineVersions) return null;            // drawn once both are read
  if (job.draft === undefined) {
    const { id, version } = job.pipeline;
    const p = state.pipelineVersions.find((e) => e.id === id && e.version === version);
    job.draft = p ? P.arrange(P.fromPipeline(p), (s) => heightOf(s, state.tools), editor.room()) : null;
    if (!p) say(`${id}@${version} is no longer in the registry: its steps can't be drawn`);
    else editor.fitView();
  }
  return job.draft;
}

/** A namespace's basin tint: its place among all of them, steady while the catalogue is, so neighbours differ. */
function tintOf(ns) {
  const order = groups([...newest(Object.values(state.tools)), ...newest(state.dataSources.filter((e) => e.kind === "data"))])
    .map((g) => g.namespace);
  return Math.max(0, order.indexOf(ns)) % TINTS;
}

/** An /ogc process id (namespace:name@version) as every other id is shown: namespace/name@version. */
const shownId = (id) => String(id ?? "").replace(/^([^:/@]+):/, "$1/");

function canvas() {
  const d = draft();
  if ($("studio").dataset.view === "runs") {                // the open run's own pipeline, as it ran: not editable
    const ran = runDraft(state.job);
    editor.show(ran ?? P.emptyDraft(), state.tools, { dataSources: state.dataSources, readOnly: true,
                                                     statuses: ran ? state.job.steps : {} });
  } else {
    editor.show(d, state.tools, { dataSources: state.dataSources, problems: P.problems(d, state.tools, state.dataSources) });
  }
  $("draft-name").textContent = d.title || d.id || "untitled";
  $("draft-id").textContent = d.id ? `${d.id}@${d.version}` : "not published";
}

function show() {
  canvas();
  panel();
  palette();
}

/** The page shows one view: "build" (library, canvas, inspector), "runs" (runs, canvas, a run) or "data". Only the
 *  user switches it: the page never moves them away from what they are doing. */
function view(name) {
  $("studio").dataset.view = name;
  for (const v of ["build", "runs", "data"]) {
    if (v === name) $(`view-${v}`).setAttribute("aria-current", "page");
    else $(`view-${v}`).removeAttribute("aria-current");
  }
  if (name !== "data") { canvas(); editor.fitView(); }      // build and runs draw different pipelines
  if (name === "runs" && state.job) jobPanel();             // an open log gets its place back, now it has a size
}

function panel() {
  const d = draft();
  const box = $("panel");
  const step = state.selected?.kind === "step" ? d.steps.find((s) => s.name === state.selected.id) : null;
  document.querySelector(".studio").classList.toggle("step-open", Boolean(step));   // a step's form gets room
  if (step && state.tools[P.key(step.tool)]) {
    renderStep(box, {
      step, tool: state.tools[P.key(step.tool)], draft: d, dataSources: state.dataSources, readOnly: false,
      problems: P.problems(d, state.tools, state.dataSources),
      linkChoices: (port) => P.linkChoices(d, state.tools, { step: step.name, port: port.name }, state.dataSources),
      onSource: (port, src) => {
        try {
          if (src && P.isLink(src)) update(P.link(P.setSource(d, step.name, port, null), state.tools, src, { step: step.name, port }, state.dataSources));
          else if (src?.data) update(P.feedData(d, state.tools, P.key(src.data), { step: step.name, port }, state.dataSources));   // placed as a block
          else update(P.setSource(d, step.name, port, src));
        } catch (err) { say(err.message, "error"); }
      },
      onFormat: (output, data) => update(P.setFormat(d, step.name, output, data)),
      onResult: (output, kept) => update(P.setResult(d, step.name, output, kept)),
      onRemove: () => { state.selected = null; update(P.removeStep(d, step.name)); },
    });
    return;
  }
  if (state.selected?.kind === "data" && P.dataBlocks(d).includes(state.selected.id)) return box.replaceChildren(blockPanel(d, state.selected.id));
  box.replaceChildren(settingsForm(d));
}

/** A data block: what it is, what it feeds, and how to feed or remove it. */
function blockPanel(d, k) {
  const data = state.dataSources.find((e) => e.kind === "data" && P.key(e) === k);
  const form = document.createElement("div");
  form.innerHTML = `<h3></h3><p class="muted num"></p><p class="muted small"></p><h4>Feeds</h4><ul class="problems"></ul>
    <p class="muted small">Drag from its output (right) to a step's input to feed it, or select the step and pick this
    data in the library's Data tab. Select a dashed link and press Delete to unset that input.</p>`;
  form.querySelector("h3").textContent = `Data · ${data?.title || k}`;
  form.querySelector(".num").textContent = k;
  form.querySelector(".small").textContent = data
    ? [data.description, data.type && `${data.type.id}@${data.type.version}`].filter(Boolean).join(" · ")
    : "Not in the registry (withdrawn, or not yours to use): the inputs it feeds can't run.";
  const fed = P.dataLinks(d).filter((l) => l.from === k);
  form.querySelector("ul").append(...(fed.length ? fed.map((l) => `${l.to.step}.${l.to.port}`) : ["nothing yet"]).map((text) => {
    const li = document.createElement("li");
    li.textContent = text;
    return li;
  }));
  const remove = document.createElement("button");
  remove.className = "danger";
  remove.textContent = fed.length ? "Remove, and unset what it feeds" : "Remove";
  remove.addEventListener("click", () => { state.selected = null; editor.select(null); update(P.removeData(draft(), k)); });
  form.append(remove);
  return form;
}

/** Put a namespace picker (the user's namespaces) before an id input, which then asks for the name alone: built
 *  once per input, refilled from `id` each time. None when the page knows no namespaces: the input takes the
 *  whole id as before. Returns the picker. */
function namespaced(input, id, example) {
  const parts = splitId(id, NAMESPACES);
  if (!parts.choices.length) return null;
  let pick = input.parentElement.querySelector(".ns-pick");
  if (!pick) {
    pick = document.createElement("select");
    pick.className = "ns-pick";
    pick.id = `${input.form?.id ?? "settings"}-ns`;
    pick.setAttribute("aria-label", "id: namespace");
    const row = document.createElement("span");
    row.className = "ns-id";
    input.replaceWith(row);
    row.append(pick, Object.assign(document.createElement("span"), { textContent: "/", ariaHidden: "true" }), input);
    input.setAttribute("aria-label", "id: name (required)");
    input.setAttribute("aria-describedby", pick.id);                // the namespace, read even when there's no choice
    input.placeholder = example;
    input.title = "a name: lower-case letters, digits and dashes (type namespace/name for another namespace)";
  }
  pick.replaceChildren(...parts.choices.map((ns) => new Option(ns, ns)));
  pick.value = parts.ns;
  pick.disabled = parts.choices.length === 1;              // one namespace: shown, nothing to pick
  input.value = parts.name;
  return pick;
}

/** A dialog's fields, with its id put back together from the namespace picked and the name typed. */
function idFields(form) {
  return { ...Object.fromEntries(new FormData(form)), id: composeId(form.querySelector(".ns-pick")?.value, form.elements.id.value) };
}

function settingsForm(d) {
  const form = document.createElement("div");
  form.innerHTML = `<h3>Pipeline</h3>
    <label class="field"><span class="field-title">id</span><input name="id" spellcheck="false" placeholder="your-namespace/my-pipeline" title="&lt;namespace&gt;/&lt;name&gt;: your username or one of your groups, then a name"></label>
    <label class="field"><span class="field-title">version</span><input name="version" spellcheck="false"></label>
    <label class="field"><span class="field-title">title</span><input name="title"></label>
    <label class="field"><span class="field-title">description</span><textarea name="description" rows="3"></textarea></label>
    <h4>Before publishing</h4><ul class="problems"></ul>
    <p class="muted small">Select a step (click it, or Tab to it and press Enter) to set its inputs. Drag from an
    output (right) to an input (left) to link steps, or pick "linked" in an input's panel; Delete removes the
    selected step, data block or link.</p>`;
  for (const name of ["version", "title", "description"]) {
    const input = form.querySelector(`[name=${name}]`);
    input.value = d[name] ?? "";
    input.addEventListener("change", () => update({ ...draft(), [name]: input.value.trim() }));
  }
  const id = form.querySelector("[name=id]");
  const pick = namespaced(id, d.id, "my-pipeline");
  for (const part of [id, pick].filter(Boolean)) {
    part.addEventListener("change", () => update({ ...draft(), id: composeId(pick?.value, id.value) }));
  }
  const problems = P.problems(d, state.tools, state.dataSources);
  form.querySelector(".problems").append(...(problems.length ? problems : ["nothing: ready to publish"]).map((p) => {
    const li = document.createElement("li");
    li.textContent = p;
    return li;
  }));
  return form;
}

// ---- drafts

function newDraft(d = P.emptyDraft()) {
  const key = `draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  state.drafts[key] = d;
  open(key);
}

function open(key) {
  state.current = key;
  state.selected = null;
  editor.select(null);
  store();
  draftList();
  show();
  editor.fitView();
}

/** The drafts in the pipeline menu: picking one opens it. */
function draftList() {
  $("drafts").replaceChildren(...Object.entries(state.drafts).map(([key, d]) => {
    const item = document.createElement("button");
    item.innerHTML = "<span></span><small class='num'></small>";
    item.querySelector("span").textContent = d.title || d.id || "untitled";
    item.querySelector("small").textContent = d.id ? `${d.id}@${d.version}` : "";
    if (key === state.current) item.setAttribute("aria-current", "true");
    item.addEventListener("click", () => { $("pipeline-menu").hidePopover(); open(key); });
    return item;
  }));
}

/** The published pipelines to start from, filtered by name or id. */
function templateList() {
  const filter = $("template-filter").value.trim().toLowerCase();
  const shown = state.pipelines.filter((p) => `${p.id} ${p.title ?? ""}`.toLowerCase().includes(filter));
  $("template-list").replaceChildren(...shown.map((p) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "tool";
    item.title = p.description || "";
    item.innerHTML = "<strong></strong><small class='num'></small>";
    item.querySelector("strong").textContent = p.title || p.id;
    item.querySelector("small").textContent = `${p.id}@${p.version}`;
    item.addEventListener("click", () => {
      $("template-dialog").close();
      const d = P.arrange(P.fromPipeline(p), (s) => heightOf(s, state.tools));
      newDraft({ ...d, id: "", version: "0.1.0", title: `Copy of ${p.title || p.id}` });   // its id is its owner's
    });
    return item;
  }));
  if (!shown.length) $("template-list").textContent = state.pipelines.length ? "Nothing matches." : "No published pipelines yet.";
}

// ---- the library: tools and data by namespace, narrowed by a search and by what fits the selected step

let libraryKind = "tools";
const collapsed = new Set();                                // namespaces closed while the page is open
const TINTS = 3;

function palette() {
  const d = draft();
  const query = $("tool-filter").value;
  const step = state.selected?.kind === "step" && d.steps.some((s) => s.name === state.selected.id) ? state.selected.id : null;
  $("fits-box").hidden = !step;
  $("fits-step").textContent = step ?? "";
  const only = Boolean(step) && $("fits").checked;
  const fitData = step ? dataFits(d, state.tools, step, state.dataSources) : new Map();
  const allTools = newest(Object.values(state.tools));
  const allData = newest(state.dataSources.filter((e) => e.kind === "data"));
  // a namespace's tint is its place among all of them: steady while the catalogue is, and neighbours differ
  const tools = allTools
    .filter((t) => matches(t, query) && (!only || toolFits(d, state.tools, step, t, state.dataSources)));
  const data = allData
    .filter((e) => matches(e, query) && (!only || fitData.has(P.key(e))));
  $("tools-count").textContent = tools.length;
  $("data-count").textContent = data.length;
  $("lib-tools").setAttribute("aria-pressed", String(libraryKind === "tools"));
  $("lib-data").setAttribute("aria-pressed", String(libraryKind === "data"));
  const shown = libraryKind === "tools" ? tools : data;
  const entry = libraryKind === "tools" ? (t) => toolEntry(d, t) : (e) => dataEntry(d, e, step, fitData);
  const focused = document.activeElement?.closest?.("#tools [data-focus]")?.dataset.focus;   // kept across the redraw
  const searching = query.trim() !== "";
  $("tools").replaceChildren(...groups(shown).map((group) => basin(group, entry, tintOf(group.namespace), searching)));
  if (focused) [...$("tools").querySelectorAll("[data-focus]")].find((el) => el.dataset.focus === focused)?.focus();
  if (!shown.length) {
    $("tools").textContent = only ? `Nothing here fits ${step}: clear "Only what fits" to see everything.`
      : query.trim() ? "Nothing matches the search." : libraryKind === "tools" ? "No tools yet." : "No data yet.";
  }
}

/** A namespace's entries in a collapsible basin, tinted (a cue: the name leads). */
function basin(group, entry, tint, searching) {
  const box = document.createElement("details");
  box.className = `basin tint-${tint}`;
  box.open = searching || !collapsed.has(group.namespace);   // a search shows its matches; closing stays remembered
  box.innerHTML = "<summary><span></span><span class='num'></span></summary>";
  box.querySelector("summary span").textContent = group.namespace;
  box.querySelector("summary .num").textContent = group.entries.length;
  box.addEventListener("toggle", () => {
    if (searching) return;
    if (box.open) collapsed.delete(group.namespace); else collapsed.add(group.namespace);
  });
  box.append(...group.entries.map(entry));
  return box;
}

function toolEntry(d, tool) {
  const row = document.createElement("div");
  row.className = "entry";
  const add = document.createElement("button");
  add.className = "entry-main";
  add.dataset.focus = `tool:${P.key(tool)}`;
  add.title = tool.description ? `${tool.description}\nClick to add it to the canvas.` : "Click to add it to the canvas.";
  add.innerHTML = "<span></span><small class='num'></small>";
  add.querySelector("span").textContent = tool.title || tool.id;
  add.querySelector("small").textContent = `${tool.id}@${tool.version}`;
  add.addEventListener("click", () => {
    const added = P.addStep(draft(), tool, editor.centre());
    update(added.draft);
    editor.select({ kind: "step", id: added.name });
  });
  row.append(add);
  const using = stepsUsing(d, tool.id);
  if (using.length) {
    const used = document.createElement("button");
    used.className = "used";
    used.dataset.focus = `used:${tool.id}`;
    used.textContent = `on canvas ×${using.length}`;
    used.setAttribute("aria-label", `Select ${tool.title || tool.id} on the canvas (${using.length})`);
    used.title = "Select it on the canvas (again for the next one)";
    used.addEventListener("click", () => {                  // the next step using it, after the one selected
      const at = using.indexOf(state.selected?.id);
      editor.select({ kind: "step", id: using[(at + 1) % using.length] });
    });
    row.append(used);
  }
  return row;
}

/** A data source: picked with a step selected, it feeds the first open input of that step it fits; otherwise it is
 *  placed on the canvas as a block, to wire in by dragging. */
function dataEntry(d, data, step, fitData) {
  const item = document.createElement("button");
  item.className = "entry entry-main";
  item.dataset.focus = `data:${P.key(data)}`;
  const port = fitData.get(P.key(data));
  item.innerHTML = "<span></span><small class='num'></small>";
  item.querySelector("span").textContent = data.title || data.id;
  item.querySelector("small").textContent = `${data.id}@${data.version} · ${data.type?.id ?? ""}`;
  item.title = port ? `Feed ${step}.${port.name} with it` : "Place it on the canvas, then drag it to an input";
  item.addEventListener("click", () => {
    if (port) {
      update(P.feedData(draft(), state.tools, P.key(data), { step, port: port.name }, state.dataSources));
      return say(`${step}.${port.name} reads ${data.id}@${data.version}`);
    }
    const centre = editor.centre();
    update(P.addData(draft(), data, { x: centre.x - 260, y: centre.y }));   // left of where a new step goes
    editor.select({ kind: "data", id: P.key(data) });
  });
  return item;
}

// ---- publish and run

async function publish() {
  const d = draft();
  const problems = P.problems(d, state.tools, state.dataSources);
  if (problems.length) return say(`not yet: ${problems[0]}`, "error");
  try {
    const stored = await api.publish(P.toPipeline(d, state.tools));
    answered();
    say(`published ${stored.id}@${stored.version}: it can run within a minute (bump the version to publish changes)`);
    refreshCatalogue();
  } catch (err) { failed(err); }
}

async function openRun() {
  const d = draft();
  if (!d.id) return say("give the pipeline an id and publish it before running it", "error");
  const id = `${P.ogcId(d.id)}@${d.version}`;
  let description;
  try { description = await api.process(id); } catch (err) {
    if (err instanceof ApiError && err.status === 404) return say(`${id} isn't published yet (or was published under a minute ago)`, "error");
    return failed(err);
  }
  answered();
  const fields = $("run-fields");
  const error = $("run-error");
  error.textContent = "";
  fields.replaceChildren(...Object.entries(description.inputs ?? {}).map(([name, input]) => runField(name, input)));
  const keepList = $("run-keep-list");
  keepList.replaceChildren(...keepChoices(d, state.tools).map((choice) => {
    const box = document.createElement("input");
    Object.assign(box, { type: "checkbox", value: choice.ref });
    const label = document.createElement("label");
    label.className = "keep";
    label.append(box, ` ${choice.ref} `);
    const kind = document.createElement("small");
    kind.className = "muted";
    kind.textContent = choice.type;
    label.append(kind);
    return label;
  }));
  $("run-keep").hidden = !keepList.children.length;
  $("run-title").textContent = `Run ${id}`;
  $("run-form").onsubmit = async (event) => {
    event.preventDefault();
    const start = $("run-start");
    const inputs = {};
    for (const control of fields.querySelectorAll("[data-input]")) {
      const problem = runProblem({ name: control.dataset.input, type: control.type, kind: control.dataset.kind,
                                   value: control.value, required: control.dataset.required === "true",
                                   badInput: control.validity?.badInput, pattern: control.dataset.pattern,
                                   patterns: JSON.parse(control.dataset.patterns ?? "[]"),
                                   items: JSON.parse(control.dataset.items ?? "{}") });
      if (problem) { error.textContent = problem; control.focus(); return; }
      const value = control.type === "checkbox" ? control.checked : control.value.trim();
      if (value === "") continue;
      if (control.dataset.kind === "array") {
        const numeric = ["integer", "number"].includes(JSON.parse(control.dataset.items ?? "{}").type);
        inputs[control.dataset.input] = runWords(value).map((w) => (numeric ? Number(w) : w));
        continue;
      }
      inputs[control.dataset.input] = control.type === "number" ? Number(value) : value;
    }
    const keep = [...keepList.querySelectorAll("input:checked")].map((box) => box.value);
    if (keep.length > MAX_KEEP) { error.textContent = `keep at most ${MAX_KEEP} outputs`; return; }
    start.disabled = true;                                    // one run per click
    try {
      const started = await api.run(id, inputs, keep);
      answered();
      $("run-dialog").close();
      say(`started run ${started.jobID}: follow it in Runs`);
      await listJobs();
      showJob(started.jobID);                               // its statuses show on this canvas meanwhile
    } catch (err) {
      failed(err, (text) => { error.textContent = text; });
    } finally {
      start.disabled = false;
    }
  };
  $("run-dialog").showModal();
}

function runField(name, input) {
  const schema = input.schema ?? {};
  const required = (input.minOccurs ?? 1) >= 1 && schema.default == null;
  const label = document.createElement("label");
  label.className = "field";
  const title = document.createElement("span");
  title.className = "field-title";
  title.textContent = `${input.title || name}${required ? " *" : ""}`;
  let control;
  const each = schema.type === "array" ? schema.items ?? {} : schema;       // a list: patterns and choices are each item's
  if (schema.type === "array") {
    control = document.createElement("input");
    control.spellcheck = false;
    control.placeholder = Array.isArray(schema.default) ? `(default: ${schema.default.join(" ")})` : "";
  } else if (Array.isArray(schema.enum)) {
    control = document.createElement("select");
    control.append(new Option(schema.default != null ? `(default: ${schema.default})` : "", ""),
                   ...schema.enum.map((v) => new Option(v, v)));
  } else if (schema.type === "boolean") {
    control = document.createElement("input");
    control.type = "checkbox";
    control.checked = schema.default === true;
  } else {
    control = document.createElement("input");
    if (schema.type === "integer" || schema.type === "number") control.type = "number";
    if (schema.type === "number") control.step = "any";
    control.placeholder = schema.default != null ? String(schema.default) : schema.format === "uri" ? "s3://bucket/key" : "";
  }
  const more = (each.allOf ?? []).map((part) => part?.pattern).filter((p) => typeof p === "string");
  Object.assign(control.dataset, { input: name, kind: schema.type ?? "string", required: String(required),
                                   ...(each.pattern ? { pattern: each.pattern } : {}),
                                   ...(more.length ? { patterns: JSON.stringify(more) } : {}),
                                   ...(schema.type === "array" ? { items: JSON.stringify(each) } : {}) });
  label.append(title, control);
  if (schema.type === "array") {
    const hint = document.createElement("small");
    hint.className = "muted small";
    hint.textContent = Array.isArray(each.enum) ? `in order, separated by spaces, from: ${each.enum.join(" ")}` : "in order, separated by spaces";
    label.append(hint);
  }
  if (input.description) {                                  // shown, not a tooltip: it says which file goes where
    const note = document.createElement("small");
    Object.assign(note, { className: "muted small", id: `run-note-${name}`, textContent: input.description });
    control.setAttribute("aria-describedby", note.id);
    label.append(note);
  }
  return label;
}

// ---- jobs

async function listJobs() {
  try {
    const jobs = await api.jobs();
    answered();
    const running = jobs.filter((job) => ACTIVE.includes(job.status)).length;
    $("runs-count").textContent = running ? `· ${running} running` : "";
    $("jobs").replaceChildren(...jobs.map((job) => {
      const item = document.createElement("button");
      item.className = `job status-${job.status}`;
      item.innerHTML = "<strong class='num'></strong><small></small>";
      item.querySelector("strong").textContent = shownId(job.processID ?? job.jobID);
      item.querySelector("small").textContent = `${job.status} · ${String(job.created ?? "").replace("T", " ").slice(0, 16)}`;
      item.querySelector("small").className = "num";
      item.addEventListener("click", () => showJob(job.jobID));
      return item;
    }));
  } catch (err) { failed(err); }
}

function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = null;
  generation += 1;                                          // answers still on their way are for an old view
}

function closeJob() {
  stopPolling();
  state.job = null;
  $("job").replaceChildren();
  canvas();
}

async function showJob(id) {
  stopPolling();
  state.job = { id, generation, record: null, steps: {}, kept: [], paused: null, ...handledOf(id), results: null,
                logStep: null, log: null, logError: "", logScroll: null };   // the open step log: its read, its place
  editor.fitView();                                         // its statuses are on the steps: show them all
  await pollJob(state.job);
}

async function pollJob(job) {
  const current = () => state.job === job && job.generation === generation;
  let finished = false;
  try {
    const record = await api.job(job.id);
    if (!current()) return;
    const answer = await api.steps(job.id);
    if (!current()) return;
    const steps = answer.steps ?? {};
    const kept = Array.isArray(answer.kept) ? answer.kept : [];
    const paused = answer.paused && typeof answer.paused === "object" ? answer.paused : null;   // at the quota
    let results = job.results;
    if (record.status === "successful" && !results) {
      results = await api.results(job.id);
      if (!current()) return;
    }
    finished = ACTIVE.includes(job.record?.status) && !ACTIVE.includes(record.status);   // seen running, now done
    const pipeline = answer.pipeline?.id && answer.pipeline?.version ? answer.pipeline : null;   // what it ran
    Object.assign(job, { record, steps, kept, paused, results, pipeline });
    answered();
    if (job.logStep) await readLog(job, current);
  } catch (err) {
    if (!current()) return;
    if (err instanceof ApiError && err.status === 404) { closeJob(); say(`job ${job.id} is gone`); listJobs(); return; }
    failed(err);
  }
  jobPanel();
  canvas();                                                 // the statuses only: the side panel keeps what's typed
  if (ACTIVE.includes(job.record?.status)) pollTimer = setTimeout(() => pollJob(job), POLL_MS);
  else if (finished) { listJobs(); listData(); }            // it ended while shown: the counts and storage changed
}

/** The open step's log, read into the job; a failure is noted under the log, the job's own view carries on. */
async function readLog(job, current = () => state.job === job) {
  const step = job.logStep;
  try {
    const answer = await api.stepLog(job.id, step);
    if (!current() || job.logStep !== step) return;
    Object.assign(job, { log: answer, logError: "" });
  } catch (err) {
    if (!current() || job.logStep !== step) return;
    failed(err, (text) => { job.logError = text; });          // a 401 also shows the login link
  }
}

function jobPanel() {
  const job = state.job;
  const box = $("job");
  const was = box.querySelector(".step-log pre");                // kept across the rebuild: where the reader is
  const logFocused = Boolean(was) && document.activeElement === was;
  if (was?.dataset.placed && was.clientHeight && job) {          // shown, where it was put: where the reader is
    job.logScroll = { top: was.scrollTop, bottom: was.scrollTop + was.clientHeight >= was.scrollHeight - 4 };
  }
  const focused = document.activeElement?.closest?.("#job [data-step]")?.dataset.step;
  box.replaceChildren();
  if (!job?.record) return;
  const head = document.createElement("div");
  head.innerHTML = "<h4><span class='num'></span> · <span></span></h4><p class='muted small'></p><ul class='steps'></ul>";
  head.querySelector("h4 .num").textContent = shownId(job.record.processID);
  head.querySelector("h4 span:last-child").textContent = job.record.status;
  head.querySelector("p").textContent = job.record.message || job.id;
  head.querySelector("ul").append(...Object.entries(job.steps).map(([step, status]) => {
    const li = document.createElement("li");
    li.className = `status-${status}`;
    const open = document.createElement("button");
    open.className = "step-button";
    open.dataset.step = step;
    open.setAttribute("aria-pressed", String(job.logStep === step));
    open.title = job.logStep === step ? "Close its log" : "Show its log";
    open.textContent = `${step}: ${status}`;
    open.addEventListener("click", async () => {
      const opening = job.logStep !== step;
      Object.assign(job, { logStep: opening ? step : null, log: null, logError: "", logScroll: null });
      delete box.querySelector(".step-log pre")?.dataset.placed;   // the old step's place isn't this one's
      jobPanel();
      if (!opening) return;
      await readLog(job);
      if (state.job === job) jobPanel();
    });
    li.append(open);
    return li;
  }));
  box.append(head);
  if (job.logStep) box.append(logView(job, job.logScroll));
  if (focused) box.querySelector(`[data-step="${CSS.escape(focused)}"]`)?.focus();
  if (logFocused) box.querySelector(".step-log pre")?.focus({ preventScroll: true });
  if (job.paused) box.append(pausedNotice(job));
  if (job.results) box.append(resultList(job.results));
  if (job.kept.length) box.append(keptList(job));
  const dismiss = document.createElement("button");
  dismiss.className = "danger";
  const left = job.kept.filter((ref) => !job.deleted.has(ref) && !job.published.has(ref));   // kept, still nobody's data
  dismiss.textContent = ACTIVE.includes(job.record.status) ? "Stop and delete" : left.length ? "Delete job" : "Delete job and outputs";
  dismiss.addEventListener("click", async () => {
    const warning = left.length
      ? `Delete job ${job.id}? Its ${left.length} kept output(s) stay and count against your storage; once the job is ` +
        "gone they can't be published or deleted from here. Publish or delete them first to keep track of them."
      : `Delete job ${job.id} and its outputs?`;
    if (!confirm(warning)) return;
    stopPolling();
    try {
      await api.dismiss(job.id);
      answered();
      if (state.job === job) closeJob();
      say(`job ${job.id} deleted`);
      listJobs();
    } catch (err) {
      failed(err);
      if (state.job === job) showJob(job.id);              // still there: keep following it
    }
  });
  box.append(dismiss);
}

/** The open step's log: its last lines, following new ones while the reader is at the bottom. */
function logView(job, scroll) {
  const box = document.createElement("section");
  box.className = "step-log";
  box.setAttribute("aria-label", `Log of ${job.logStep}`);
  const title = document.createElement("h4");
  title.textContent = `Log · ${job.logStep}`;
  const text = document.createElement("pre");
  text.tabIndex = 0;                                         // scrollable by keyboard
  const log = job.log;
  const running = ACTIVE.includes(job.record.status);
  text.textContent = !log ? "Reading the log…"
    : asShown(log.log) || (log.status === "pending" ? "Not started yet."
      : running ? "Nothing printed yet." : "No log: the step printed nothing, or its run's pods were cleaned up.");
  box.append(title);
  if (log?.truncated) box.append(Object.assign(document.createElement("p"), { className: "muted small",
                                                                         textContent: "Earlier lines are left out." }));
  box.append(text);
  if (job.logError) box.append(Object.assign(document.createElement("p"), { className: "field-problem",
                                                                       textContent: job.logError }));
  requestAnimationFrame(() => {                              // laid out: now its height is known
    if (!text.clientHeight) return;                          // hidden (another view): placed when Runs is back
    // shortcut: a reader scrolled up keeps a pixel offset while the tail slides under it once the step has printed
    // more than the tail; keep the distance from the bottom instead if that bothers anyone
    text.scrollTop = !scroll || scroll.bottom ? text.scrollHeight : scroll.top;
    text.dataset.placed = "true";
  });
  return box;
}

/** A job paused at the storage quota: /ogc's message says why and until when; Resume once data is deleted
 *  (/ogc refuses with the usage while still at the quota). */
function pausedNotice(job) {
  const box = document.createElement("div");
  box.className = "paused";
  const text = document.createElement("p");
  text.textContent = job.paused.since
    ? "Paused: your storage is full. Delete data (in Data, or kept outputs), then resume this job." +
      ` If it is still paused at ${String(job.paused.until).replace("T", " ").slice(0, 16)} UTC it is stopped;` +
      " its kept outputs stay."
    : "Pausing: your storage is full. The step at work finishes first; then delete data and resume this job.";
  const resume = document.createElement("button");
  resume.textContent = "Resume";
  resume.addEventListener("click", async () => {
    resume.disabled = true;
    stopPolling();                                         // no poll rebuilds the panel (a fresh button) meanwhile
    try {
      await api.resume(job.id);
      answered();
      say(`job ${job.id} resumed`);
    } catch (err) {
      failed(err);
    }
    if (state.job === job) showJob(job.id);              // its new state, whatever the answer
  });
  box.append(text, resume);
  return box;
}

/** A job's kept outputs: each can be published as data once the job has succeeded. */
function keptList(job) {
  const box = document.createElement("div");
  box.className = "kept";
  const title = document.createElement("h4");
  title.textContent = "Kept outputs";
  const list = document.createElement("ul");
  const done = job.record.status === "successful";
  const why = ACTIVE.includes(job.record.status) ? "once the job has succeeded" : `the job ${job.record.status}: nothing to publish`;
  list.append(...job.kept.map((ref) => {
    const item = document.createElement("li");
    const name = document.createElement("code");
    name.textContent = ref;
    const button = document.createElement("button");
    button.className = "small";
    button.textContent = "Publish…";
    const gone = job.deleted.has(ref);
    const published = job.published.has(ref);
    button.disabled = !done || gone || published;
    button.title = gone ? "deleted" : published ? "published: it is your data now" : done ? "Publish it as a data source of yours" : why;
    button.addEventListener("click", () => openPublish(job, ref));
    const remove = document.createElement("button");
    remove.className = "small danger";
    remove.textContent = "Delete";
    remove.disabled = ACTIVE.includes(job.record.status) || gone || published;
    remove.title = gone ? "deleted" : published ? "published: delete that data instead"
      : "Delete this kept output (not one published: delete that data instead)";
    remove.addEventListener("click", async () => {
      if (!confirm(`Delete the kept output ${ref} of job ${job.id}? It can't be published afterwards.`)) return;
      const [step, output] = ref.split("/");
      remove.disabled = true;                                 // one delete per click
      try {
        await api.deleteOutput(job.id, step, output);
        answered();
        job.deleted.add(ref);
        say(`deleted ${ref} of job ${job.id}`);
      } catch (err) {
        failed(err, say, "it may be gone already; deleting again is safe");
      } finally {
        if (state.job === job) jobPanel();
      }
    });
    item.append(name, " ", button, " ", remove);
    return item;
  }));
  box.append(title, list);
  return box;
}

function openPublish(job, ref) {
  const jobId = job.id;
  const [step, output] = ref.split("/");
  const form = $("publish-form");
  form.reset();                                             // nothing carried over from another output's publish
  namespaced(form.elements.id, "", "my-data");
  const error = $("publish-error");
  error.textContent = "";
  $("publish-title").textContent = `Publish ${ref} of job ${jobId}`;
  form.onsubmit = async (event) => {
    event.preventDefault();
    const fields = idFields(form);
    const problem = publishProblem(fields);
    if (problem) { error.textContent = problem; return; }
    const start = $("publish-start");
    start.disabled = true;                                    // one publish per click
    try {
      const stored = await api.publishOutput(jobId, step, output, publishBody(fields));
      answered();
      $("publish-dialog").close();
      say(`published ${stored.id}@${stored.version} (${stored.visibility === "public" ? "public" : "only you"})`);
      job.published.add(ref);
      if (state.job === job) jobPanel();
      listData();
    } catch (err) {
      failed(err, (text) => { error.textContent = text; }, "publishing again answers that it exists if it went through");
    } finally {
      start.disabled = false;
    }
  };
  $("publish-dialog").showModal();
}

function resultList(results) {
  const list = document.createElement("ul");
  list.className = "results";
  for (const [name, link] of Object.entries(results)) {
    const item = document.createElement("li");
    const title = document.createElement("strong");
    title.textContent = name;
    item.append(title, " ");
    if (typeof link?.href === "string" && /^https?:\/\//.test(link.href)) {
      const a = document.createElement("a");
      a.href = link.href;
      a.textContent = "download";
      a.rel = "noopener noreferrer";
      item.append(a, " ");
    }
    const address = document.createElement("code");
    address.textContent = link?.s3 ?? link?.href ?? "";
    item.append(address);
    if (Array.isArray(link?.files) && link.files.length) item.append(` (${link.files.length} files${link.truncated ? "+" : ""})`);
    list.append(item);
  }
  return list;
}

// ---- data: the user's own and public data sources (/ogc's /data), their files and catalog links

let dataMine = true;
let dataGeneration = 0;                                     // a newer listing wins over a slower older one
let datumGeneration = 0;                                    // and a newer detail (or a tab switch) over an older one

async function listData() {
  const mine = dataMine;
  const generation = ++dataGeneration;
  $("data-mine").setAttribute("aria-pressed", String(mine));
  $("data-public").setAttribute("aria-pressed", String(!mine));
  // the usage is its own call: without `downloads`, or with the bucket down, /ogc can't say it, and the list still shows
  api.usage().then((usage) => {
    if (generation !== dataGeneration) return;
    $("usage").textContent = usageText(usage) + (atQuota(usage) ? ": new runs and uploads are refused until you delete some" : "");
    quota(usage);
  }, () => {
    if (generation !== dataGeneration) return;
    $("usage").textContent = "storage use can't be read right now";
    $("quota-text").textContent = "unknown";
  });
  try {
    const entries = await api.data(mine);
    if (generation !== dataGeneration) return;
    answered();
    const shown = mine ? entries : sharedOrPublic(entries);
    $("data-list").replaceChildren(...shown.map((entry) => {
      const item = document.createElement("button");
      item.className = "job";
      item.innerHTML = "<strong></strong><small><span class='num'></span><span></span></small>";
      item.querySelector("strong").textContent = entry.title || entry.id;
      item.querySelector("small .num").textContent = `${entry.id}@${entry.version}`;
      item.querySelector("small span:last-child").textContent = ` · ${entry.type?.id ?? ""} · ${entry.visibility}`;
      item.addEventListener("click", () => showDatum(entry, mine));
      return item;
    }));
    if (!shown.length) $("data-list").textContent = mine ? "Nothing yet: keep an output when you run, then publish it." : "No shared or public data.";
  } catch (err) {
    if (generation !== dataGeneration) return;
    $("data-list").replaceChildren();                       // not the other tab's list under this tab's button
    failed(err);
  }
}

/** The header's storage bar: the total against the quota, full (and red) at the quota. */
function quota(usage) {
  const share = usage.quota ? Math.min(1, usage.total / usage.quota) : 0;
  $("quota-fill").style.width = `${Math.round(share * 100)}%`;
  $("quota-fill").classList.toggle("full", atQuota(usage));
  $("quota-text").textContent = usage.quota != null ? `${size(usage.total)} / ${size(usage.quota)}` : size(usage.total);
}

async function showDatum(entry, mine) {
  const box = $("datum");
  const parts = idParts(entry.id);
  if (!parts) return;
  const generation = ++datumGeneration;
  let detail;
  try { detail = await api.datum(parts, entry.version); } catch (err) {
    if (generation === datumGeneration) failed(err);
    return;
  }
  if (generation !== datumGeneration) return;             // another entry was opened, or the tab changed
  answered();
  box.replaceChildren();
  const head = document.createElement("div");
  head.innerHTML = "<h4></h4><p class='muted small'></p>";
  head.querySelector("h4").textContent = `${detail.title || detail.id} · ${detail.id}@${detail.version}`;
  head.querySelector("p").textContent = [detail.description, detail.type && `${detail.type.id}@${detail.type.version}`,
                                         detail.visibility].filter(Boolean).join(" · ");
  box.append(head);
  const links = catalogLinks(entry, STAC_BROWSER);
  if (links.length) {
    const p = document.createElement("p");
    for (const link of links) {
      const a = document.createElement("a");
      Object.assign(a, { href: link.href, textContent: link.label, target: "_blank", rel: "noopener noreferrer" });
      p.append(a, " ");
    }
    box.append(p);
  }
  const { files, truncated, unreadable } = fileLinks(detail, (path) => api.fileHref(parts, detail.version, path));
  if (unreadable) box.append("Its files can't be listed right now.");
  if (files.length) {
    const list = document.createElement("ul");
    list.className = "results";
    list.append(...files.map((file) => {
      const li = document.createElement("li");
      if (file.href) {
        const a = document.createElement("a");
        Object.assign(a, { href: file.href, textContent: file.path, target: "_blank", rel: "noopener noreferrer" });
        li.append(a);
      } else li.append(file.path);
      if (file.size != null) li.append(` (${size(file.size)})`);
      return li;
    }));
    box.append(list);
    if (truncated) box.append("(more files than shown)");
  }
  if (mine) {
    const remove = document.createElement("button");
    remove.className = "danger";
    remove.textContent = "Delete this data";
    remove.addEventListener("click", async () => {
      if (!confirm(`Delete ${detail.id}@${detail.version}? It is withdrawn (runs naming it are refused) and its files ` +
                   "are deleted. This can't be undone.")) return;
      remove.disabled = true;                               // one delete per click
      try {
        const answer = await api.deleteData(parts, detail.version);
        answered();
        say(deletedText(detail.id, detail.version, answer));
        if (generation === datumGeneration) box.replaceChildren();   // unless another entry is shown by now
        listData();
      } catch (err) {
        failed(err, say, "it may be deleted already; deleting again is safe");
        remove.disabled = false;
      }
    });
    box.append(remove);
  }
}

// ---- uploads: files straight to S3 with the keys /ogc hands out, then published as the user's data

let chosen = { files: [], folder: false };   // from an input's Files (upload.js selection), never re-made from entries
let written = null;                 // {key, uploadId, items, folder}: written to S3, its publish not accepted yet
let uploading = false;              // while true the dialog stays open and its selection can't change

function showChosen() {
  const total = chosen.files.reduce((sum, f) => sum + f.size, 0);
  const again = chosen.files.length && !nextStep(chosen, written).write;
  $("upload-chosen").textContent = chosen.files.length
    ? `${chosen.files.length} file(s), ${size(total)}${chosen.folder ? " (a folder: published whole)" : ""}` +
      (again ? " · already uploaded: only published this time" : "") : "";
}

function busy(on) {
  uploading = on;
  for (const id of ["upload-start", "upload-cancel", "upload-files", "upload-folder"]) $(id).disabled = on;
}

function openUpload() {
  const form = $("upload-form");
  form.reset();
  namespaced(form.elements.id, "", "my-data");
  chosen = selection([], false);
  showChosen();
  $("upload-error").textContent = "";
  $("upload-progress").hidden = true;
  const types = uploadTypes(state.dataSources);
  $("upload-type").replaceChildren(...types.map((t) => new Option(`${t.title || t.id} (${t.id}@${t.version})`, P.key(t))));
  form.onsubmit = async (event) => {
    event.preventDefault();
    const error = $("upload-error");
    const picked = chosen;                                  // this submit's selection, whatever changes later
    const fields = idFields(form);
    const type = types.find((t) => P.key(t) === fields.type);
    const plan = uploadPlan(picked.files);
    const problem = plan.problem ?? (type ? null : "choose the data's type") ?? publishProblem(fields);
    if (problem) { error.textContent = problem; return; }
    const blobs = new Map(picked.files.map((f) => [f.name, f.file]));
    const step = nextStep(picked, written);
    const progress = $("upload-progress");
    let phase = "start";
    let expires = null;
    busy(true);
    error.textContent = "";
    try {
      if (step.write) {                                     // a new selection: a new upload, written to S3
        written = null;
        const keys = await api.startUpload();
        expires = keys.expiration ?? null;
        phase = "write";
        const client = new AwsClient({ accessKeyId: keys.access_key_id, secretAccessKey: keys.secret_access_key,
                                       sessionToken: keys.session_token, region: keys.region, service: "s3", retries: 2 });
        Object.assign(progress, { hidden: false, value: 0 });
        await writeAll({ client, endpoint: keys.endpoint, bucket: keys.bucket, prefix: keys.prefix, items: plan.items,
                         blobOf: (name) => blobs.get(name), onProgress: (sent, total) => { progress.value = total ? sent / total : 1; } });
        written = { key: step.key, uploadId: keys.upload_id, items: plan.items, folder: picked.folder };
      } else {
        progress.hidden = true;                             // nothing to write: the files are there already
      }
      phase = "publish";
      const stored = await api.publishUpload(written.uploadId,
                                             uploadPublishBody(publishBody(fields), type, written.items, written.folder));
      written = null;
      answered();
      busy(false);
      $("upload-dialog").close();
      say(`published ${stored.id}@${stored.version} (${stored.visibility === "public" ? "public" : "only you"})`);
      listData();
    } catch (err) {
      const show = (text) => { error.textContent = text; };
      if (err instanceof ApiError) {
        const { keep, hint } = uploadFailure(phase, err.status, err.outcome);
        if (!keep) written = null;
        failed(err, show, hint);
        if (hint && err.outcome !== "unknown") show(`${err.message} — ${hint}`);
      } else if (err instanceof StorageUnreachable) {
        show(`${err.message} (offline, or the bucket's CORS rule doesn't name this portal)`);
      } else if (err instanceof StorageRefused) {
        show(`${err.message}${expires ? `; the write keys last until ${expires}, so a larger upload may need another try` : ""}`);
      } else {
        console.error(err);
        show("something went wrong in the page; reload it, your drafts are kept");
      }
      showChosen();                                         // says whether the next try writes or only publishes
    } finally {
      if (uploading) busy(false);
    }
  };
  $("upload-dialog").showModal();
}

// ---- import, export, startup

function exportDraft() {
  const d = draft();
  const blob = new Blob([JSON.stringify(d, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${d.id || "draft"}-${d.version}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);      // after the download has started
}

async function importDraft(file) {
  let d;
  try {
    const parsed = JSON.parse(await file.text());
    d = P.normalizeDraft(parsed?.kind === "pipeline" ? P.fromPipeline(parsed) : parsed);   // checked before it's kept
  } catch {
    return say(`${file.name} isn't a draft or a pipeline`, "error");
  }
  newDraft(d);
  say(`imported ${file.name}`);
}

async function refreshCatalogue() {
  try {
    const [tools, dataSources, datatypes, pipelines] = await Promise.all([api.tools(), api.dataSources(), api.datatypes(),
                                                                       api.pipelines()]);
    answered();
    state.tools = Object.fromEntries(tools.map((t) => [P.key(t), t]));
    state.dataSources = [...dataSources, ...datatypes];
    state.pipelineVersions = pipelines;                     // every version: a run's canvas draws the one it ran
    state.pipelines = newest(pipelines);
    show();
  } catch (err) { failed(err); }
}

/** Whether Delete is meant for the canvas: it is shown, and nothing else (a field, a dialog) has the focus. */
function deleting() {
  const active = document.activeElement;
  if ($("studio").dataset.view === "data") return false;
  return !active || active === document.body || $("canvas").contains(active);
}

function wire() {
  const menu = (id, act) => $(id).addEventListener("click", () => { $("pipeline-menu").hidePopover(); act(); });
  menu("new", () => newDraft());
  menu("export", exportDraft);
  menu("from-template", () => { $("template-filter").value = ""; templateList(); $("template-dialog").showModal(); });
  $("template-filter").addEventListener("input", templateList);
  $("messages").addEventListener("click", () => say(""));       // the bar stays until replaced or dismissed
  $("template-filter").addEventListener("keydown", (e) => {     // Enter picks the first match, not an empty submit
    if (e.key !== "Enter") return;
    e.preventDefault();
    $("template-list").querySelector("button")?.click();
  });
  $("template-dialog").addEventListener("close", () => $("pipeline-menu-button").focus());   // its opener was in the menu
  menu("import-button", () => $("import").click());
  $("template-cancel").addEventListener("click", () => $("template-dialog").close());
  for (const v of ["build", "runs", "data"]) $(`view-${v}`).addEventListener("click", () => view(v));
  $("pipeline-menu").addEventListener("beforetoggle", (e) => {     // under its button: popovers open centred
    if (e.newState !== "open") return;
    const at = $("pipeline-menu-button").getBoundingClientRect();
    Object.assign($("pipeline-menu").style, { top: `${at.bottom + 4}px`, left: `${Math.max(8, Math.min(at.left, innerWidth - 328))}px` });
  });
  $("arrange").addEventListener("click", () => { update(P.arrange(draft(), (s) => heightOf(s, state.tools), editor.room())); editor.fitView(); });
  $("publish").addEventListener("click", publish);
  $("run").addEventListener("click", openRun);
  $("import").addEventListener("change", (e) => {
    if (e.target.files[0]) importDraft(e.target.files[0]);
    e.target.value = "";
  });
  $("tool-filter").addEventListener("input", palette);
  $("fits").addEventListener("change", palette);
  for (const kind of ["tools", "data"]) $(`lib-${kind}`).addEventListener("click", () => { libraryKind = kind; palette(); });
  $("refresh-jobs").addEventListener("click", listJobs);
  $("refresh-data").addEventListener("click", listData);
  $("upload").addEventListener("click", openUpload);
  $("upload-cancel").addEventListener("click", () => { if (!uploading) $("upload-dialog").close(); });
  $("upload-dialog").addEventListener("cancel", (e) => { if (uploading) e.preventDefault(); });   // Escape mid-upload
  $("upload-dialog").addEventListener("close", () => { if (uploading) $("upload-dialog").showModal(); });   // a second Escape
  $("upload-files").addEventListener("change", (e) => {
    $("upload-folder").value = "";
    chosen = selection([...e.target.files], false);
    showChosen();
  });
  $("upload-folder").addEventListener("change", (e) => {
    $("upload-files").value = "";
    chosen = selection([...e.target.files], true);
    showChosen();
  });
  const tab = (mine) => { dataMine = mine; datumGeneration += 1; $("datum").replaceChildren(); listData(); };
  $("data-mine").addEventListener("click", () => tab(true));
  $("data-public").addEventListener("click", () => tab(false));
  $("run-cancel").addEventListener("click", () => $("run-dialog").close());
  $("publish-cancel").addEventListener("click", () => $("publish-dialog").close());
  menu("delete-draft", () => {
    if (!confirm("Delete this draft from this browser?")) return;
    delete state.drafts[state.current];
    const keys = Object.keys(state.drafts);
    if (keys.length) open(keys[0]); else newDraft();
  });
  document.addEventListener("keydown", (e) => {
    if ((e.key === "Delete" || e.key === "Backspace") && state.selected && deleting() && !$("run-dialog").open) {
      e.preventDefault();
      const what = { step: `step ${state.selected.id}`, data: `data ${state.selected.id} (and unset what it feeds)` }[state.selected.kind]
        ?? "this link";
      if (confirm(`Remove ${what}?`)) editor.deleteSelected();
    }
  });
}

wire();
if (!Object.keys(state.drafts).length) newDraft(); else open(Object.keys(state.drafts)[0]);
refreshCatalogue();
document.fonts?.ready.then(() => { refit(); canvas(); });   // titles were trimmed with the fallback font
listJobs();
listData();
