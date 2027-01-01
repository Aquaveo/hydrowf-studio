// The studio page: a pipeline draft in the editor, published to the registry and run on /ogc as the user.
// Drafts live in this browser (localStorage), with export and import as JSON files; everything else lives in
// the services. While a job is shown, its steps are read every poll-seconds; nothing here runs a pipeline.
import { Api, ApiError, newest } from "./api.js";
import { Editor, WIDTH, heightOf, refit } from "./editor.js";
import { nameField, renderStep, runProblem, runWords } from "./form.js";
import { PLATFORM, dataFits, dropPlan, entryOnShow, fitLink, groups, matches, portLine, stepsUsing, tagChoices, tagSuggestions, toolFits,
  labelEdit, nameOf, rowName, withoutLastWord } from "./library.js";
import { atQuota, catalogLinks, deletedText, fileLinks, idParts, size, usageText } from "./data.js";
import { AwsClient } from "aws4fetch";
import { DEFAULTS, portText, labelJson, moreSettings, newPort, portFields, toolProblems, typesFor, unreadable,
  chipMeanings, summaryLine, withPortField, withSetting, withType, words, wordsText } from "./toolform.js";
import { MAX_CONFIG_FILE, MAX_KEEP, configBody, configEntry, configResults, configValueProblem, keepChoices,
  publishBody, publishProblem, schemaChoices, toolBody } from "./outputs.js";
import { StorageRefused, StorageUnreachable, nextStep, selection, uploadFailure, uploadPlan, uploadPublishBody, uploadTypes,
  writeAll } from "./upload.js";
import * as P from "./pipeline.js";
import { composeId, nameFrom, readTags, splitId, titled } from "./ids.js";
import { asShown } from "./logs.js";
import { crumbs, fieldText, fieldValue, focusable, jsonLines, newRow, nextVersion, openTo, pathAtLine, schemaFields, searchRows, widenTo, tableHolds, tableValue, valueAt, withCell, withField } from "./configs.js";
import { caretLine, drawCrumbs, drawnAt, drawOutline, drawResults, lineNumbers, markRow, scrollToLine } from "./configview.js";
import * as H from "./history.js";
import { applyPreset, nextMajor, presetChoices, presetNames, presetPlan, presetSchema, presetValueProblem, presetValues } from "./presets.js";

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

const PUBLISHED = "published";   // the one slot for a published pipeline on show: never listed, forgotten when left

const state = {
  tools: {},                 // "id@version" -> tool (every version the user may see)
  dataSources: [],             // data sources, datatypes, configs and schemas (pipeline.js tells them apart by kind)
  pipelines: [],             // the newest version of each pipeline the user may see: templates
  pipelineVersions: null,    // every version of them (a run's canvas); null until the registry answers
  drafts: load(),            // key -> draft; PUBLISHED holds the published pipeline on show, if any
  current: null,             // the open draft's key
  selected: null,
  job: null,                 // {id, generation, record, steps, results}: the job shown
};
let pollTimer = null;
let generation = 0;          // which job view a poll belongs to: a late answer for an older one is dropped


/** The stored drafts that still read as drafts; the rest are dropped, so one bad draft can't stop the page. A
 *  published pipeline is kept only in its slot (older pages stored each one opened as a draft: nothing typed). */
function load() {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { return {}; }
  const drafts = {};
  for (const [key, raw] of Object.entries(stored && typeof stored === "object" ? stored : {})) {
    if (raw?.readOnly && key !== PUBLISHED) continue;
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
  onChange: (d) => update(d),                                // redraw: the nodes count problems the edit changed
  onRename: (selection) => renameOnCanvas(selection),
  onOpen: (k) => {                                           // a config block double-clicked: its full view
    if ($("studio").dataset.view !== "build" || !state.dataSources.some((e) => e.kind === "config" && P.key(e) === k)) return false;
    openConfigView(k);
    return true;
  },
  onSelect: (selection) => {
    if ($("studio").dataset.view === "runs") {             // a run's step: its log and inputs, not the draft's form
      const step = selection?.kind === "step" && state.job ? runStepKey(state.job, selection.id) : null;
      if (step && state.job.logStep !== step) openStepLog(state.job, step);
      return;
    }
    if (!selection && !state.selected) return;               // a pan's press with nothing selected: nothing to redraw
    const before = state.selected?.id;
    state.selected = selection;
    panel();
    if (selection?.id !== before) palette();                   // "fits" follows the selected step
  },
  onProblem: (text) => say(text, "error"),
});

/** Make `next` the open draft; false (said, nothing changed) when the open one is a published pipeline opened as
 *  it is, so a caller stops before saying it changed. */
const histories = new Map();                                 // draft key -> its undo history, while the page is open

function update(next) {
  if (refusedReadOnly()) { show(); return false; }          // a form that changed shows the published value again
  const before = draft();
  if (next !== before) histories.set(state.current, H.record(histories.get(state.current) ?? H.empty(), before));
  state.drafts[state.current] = next;
  store();
  draftList();
  show();
  return true;
}

/** Undo or redo (`direction`) the open draft's last edit. What the registry said (`published`) is kept: it is a
 *  fact, not an edit. The selection goes: what it named may not be there any more. */
function step(direction) {
  const d = draft();
  if (!d || d.readOnly) return;
  const moved = H[direction](histories.get(state.current) ?? H.empty(), d);
  if (!moved) return say(`nothing to ${direction}`);
  histories.set(state.current, moved.history);
  const { published: _old, ...restored } = moved.draft;
  state.drafts[state.current] = { ...restored, ...(d.published ? { published: d.published } : {}) };
  const entry = state.selected?.kind === "entry" ? { ...state.selected, step: null } : null;   // the list's entry stays on show
  state.selected = null;
  editor.select(null);
  state.selected = entry;
  store();
  draftList();
  show();
  say(direction === "undo" ? "undone (Ctrl+Shift+Z redoes it)" : "redone");
}

/** Say `text` with an Undo button after it, which runs `act`. */
function sayUndo(text, act = () => step("undo")) {
  say(text);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "small message-action";
  button.textContent = "Undo";
  button.addEventListener("click", (e) => { e.stopPropagation(); say(""); act(); });   // not the bar's dismiss too
  $("messages").append(" ", button);
}

/** Whether the open draft is a published pipeline opened as it is: said, for a caller to stop. */
function refusedReadOnly() {
  const d = draft();
  if (!d?.readOnly) return false;
  say(`${d.id}@${d.version} is published: Copy to edit to change it`, "error");
  return true;
}

/** A name box over a step or block on the canvas (a double-click, F2), saved as its panel's name field saves:
 *  on the Build view only; a published pipeline says why not. Whether the gesture was taken. */
function renameOnCanvas(selection) {
  if ($("studio").dataset.view !== "build" || viewing || !["step", "data"].includes(selection?.kind)) return false;
  if (refusedReadOnly()) return true;
  editor.editName(selection, (to) => {                      // gives back the step's name after it
    const kept = state.selected?.kind === selection.kind && state.selected.id === selection.id;
    try {
      if (selection.kind === "data") update(P.setLabel(draft(), selection.id, to));
      else if (update(P.renameStep(draft(), selection.id, to))) {
        if (panelStep === selection.id) panelStep = to;     // a press in the panel saved it: its click acts on the new name
        if (kept) editor.select({ kind: "step", id: to });  // the old name is gone
        return to;
      }
    } catch (err) { say(err.message, "error"); }            // refused: the old name stays
    return selection.id;
  });
  return true;
}

/** The pipeline menu's first row: the open draft's name (its title), renamed in place; a published one's is shown. */
function pipelineNameRow() {
  const d = draft();
  $("pipeline-name").replaceChildren(d.readOnly
    ? Object.assign(document.createElement("p"), { className: "menu-name", textContent: d.title || d.id })
    : nameField(d.title ?? "", (title) => {
      update(titled(draft(), title, splitId(draft().id, NAMESPACES).ns));
      if (entered) $("pipeline-name").querySelector(".step-name")?.focus();   // Enter: not the page, where Backspace removes the selected step
    }, { maxlength: 200, ariaLabel: "pipeline name", placeholder: "untitled" }));
  let entered = false;                                      // the last key was Enter (Tab or a press moves on)
  $("pipeline-name").firstElementChild.addEventListener("keydown", (e) => { entered = e.key === "Enter"; }, true);   // before the field blurs
}

/** The pipeline a job ran, laid out, once per job: a draft run's own (its steps answer holds it), else the
 *  registry's version its steps answer names ({id, version}). null until read, for a job from an /ogc that
 *  doesn't name it, and when that pipeline can't be read (said once). */
function runDraft(job) {
  if (job?.ran && !state.pipelineVersions) return null;     // laid out with the tools' ports: drawn once they're read
  if (job?.ran && job.draft === undefined) {                // a draft run: the pipeline it stored, as it ran
    job.draft = job.ran.pipeline ? P.arrange(P.fromPipeline(job.ran.pipeline), (s) => heightOf(s, state.tools), editor.room()) : null;
    if (!job.draft) say("this draft run's pipeline can't be read: its steps can't be drawn");
    else editor.fitView();
  }
  if (job?.ran) return job.draft;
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

/** An /ogc process id (namespace:name@version) as every other id is shown: namespace/name@version. */
const shownId = (id) => String(id ?? "").replace(/^([^:/@]+):/, "$1/");

function canvas() {
  const d = draft();
  if ($("studio").dataset.view === "runs") {                // the open run's own pipeline, as it ran: not editable
    const ran = runDraft(state.job);
    const { statuses, copies } = ran ? P.foldStatuses(state.job.steps, state.job.branches) : { statuses: {}, copies: {} };
    editor.show(ran ?? P.emptyDraft(), state.tools, { dataSources: state.dataSources, readOnly: true, statuses, copies,
                                                        viewKey: `run:${state.job?.id}` });
  } else {
    editor.show(d, state.tools, { dataSources: state.dataSources, readOnly: Boolean(d.readOnly),
                                  problems: d.readOnly ? [] : P.problems(d, state.tools, state.dataSources) });
  }
  $("canvas-start").hidden = $("studio").dataset.view !== "build" || Boolean(d.readOnly) || d.steps.length > 0
    || P.dataBlocks(d).length > 0;                          // an empty draft: how to begin
  $("publish").hidden = Boolean(d.readOnly);
  const blocking = d.readOnly ? [] : P.problems(d, state.tools, state.dataSources);
  $("publish").title = blocking.length ? `Not yet: ${blocking[0]}` : "Publish this version: check it first in the next step";
  const waiting = readying.has(`${d.id}@${d.version}`);    // just published: /ogc runs it within a minute
  $("run").disabled = waiting;
  $("run").textContent = waiting ? "Publishing…" : "Run…";
  $("run").title = waiting ? "Published: Run turns on when the run service has it, within a minute"
    : d.readOnly ? "" : "Run the draft as it is now: nothing is published";
  $("copy-to-edit").hidden = !d.readOnly;
  const history = histories.get(state.current) ?? H.empty();
  $("undo-tools").hidden = $("studio").dataset.view !== "build" || Boolean(d.readOnly);
  $("undo").disabled = !history.past.length;
  $("redo").disabled = !history.future.length;
  $("draft-name").textContent = d.title || nameOf(d) || "untitled";
  $("draft-id").textContent = `${d.version}${d.readOnly ? " · published" : ""}`;
  $("pipeline-menu-button").title = [d.id ? `${d.id}@${d.version}${d.owner ? `, published by ${d.owner}` : ""}` : "no id yet: set it when publishing",
    d.readOnly && d.description, d.readOnly && "Published: run it as it is, or Copy to edit to change it."].filter(Boolean).join("\n");
  $("export").textContent = d.readOnly ? "Export this pipeline" : "Export this draft";
  $("delete-draft").hidden = Boolean(d.readOnly);         // nothing of the user's to delete
}

function show() {
  canvas();
  panel();
  palette();
  if (viewing) configView();
  if ($("publish-pipeline-dialog").open) pipelineDialog();
}

/** The page shows one view: "build" (library, canvas, inspector) or "runs" (runs, canvas, a run). Only the
 *  user switches it: the page never moves them away from what they are doing. */
function view(name) {
  closeConfigView();
  say("");                                                  // what was said was about the view left
  $("studio").dataset.view = name;
  $("root").dataset.view = name;                            // the header's Build-only actions
  for (const v of ["build", "runs"]) {
    if (v === name) $(`view-${v}`).setAttribute("aria-current", "page");
    else $(`view-${v}`).removeAttribute("aria-current");
  }
  canvas();                                                 // build and runs draw different pipelines
  editor.fitView();
  if (name === "runs" && state.job) jobPanel();             // an open log gets its place back, now it has a size
}

let panelStep = null;                                       // the step the panel shows, renamed by the panel or on the canvas
let pressing = false, panelLater = false, draftsLater = false;   // a press in the panel or menu: redraw after its click lands

/** Redraws the inspector, keeping focus on the same field. Not while a press in it is held: a field's change
 *  (fired as the press moves focus away) would replace the control being pressed, and the click would be lost. */
function panel() {
  if (pressing) { panelLater = true; return; }
  const was = document.activeElement;
  const key = $("panel").contains(was) && (was.getAttribute("aria-label") ?? was.getAttribute("name"));
  drawPanel();
  if (!key || $("panel").contains(document.activeElement)) return;
  const attr = was.hasAttribute("aria-label") ? "aria-label" : "name";
  const same = $("panel").querySelectorAll(`[${attr}="${CSS.escape(key)}"]`);
  if (same.length === 1) same[0].focus();                   // a table's cells share names: leave those be
}

function drawPanel() {
  const studio = document.querySelector(".studio");
  const was = studio.className;
  const shown = fillPanel(draft(), $("panel"));
  studio.classList.toggle("no-panel", !shown);              // nothing selected: the canvas takes the room
  if (studio.className !== was) editor.keepView();          // the canvas changed width: no jump under the pointer
}

/** Draws what is selected into the inspector `box`; false when nothing is, and the column goes. */
function fillPanel(d, box) {
  const step = state.selected?.kind === "step" ? d.steps.find((s) => s.name === state.selected.id) : null;
  panelStep = step?.name ?? null;
  document.querySelector(".studio").classList.toggle("step-open", Boolean(step));   // a step's form gets room
  if (state.selected?.kind === "entry") { box.replaceChildren(...entryPanel(d, state.selected)); return true; }
  if (step && state.tools[P.key(step.tool)]) {
    // callbacks read draft() and panelStep when they run: a click waits for the redraw (panel()), after another field's
    // change, and a rename on the canvas saved by that press renames panelStep too
    renderStep(box, {
      step, tool: state.tools[P.key(step.tool)], draft: d, dataSources: state.dataSources, readOnly: Boolean(d.readOnly),
      problems: d.readOnly ? [] : P.problems(d, state.tools, state.dataSources),
      linkChoices: (port) => P.linkChoices(d, state.tools, { step: panelStep, port: port.name }, state.dataSources),
      onSource: (port, src) => {
        try {
          if (src && P.isLink(src)) update(P.link(P.setSource(draft(), panelStep, port, null), state.tools, src, { step: panelStep, port }, state.dataSources));
          else if (src?.data || src?.config) {                                   // placed as a block
            update(P.feedData(draft(), state.tools, P.key(src.data ?? src.config), { step: panelStep, port }, state.dataSources));
          }
          else update(P.setSource(draft(), panelStep, port, src));
        } catch (err) { say(err.message, "error"); }
      },
      onFormat: (output, data) => update(P.setFormat(draft(), panelStep, output, data)),
      onResult: (output, kept) => update(P.setResult(draft(), panelStep, output, kept)),
      onRemove: () => { state.selected = null; update(P.removeStep(draft(), panelStep)); },
      onRename: (to) => {
        try {
          if (update(P.renameStep(draft(), panelStep, to))) { panelStep = to; editor.select({ kind: "step", id: to }); }   // the old name is gone
        } catch (err) { say(err.message, "error"); panel(); }   // the field shows the name it still has
        if (!$("panel").contains(document.activeElement)) $("panel").querySelector(".step-name")?.focus();   // not the page: Backspace removes the step
      },
    });
    const presets = presetSection(d, step, state.tools[P.key(step.tool)]);
    const first = box.querySelector("h4");                  // above the inputs: a preset fills them
    if (presets && first) first.before(presets); else if (presets) box.append(presets);
    return true;
  }
  if (step) { box.replaceChildren(lostToolPanel(d, step)); return true; }
  if (state.selected?.kind === "data" && P.dataBlocks(d).includes(state.selected.id)) {
    box.replaceChildren(blockPanel(d, state.selected.id));
    return true;
  }
  const slot = state.selected?.kind === "slot" && P.slots(d, state.tools).find((s) => s.id === state.selected.id);
  if (slot) { box.replaceChildren(slotPanel(d, slot)); return true; }
  box.replaceChildren();
  return false;
}

/** A step whose tool the registry doesn't give (removed, or not visible to the user): what it ran, and Remove. */
function lostToolPanel(d, step) {
  const form = document.createElement("div");
  form.innerHTML = `<h3></h3><p class="muted small"></p><button type="button" class="danger">Remove step</button>`;
  form.querySelector("h3").textContent = step.name;
  const loading = !Object.keys(state.tools).length;         // no tools at all: not read yet, or the registry failed
  form.querySelector("p").textContent = loading ? "The tools are still loading, or couldn't be read: reload the page if this stays."
    : `Its tool ${P.key(step.tool)} isn't in the registry, or you can't see it`
      + (d.readOnly ? "." : ": remove the step, and add a tool from the library in its place.");
  const remove = form.querySelector("button");
  if (d.readOnly || loading) remove.remove();
  else remove.addEventListener("click", () => { state.selected = null; update(P.removeStep(draft(), panelStep)); });
  return form;
}

/** A data slot: the datatype its step's output fills it with, what reads it, and whether the run keeps it. */
function slotPanel(d, slot) {
  const datatype = state.dataSources.filter((e) => e.kind === "datatype" && e.id === slot.data).sort(P.byVersion).at(-1);
  const form = document.createElement("div");
  form.innerHTML = `<h3></h3><p class="muted num"></p><p class="muted small"></p><h4>Read by</h4><ul class="problems"></ul>
    <label class="keep"><input type="checkbox"> keep as a result</label>
    <p class="muted small">Empty until a run fills it. Drag from its output (right) to a step's input to read it, or drop
    a data block on it so its readers read that data instead.</p>`;
  form.querySelector("h3").textContent = datatype?.title || slot.data || slot.output;
  form.querySelector(".num").textContent = [slot.data ?? "datatype not known", P.holdsLabel(datatype)].filter(Boolean).join(" · ");
  form.querySelector(".small").textContent = `filled by ${slot.id}`;
  form.querySelector("ul").append(...(slot.readers.length ? slot.readers.map((r) => `${r.step}.${r.port}`) : ["nothing yet"]).map((text) => {
    const li = document.createElement("li");
    li.textContent = text;
    return li;
  }));
  const keep = form.querySelector("input");
  keep.checked = slot.kept;
  keep.addEventListener("change", () => update(P.setResult(draft(), slot.step, slot.output, keep.checked)));
  return form;
}

/** A block's label in this pipeline, as its panel's heading field (empty: the entry's title shows), then what the
 *  entry is called in the registry. Relabelling is this pipeline's, never a new version of the entry. */
function labelField(d, k, kind, title) {
  const box = document.createDocumentFragment();
  box.append(nameField(d.labels?.[k] ?? "", (text) => {
    try { update(P.setLabel(draft(), k, text)); } catch (err) { say(err.message, "error"); panel(); }
    if (!$("panel").contains(document.activeElement)) $("panel").querySelector(".step-name")?.focus();   // not the page: Backspace removes the block
  }, { maxlength: 64, ariaLabel: `${kind.toLowerCase()} label in this pipeline`, placeholder: title || k.split("@")[0],
       title: "This pipeline's label for it. Empty shows its title in the registry" }));
  const what = document.createElement("p");
  what.className = "muted";
  what.textContent = `${kind} · ${title || k}`;
  box.append(what);
  return box;
}

/** A data block: what it is, what it feeds, and how to feed or remove it. A config block also edits the config. */
function blockPanel(d, k) {
  const config = state.dataSources.find((e) => e.kind === "config" && P.key(e) === k);
  if (config) return configPanel(d, k, config);
  const data = state.dataSources.find((e) => e.kind === "data" && P.key(e) === k);
  const form = document.createElement("div");
  form.innerHTML = `<h3></h3><p class="muted num"></p><p class="muted small"></p><h4>Feeds</h4><ul class="problems"></ul>
    <p class="muted small">Drag from its output (right) to a step's input to feed it, or select the step and pick this
    data in the library's Data tab. Select a dashed link and press Delete to unset that input.</p>`;
  form.querySelector("h3").replaceWith(labelField(d, k, "Data", data?.title));
  form.querySelector(".num").textContent = k;
  form.querySelector(".small").textContent = data
    ? [data.description, data.type && `${data.type.id}@${data.type.version}`].filter(Boolean).join(" · ")
    : "Not in the registry (removed, or not yours to use): the inputs it feeds can't run.";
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

// ---- a step's presets

/** A step's Presets: apply one (its values become the step's constants), or save the step's constants as one.
 *  None for a tool without value parameters. */
function presetSection(d, step, tool) {
  if (!presetSchema(tool)) return null;
  const choices = presetChoices(tool, state.dataSources);
  const values = presetValues(step, tool);
  const box = document.createElement("section");
  box.className = "presets";
  box.innerHTML = `<h4>Presets</h4><div class="preset-apply"><select aria-label="preset"></select><button type="button">Apply</button></div>
    <p class="muted small none"></p>
    <details><summary>Save these values as a preset</summary>
      <label class="field"><span class="field-title">preset id</span><input name="id" spellcheck="false"></label>
      <p class="muted small saving"></p><button type="button" class="save">Save preset</button></details>`;
  const pick = box.querySelector("select");
  pick.append(...choices.map((c) => new Option(`${c.title || c.id} · ${c.id}@${c.version}`, P.key(c))));
  box.querySelector(".preset-apply").hidden = !choices.length;
  box.querySelector(".none").textContent = choices.length ? "" : "No presets for this tool yet.";
  box.querySelector(".preset-apply button").addEventListener("click", () => {
    const preset = choices.find((c) => P.key(c) === pick.value);
    if (!preset) return;
    if (!update(applyPreset(draft(), panelStep, tool, preset.value))) return;
    say(`${panelStep}: ${presetNames(tool, preset.value).join(", ")} set from ${pick.value}`);
  });
  const id = box.querySelector("[name=id]");
  const ns = namespaced(id, "", "my-settings");
  const names = Object.keys(values);
  box.querySelector(".saving").textContent = names.length
    ? `Keeps ${names.join(", ")}: the values set on this step.` : "Set some values on this step first: a preset keeps them.";
  const save = box.querySelector(".save");
  save.disabled = !names.length;
  save.addEventListener("click", async () => {
    save.disabled = true;
    try { await savePreset(tool, composeId(ns?.value, id.value.trim()), values); } finally { save.disabled = false; }
  });
  return box;
}

const SCHEMA_TRIES = 5;        // versions of a preset schema id tried: someone else's may be ones we can't see

/** Publish `values` as preset `id` (presetPlan: its next version, following a visible schema with the tool's
 *  preset schema or a new one published first). */
async function savePreset(tool, id, values) {
  const problem = P.entryIdProblem(id, "preset") ?? presetValueProblem(values, tool);
  if (problem) return say(`not saved: ${problem}`, "error");
  const plan = presetPlan(tool, id, state.dataSources);
  try {
    let { schema } = plan;
    for (let tries = 0; !schema; tries++) {
      try {
        schema = await api.publish({ kind: "schema", ...plan.newSchema, title: `Presets for ${tool.id}`,
                                     description: `Values for ${tool.id}'s parameters, saved from the studio.`,
                                     json_schema: presetSchema(tool) });
      } catch (err) {         // that version exists, though we can't see it: the next major
        if (!(err instanceof ApiError && err.status === 409) || tries + 1 >= SCHEMA_TRIES) throw err;
        plan.newSchema.version = nextMajor([plan.newSchema.version]);
      }
    }
    if (!plan.schema) state.dataSources = [...state.dataSources, schema];   // a retry after a failed preset follows it
    const stored = await api.publish({ kind: "config", id, version: plan.version, title: id.split("/").pop(),
                                       description: `A preset for ${tool.id}`, type: { id: schema.id, version: schema.version },
                                       value: values });
    answered();
    state.dataSources = [...state.dataSources, stored];
    say(`saved preset ${P.key(stored)}: any step of a tool with these parameters can apply it`);
  } catch (err) {
    failed(err, say, "if it went through, the list shows it after the refresh");
  }
  refreshCatalogue();
}

// ---- a config block's panel

// Unsaved edits to a config, per block key: {value, text (JSON/YAML being typed, or null), tab, problems:
// {field: problem}}. Kept while the page is open, so a redraw of the panel (any draft change) keeps them.
const configEdits = new Map();

function configEdit(k, config) {
  if (!configEdits.has(k)) configEdits.set(k, { value: config.value, text: null, tab: "form", problems: {} });
  return configEdits.get(k);
}

/** A config block: what it follows and feeds, its value as a form (the schema's simple fields) or as JSON/YAML,
 *  and saving the edits as a new version (or a copy under another id) that the block then is. */
function configPanel(d, k, config) {
  const schema = state.dataSources.find((e) => e.kind === "schema" && P.key(e) === P.key(config.type));
  const work = configEdit(k, config);
  const { fields, rest } = schemaFields(schema?.json_schema);
  const edited = work.text !== null || JSON.stringify(work.value) !== JSON.stringify(config.value);
  const panel = document.createElement("div");
  panel.className = "config-panel";
  panel.innerHTML = `<h3></h3><p class="muted num"></p><p class="muted small"></p><h4>Feeds</h4><ul class="problems"></ul>
    <h4>Settings</h4><div class="seg" role="group" aria-label="Edit as">
      <button type="button" data-tab="form">Form</button><button type="button" data-tab="text">JSON / YAML</button></div>
    <button type="button" class="open-view">Open full view</button>
    <p class="muted small hint">The settings as text and as a view of them, side by side with room for both. Double-clicking the block opens it too.</p>
    <div class="config-edit"></div>
    <h4>Save as a new version</h4>
    <label class="field"><span class="field-title">id</span><input name="id" spellcheck="false"></label>
    <label class="field"><span class="field-title">version</span><input name="version" spellcheck="false"></label>
    <label class="field"><span class="field-title">tags</span><input name="tags" spellcheck="false" placeholder="nextgen, my-basin"></label>
    <p class="muted small">The registry checks the settings against the schema when saving. The block, and every input it
    feeds, then reads the saved version.</p>
    <div class="actions"><button type="button" class="primary save">Save</button><button type="button" class="discard">Discard changes</button></div>`;
  panel.querySelector("h3").replaceWith(labelField(d, k, "Config", config.title));
  panel.querySelector(".num").textContent = k;
  panel.querySelector(".small").textContent = [config.description, `follows ${P.key(config.type)}`].filter(Boolean).join(" · ");
  const fed = P.dataLinks(d).filter((l) => l.from === k);
  panel.querySelector("ul").append(...(fed.length ? fed.map((l) => `${l.to.step}.${l.to.port}`) : ["nothing yet"]).map((text) => {
    const li = document.createElement("li");
    li.textContent = text;
    return li;
  }));
  const tab = schema && fields.length ? work.tab : "text";     // no form without the schema's simple fields
  for (const button of panel.querySelectorAll("[data-tab]")) {
    button.setAttribute("aria-pressed", String(button.dataset.tab === tab));
    button.disabled = button.dataset.tab === "form" && !(schema && fields.length);
    button.addEventListener("click", async () => {
      if (button.dataset.tab === "form" && work.text !== null && !(await readText(work))) return;   // the text first
      work.tab = button.dataset.tab;
      show();
    });
  }
  panel.querySelector(".open-view").addEventListener("click", () => openConfigView(k));
  const box = panel.querySelector(".config-edit");
  if (tab === "form") box.append(...fields.map((field) => configField(work, field)), restNote(rest));
  else box.append(textEditor(work, schema));
  const id = panel.querySelector("[name=id]");
  const version = panel.querySelector("[name=version]");
  // someone else's config (a platform one) is saved as the user's own: their namespace, the same name
  const [ns, ...nameParts] = String(config.id).split("/");
  const saveAs = !NAMESPACES.length || NAMESPACES.includes(ns) ? config.id : `${NAMESPACES[0]}/${nameParts.join("/")}`;
  const pick = namespaced(id, saveAs, "my-config");
  if (!pick) id.value = saveAs;
  version.value = nextVersion(config.version);
  const tags = panel.querySelector("[name=tags]");
  tags.value = (config.tags ?? []).join(", ");
  tagHelp(tags);
  const discard = panel.querySelector(".discard");
  discard.disabled = !edited;
  discard.addEventListener("click", () => { configEdits.delete(k); show(); });
  const save = panel.querySelector(".save");
  save.addEventListener("click", async () => {
    save.disabled = true;                                    // one publish at a time: a second would be a 409
    try { await saveConfig(k, config, composeId(pick?.value, id.value.trim()), version.value.trim(), tags.value); }
    finally { save.disabled = false; }
  });
  const remove = document.createElement("button");
  remove.className = "danger";
  remove.textContent = fed.length ? "Remove, and unset what it feeds" : "Remove";
  remove.addEventListener("click", () => {
    if (refusedReadOnly()) return;                          // its unsaved text stays: nothing is removed
    configEdits.delete(k);                                   // a block added back later starts from the stored config
    state.selected = null; editor.select(null); update(P.removeData(draft(), k));
  });
  panel.append(remove);
  return panel;
}

/** One schema field: its control, what it holds now, and the problem with what was typed. */
function configField(work, field) {
  if (field.type === "table") return tableField(work, field);
  const row = document.createElement("label");
  row.className = "field";
  row.innerHTML = "<span class='field-title'></span><small class='muted'></small>";
  row.querySelector(".field-title").textContent = field.required ? `${field.name} (required)` : field.name;
  row.querySelector("small").textContent = [field.title, field.description, field.many ? "one per line" : ""].filter(Boolean).join(" · ");
  const control = fieldControl(field, work.value[field.name]);
  const problem = Object.assign(document.createElement("small"), { className: "field-problem" });
  problem.textContent = work.problems[field.name] ?? "";
  control.addEventListener("change", () => {
    const parsed = fieldValue(field, control.type === "checkbox" ? control.checked : control.value);
    work.value = withField(work.value, field.name, parsed);
    if (parsed.problem) work.problems[field.name] = parsed.problem; else delete work.problems[field.name];
    problem.textContent = parsed.problem ?? "";
    control.closest(".config-panel").querySelector(".discard").disabled = false;
  });
  row.append(control, problem);
  return row;
}

/** A plain field's control, showing `current`. A required choice not yet made shows "(choose)", not its first symbol. */
function fieldControl(field, current) {
  let control;
  if (field.type === "boolean") {
    control = Object.assign(document.createElement("input"), { type: "checkbox", checked: current === true });
  } else if (field.type === "enum" && !field.many) {
    control = document.createElement("select");
    const none = field.required ? (current === undefined || current === "" ? [new Option("(choose)", "")] : []) : [new Option("(left out)", "")];
    const unknown = current !== undefined && current !== "" && !field.symbols.includes(current) ? [new Option(String(current), current)] : [];
    control.append(...none, ...unknown, ...field.symbols.map((s) => new Option(s, s)));   // shown as held, until changed
    control.value = current ?? "";
  } else {
    control = document.createElement(field.many ? "textarea" : "input");
    if (field.many) control.rows = 3;
    control.spellcheck = false;
    if (field.type === "int" || field.type === "float") control.inputMode = "decimal";
    control.value = fieldText(field, current);
  }
  control.name = field.name;
  return control;
}

let tableIds = 0;

/** A list of flat objects: one numbered block per row with a control per column; rows added and removed. A value
 *  that isn't a list of objects (typed as text) is left to the JSON / YAML editor. */
function tableField(work, field) {
  const box = document.createElement("div");
  box.className = "field table-field";
  box.setAttribute("role", "group");
  box.innerHTML = `<span class="field-title"></span><small class="muted"></small><div class="table-rows"></div>
    <small class="field-problem" aria-live="polite"></small><button type="button" class="small add-row">Add row</button>`;
  const title = box.querySelector(".field-title");
  title.id = `config-table-${++tableIds}`;                  // not the name: a name may hold spaces
  box.setAttribute("aria-labelledby", title.id);
  title.textContent = field.required ? `${field.name} (required)` : field.name;
  box.querySelector("small").textContent = [field.title, field.description].filter(Boolean).join(" · ");
  if (!tableHolds(field, work.value[field.name])) {
    box.querySelector(".table-rows").replaceWith(Object.assign(document.createElement("p"), {
      className: "muted small", textContent: "This value isn't a list of rows: edit it in JSON / YAML." }));
    box.querySelector(".add-row").remove();
    return box;
  }
  const list = box.querySelector(".table-rows");
  const problem = box.querySelector(".field-problem");
  problem.textContent = work.problems[field.name] ?? "";
  const rows = () => work.value[field.name] ?? [];
  const set = (next) => {
    const parsed = tableValue(field, next);
    work.value = withField(work.value, field.name, parsed);
    if (parsed.problem) work.problems[field.name] = parsed.problem; else delete work.problems[field.name];
    problem.textContent = parsed.problem ?? "";
    box.closest(".config-panel").querySelector(".discard").disabled = false;
  };
  const draw = () => {
    list.replaceChildren(...rows().map((row, i) => {
      const block = document.createElement("fieldset");
      block.className = "table-row";
      block.append(Object.assign(document.createElement("legend"), { textContent: `Row ${i + 1}` }));
      for (const column of field.columns) {
        const cell = document.createElement("label");
        const control = fieldControl(column, row[column.name]);
        const about = [column.title, column.description].filter(Boolean).join(" · ");
        if (about) { control.title = about; control.setAttribute("aria-description", about); }
        cell.append(Object.assign(document.createElement("span"), { textContent: column.name }), control);
        control.addEventListener("change", () => {
          set(withCell(rows(), i, column, control.type === "checkbox" ? control.checked : control.value));
        });
        block.append(cell);
      }
      const remove = Object.assign(document.createElement("button"), { type: "button", className: "small danger",
                                                                     textContent: "Remove" });
      remove.setAttribute("aria-label", `Remove row ${i + 1}`);
      remove.addEventListener("click", () => {
        set(rows().filter((_, j) => j !== i));
        draw();
        (list.querySelectorAll(".table-row button")[Math.min(i, rows().length - 1)] ?? box.querySelector(".add-row")).focus();
      });
      block.append(remove);
      return block;
    }));
  };
  box.querySelector(".add-row").addEventListener("click", () => {
    set([...rows(), newRow(field)]);
    draw();
    list.lastElementChild?.querySelector("select, input")?.focus();
  });
  draw();
  return box;
}

function restNote(rest) {
  const note = Object.assign(document.createElement("p"), { className: "muted small" });
  note.textContent = rest.length ? `Also set in JSON / YAML: ${rest.join(", ")}.` : "";
  return note;
}

/** The whole value as JSON or YAML text: read (as hydrowf-core reads an upload) on Read, before Save, or when
 *  going back to the form. */
function textEditor(work, schema) {
  const box = document.createElement("div");
  box.innerHTML = `<textarea class="config-text num" rows="16" spellcheck="false" aria-label="settings as JSON or YAML"></textarea>
    <p class="muted small"></p><button type="button">Read</button>`;
  const text = box.querySelector("textarea");
  text.value = work.text ?? JSON.stringify(work.value, null, 2);
  text.addEventListener("input", () => { work.text = text.value; text.closest(".config-panel")?.querySelector(".discard").removeAttribute("disabled"); });
  box.querySelector("p").textContent = schema ? "JSON or YAML; dates and yes/no stay text."
    : "The schema isn't in the registry (or not yours to read): edit the settings as text.";
  box.querySelector("button").addEventListener("click", async () => {
    if (!(await readText(work))) return;
    say("the text reads as settings: Save keeps them as a new version");
    show();
  });
  return box;
}

// ---- the config view (docs/design/config-view.md): a config's text beside its structure, in the canvas's place

let viewing = null;                                       // the config block the view shows, while it is open
const views = new Map();                                  // block key -> how its view was left (see configView)
const viewState = () => views.get(viewing);
const OUTLINE_DEPTH = 3;                                  // a config opens this deep: enough to see its shape
let layout = "both";                                      // what the view shows: "text", "both" or "view" (kept while open)
const spanCache = new WeakMap();                          // a value -> jsonLines(value): where each setting is in its text
let band = null;                                          // places the band behind the selected setting's lines
let crumbNav = null, outlineTree = null;                  // the outline pane: its header's breadcrumb, then the tree
let searchBox = null;                                     // the header's search: while it holds text, its matches show

function openConfigView(k) {
  viewing = k;
  $("studio").dataset.config = "";
  configView();
  $("config-back").focus();
}

/** Back to the pipeline, the block still selected. */
function closeConfigView() {
  if (!viewing) return;
  if (configEdits.get(viewing)?.text != null) configEdits.get(viewing).tab = "text";   // unread text stays in sight
  viewing = null;
  delete $("studio").dataset.config;
  show();
  editor.fitView();
  $("panel").querySelector(".open-view")?.focus();
}

/** Draws the open view from the block's edit (the panel's: unsaved text included); closes it once the block is gone. */
function configView() {
  const k = viewing;
  const d = draft();
  const config = P.dataBlocks(d).includes(k) && state.dataSources.find((e) => e.kind === "config" && P.key(e) === k);
  if (!config) return closeConfigView();
  const schema = state.dataSources.find((e) => e.kind === "schema" && P.key(e) === P.key(config.type));
  const work = configEdit(k, config);
  if (!views.has(k)) views.set(k, {
    open: openTo(work.value, OUTLINE_DEPTH),              // the outline's open paths (as JSON)
    selected: null,                                       // the selected setting's path (as JSON)
    focus: [],                                            // the outline's root ([] is the whole config)
    search: "",                                           // what the search box holds
    shown: new Map(),                                     // how many rows each long list draws (configview.js)
    tables: new Set(),                                    // the lists shown as a table (configview.js)
  });
  $("config-view-title").textContent = d.labels?.[k] || config.title || k;
  $("config-view-id").textContent = `${k} · follows ${P.key(config.type)}`;
  const pane = $("config-view-text");                    // rebuilt only when its text changes: typing keeps the caret
  if (pane.dataset.key !== k || pane.querySelector("textarea")?.value !== (work.text ?? JSON.stringify(work.value, null, 2))) {
    const inside = pane.contains(document.activeElement);
    pane.replaceChildren(textEditor(work, schema));
    pane.dataset.key = k;
    const text = pane.querySelector("textarea");
    band = lineNumbers(text);
    const follow = () => { if (configEdits.get(viewing).text === null) select(pathAtLine(spansOf(work.value), caretLine(text)), "text"); };
    text.addEventListener("click", follow);
    text.addEventListener("keyup", (e) => { if (e.key.startsWith("Arrow") || ["Home", "End", "PageUp", "PageDown"].includes(e.key)) follow(); });
    const kept = views.get(k).selected;                       // a new text (Read): the band finds the selection's new lines
    if (kept && work.text === null) band(spansOf(work.value).get(kept) ?? null);
    for (const path of openTo(work.value, OUTLINE_DEPTH)) views.get(k).open.add(path);   // a new value opens as at first
    if (inside) pane.querySelector("button").focus();     // Read was pressed: focus stays on it
  }
  drawView();
  viewFooter();
}

const EXPAND_DEPTH = 12;                                  // Expand all: deep enough for any config, bounded for a huge one

/** The right pane (the outline) and its buttons, unless the view shows the text alone. */
function drawView() {
  const pane = layout !== "text";
  $("config-view").dataset.layout = layout;
  for (const b of $("config-layout").children) b.setAttribute("aria-pressed", String(b.dataset.layout === layout));
  const v = viewState(), query = v.search;
  for (const id of ["config-expand", "config-collapse"]) $(id).hidden = !pane || !!query.trim();
  if (!pane) return;                                       // text alone: nothing to draw
  const focused = document.activeElement?.closest?.("#config-outline details")?.dataset.path;   // a redraw keeps the keyboard on its row
  const value = configEdits.get(viewing).value, selected = v.selected;
  if (!focusable(valueAt(value, v.focus))) v.focus = [];   // gone after a Read: the whole config
  const focus = v.focus;
  if (searchBox.value !== query) searchBox.value = query;
  if (query.trim()) drawResults(outlineTree, searchRows(value, query), query, selected);
  else {
    drawOutline(outlineTree, valueAt(value, focus), { ...v, root: focus });
  }
  drawCrumbs(crumbNav, crumbs(value, focus, selected && JSON.parse(selected)));
  if (focused) $("config-outline").querySelector(`details[data-path="${CSS.escape(focused)}"] > summary`)?.focus();
}

/** Where each setting of `value` is in the text the view shows once it reads (cached: a config may hold thousands). */
function spansOf(value) {
  if (typeof value !== "object" || value === null) return jsonLines(value);
  if (!spanCache.has(value)) spanCache.set(value, jsonLines(value));
  return spanCache.get(value);
}

/** Selects the setting at `path`: from the outline, the text scrolls to its lines; from the text (the caret), the
 *  outline opens down to its row and scrolls to it. The text follows only while it reads as the outline's value. */
function select(path, from) {
  const key = JSON.stringify(path), work = configEdits.get(viewing), outline = $("config-outline");
  viewState().selected = key;
  if (from === "text") reveal();
  else {
    markRow(outline, key);
    drawCrumbs(crumbNav, crumbs(work.value, viewState().focus, path));
  }
  const lines = work.text === null ? spansOf(work.value).get(key) : null;
  band?.(lines ?? null);
  const text = $("config-view-text").querySelector("textarea");
  if (lines && from !== "text" && text) scrollToLine(text, lines[0]);
}

/** Draws the outline open down to the selected setting and scrolls to its row (a focus it is outside of goes back
 *  to All); with nothing selected, just draws it. */
function reveal() {
  const v = viewState(), key = v.selected;
  if (key) {
    const path = JSON.parse(key);
    if (!v.focus.every((k, i) => path[i] === k)) v.focus = [];
    for (let i = 0; i < path.length; i++) v.open.add(JSON.stringify(path.slice(0, i)));
    widenTo(configEdits.get(viewing).value, path, v.shown);   // past a long list's first rows too
  }
  drawView();
  if (key) drawnAt($("config-outline"), key)?.scrollIntoView({ block: "nearest" });
}

/** Whether the text reads as what the outline shows, its lines and its format. */
function viewFooter() {
  const text = $("config-view-text").querySelector("textarea")?.value ?? "";
  $("config-view-state").textContent = [configEdits.get(viewing).text === null ? "reads as settings" : "changed: Read to see it in the outline",
    `${text.split("\n").length} lines`, /^\s*[[{]/.test(text) ? "JSON" : "YAML"].join(" · ");
}

/** The typed text as the edit's value; false (and why, said) when it isn't one. */
async function readText(work) {
  if (work.text === null) return true;
  try {
    work.value = (await api.configText(work.text)).value;
    answered();
    work.text = null;
    work.problems = {};
    return true;
  } catch (err) { failed(err); return false; }
}

async function saveConfig(k, config, id, version, tagsText = "") {
  if (refusedReadOnly()) return;                            // before publishing: a refused block swap would orphan it
  const work = configEdit(k, config);
  if (!(await readText(work))) return;
  const problem = Object.entries(work.problems)[0];
  if (problem) return say(`not yet: ${problem[0]} is ${problem[1]}`, "error");
  const idProblem = P.entryIdProblem(id, "config");
  if (idProblem) return say(idProblem, "error");
  const { tags, problem: tagProblem } = readTags(tagsText);
  if (tagProblem) return say(tagProblem, "error");
  const entry = { kind: "config", id, version, title: config.title, description: config.description ?? "",
                  visibility: id === config.id ? config.visibility : "owner", type: config.type, value: work.value,
                  ...(tags.length ? { tags } : {}) };
  try {
    const stored = await api.publish(entry);
    answered();
    const saved = P.key(stored);
    configEdits.delete(k);
    state.dataSources = [...state.dataSources, stored];     // the block draws it now; the catalogue catches up
    update(P.replaceBlock(draft(), k, saved));               // the old block is gone: the editor drops its selection
    editor.select({ kind: "data", id: saved });
    say(`saved ${saved}: the block and what it feeds read it now`);
    refreshCatalogue();
  } catch (err) { failed(err); }
}

/** Put a namespace picker (the user's namespaces) before an id input, which then asks for the name alone: built
 *  once per input, refilled from `id` each time. None when the page knows no namespaces: the input takes the
 *  whole id as before. Returns the picker. */
function namespaced(input, id, example, prefix = null) {
  const parts = splitId(id, NAMESPACES);
  if (!parts.choices.length) { input.value = id ?? ""; return null; }   // no namespaces known: the id as it is
  let pick = input.parentElement.querySelector(".ns-pick");
  if (!pick) {
    pick = document.createElement("select");
    pick.className = "ns-pick";
    pick.id = `${prefix ?? input.form?.getAttribute("id") ?? "settings"}-ns`;   // not form.id: a control named id shadows it
    pick.setAttribute("aria-label", "id: namespace");
    const row = document.createElement("span");
    row.className = "ns-id";
    input.replaceWith(row);
    row.append(pick, Object.assign(document.createElement("span"), { textContent: "/", ariaHidden: "true" }), input);
    input.setAttribute("aria-label", "id: name (required)");
    input.setAttribute("aria-describedby", pick.id);                // the namespace, read even when there's no choice
    input.title = "a name: lower-case letters, digits and dashes (type namespace/name for another namespace)";
  }
  input.placeholder = example;                              // every time: one dialog adds data, configs and tools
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

/** The pipeline's own fields, as the Publish dialog shows them: each change is one edit (one Undo). */
function pipelineFields(d) {
  const form = document.createElement("div");
  form.innerHTML = `<label class="field"><span class="field-title">id</span><input name="id" spellcheck="false" placeholder="your-namespace/my-pipeline" title="&lt;namespace&gt;/&lt;name&gt;: your username or one of your groups, then a name"></label>
    <label class="field"><span class="field-title">version</span><input name="version" spellcheck="false"></label>
    <label class="field"><span class="field-title">title</span><input name="title"></label>
    <details class="optional"><summary>Details (description, tags)</summary>
    <label class="field"><span class="field-title">description</span><textarea name="description" rows="3"></textarea></label>
    <label class="field"><span class="field-title">tags</span><input name="tags" spellcheck="false" placeholder="nextgen, my-basin"></label>
    </details>`;
  const id = form.querySelector("[name=id]");
  const pick = namespaced(id, d.id, "my-pipeline", "pipeline");
  for (const part of [id, pick].filter(Boolean)) {
    part.addEventListener("change", () => update({ ...draft(), id: composeId(pick?.value, id.value) }));
  }
  for (const name of ["version", "title", "description"]) {
    const input = form.querySelector(`[name=${name}]`);
    input.value = d[name] ?? "";
    input.addEventListener("change", () => {
      const value = input.value.trim();
      const next = name === "title" ? titled(draft(), value, pick?.value) : { ...draft(), [name]: value };
      if (next.id !== draft().id) id.value = pick ? splitId(next.id, NAMESPACES).name : next.id;   // a name from the title
      update(next);
    });
  }
  const tags = form.querySelector("[name=tags]");
  tags.value = (d.tags ?? []).join(", ");
  tags.addEventListener("change", () => update({ ...draft(), tags: readTags(tags.value).tags }));   // problems() says a bad one
  tagHelp(tags);
  form.querySelector("details").open = Boolean(d.description || d.tags?.length);
  return form;
}

let pipelineForRun = false;                                 // Run opened the Publish dialog: it runs, never publishes

/** Opens the pipeline's fields in the Publish dialog: from Publish, or (`forRun`) where Run found a problem in them. */
function openPipelineDialog(forRun = false) {
  pipelineForRun = forRun;
  $("publish-pipeline-dialog").dataset.for = forRun ? "run" : "publish";   // Run's says nothing about publishing
  $("publish-pipeline-fields").replaceChildren(pipelineFields(draft()));
  delete $("publish-pipeline-problems").dataset.said;       // drawn afresh, even with no problems
  pipelineDialog();
  $("publish-pipeline-dialog").showModal();
}

/** The Publish dialog besides its fields, after each edit: the problems (a step's with Show), what would be
 *  published, and whether Publish can go. */
function pipelineDialog() {
  const d = draft();
  const problems = P.problems(d, state.tools, state.dataSources);
  $("publish-pipeline-title").textContent = pipelineForRun ? "Pipeline details" : `Publish ${d.id || "a pipeline"}`;
  const list = $("publish-pipeline-problems");
  if (list.dataset.said !== problems.join("\n")) {         // unchanged: keep the Show being pressed
    list.dataset.said = problems.join("\n");
    list.replaceChildren(...(problems.length ? problems : ["nothing: ready to publish"]).map((p) => {
      const li = Object.assign(document.createElement("li"), { textContent: p });
      const step = problems.length && problemStep(d, p);
      if (step) {
        const show = Object.assign(document.createElement("button"), { type: "button", className: "small", textContent: "Show" });
        show.setAttribute("aria-label", `Show the step ${step.name}`);
        show.addEventListener("click", () => {
          $("publish-pipeline-dialog").close();
          editor.select({ kind: "step", id: step.name }, { focus: true });   // the keyboard lands on the step, beside its panel
        });
        li.append(" ", show);
      }
      return li;
    }));
  }
  const row = (term, detail) => [Object.assign(document.createElement("dt"), { textContent: term }),
                                 Object.assign(document.createElement("dd"), { textContent: detail })];
  const rows = [...(pipelineForRun ? [] : row("who can see it", "only you: you can run it, and share it later")),
                ...row(`steps (${d.steps.length})`, d.steps.map((s) => s.name).join(", ") || "none")];
  if (!problems.length) {                                   // toPipeline needs a draft without problems
    const pipeline = P.toPipeline(d, state.tools, state.dataSources);
    rows.push(...row("run inputs", pipeline.inputs.map((i) => (i.default === undefined ? `${i.name} (asked)`
      : `${i.name} = ${Array.isArray(i.default) ? i.default.join(" ") : i.default}`)).join(", ") || "none"));
  }
  $("publish-pipeline-summary").replaceChildren(...rows);
  $("publish-pipeline-start").disabled = problems.length > 0;
  $("publish-pipeline-start").textContent = pipelineForRun ? "Run…" : `Publish ${d.version}`;
}

// ---- drafts

/** A published pipeline as it is, read-only: Run takes it as published (its shape is the published one), Copy to
 *  edit makes a draft of the user's from it. Opened again, the same one comes back. */
function openPublished(p) {
  const shown = state.drafts[PUBLISHED];
  if (!(shown?.id === p.id && shown.version === p.version)) {   // a version never changes: the one on show is it
    state.drafts[PUBLISHED] = { ...P.arrange(P.fromPipeline(p), (s) => heightOf(s, state.tools)), readOnly: true, owner: p.owner };
  }
  open(PUBLISHED);
}

/** The open read-only pipeline as a draft of the user's: no id yet (its id is its owner's), to change and publish. */
function copyToEdit() {
  const { readOnly: _r, owner: _o, published: _p, ...d } = draft();
  newDraft({ ...d, id: "", version: "0.1.0", title: `Copy of ${d.title || d.id}` });
  $("pipeline-menu-button").focus();                         // the button pressed is gone: focus the copy's name
}

/** What draft run `job` ran, opened as a new draft of the user's at a version not yet published (named after the
 *  run's). Published unchanged, step values included, it runs what the job ran: Publish records that, and the job's
 *  kept outputs can then be published naming it (docs/design/draft-runs.md 5.5). */
function openWhatRan(job) {
  const p = job.ran.pipeline;
  const opened = P.arrange(P.fromPipeline(p), (s) => heightOf(s, state.tools));
  const d = { ...opened, version: P.nextVersion(p.id, p.version, state.pipelineVersions ?? []), title: opened.title || p.id };
  newDraft({ ...d, fromRun: { job: job.id, hash: job.ran.hash,
                              shape: P.pipelineShape(d, state.tools, state.dataSources, { defaults: true }) } });
  view("build");
}

/** Publish what draft run `job` ran: opened as a draft (openWhatRan), then the usual Publish dialog. */
function publishWhatRan(job) {
  openWhatRan(job);
  publish();
}

function newDraft(d = P.emptyDraft()) {
  const key = `draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  state.drafts[key] = d;
  open(key);
}

function open(key) {
  closeConfigView();                                      // the view shows a block of the draft being left
  if (key !== PUBLISHED) delete state.drafts[PUBLISHED];  // a published pipeline is on show only until left
  state.current = key;
  state.selected = null;
  editor.select(null);
  store();
  draftList();
  show();
  editor.fitView();
}

/** The pipeline menu: the open draft's name, then the drafts (picking one opens it; its ✕ deletes it, open or not).
 *  Not while a press in it is held: the press's click would be lost with the row it pressed. */
function draftList() {
  if (pressing) { draftsLater = true; return; }
  pipelineNameRow();
  const drafts = Object.entries(state.drafts).filter(([key]) => key !== PUBLISHED);
  if (!drafts.length) {
    $("drafts").replaceChildren(Object.assign(document.createElement("p"), { className: "menu-empty",
      textContent: "No drafts yet: start a blank pipeline, or Copy to edit a published one." }));
    return;
  }
  $("drafts").replaceChildren(...drafts.map(([key, d]) => {
    const name = d.title || d.id || "untitled";
    const item = document.createElement("button");
    item.innerHTML = "<span></span><small class='num'></small>";
    item.querySelector("span").textContent = name;
    item.querySelector("small").textContent = d.id ? `${d.id}@${d.version}${d.readOnly ? " (published)" : ""}` : "";
    if (key === state.current) item.setAttribute("aria-current", "true");
    item.addEventListener("click", () => { $("pipeline-menu").hidePopover(); open(key); });
    const remove = document.createElement("button");
    Object.assign(remove, { className: "menu-draft-delete", textContent: "✕", title: `Delete ${name} from this browser` });
    remove.setAttribute("aria-label", `Delete draft ${name}`);
    remove.addEventListener("click", () => deleteDraft(key));
    const row = document.createElement("div");
    row.className = "menu-draft";
    row.append(item, remove);
    return row;
  }));
}

function deleteDraft(key) {
  const d = state.drafts[key];
  if (!d) return;
  const history = histories.get(key);
  delete state.drafts[key];
  histories.delete(key);
  const restore = () => {                                   // the draft back, with its history, and open
    state.drafts[key] = d;
    if (history) histories.set(key, history);
    open(key);
  };
  const said = `deleted the draft ${d.title || d.id || "untitled"}`;
  if (key !== state.current) {
    store();
    draftList();
    sayUndo(said, restore);
    setTimeout(() => document.querySelector("#drafts .menu-draft-delete")?.focus());   // after the list redrawn on release
    return;
  }
  const keys = Object.keys(state.drafts).filter((k) => k !== PUBLISHED);
  if (keys.length) open(keys[0]); else newDraft();
  sayUndo(said, restore);
}

/** A published pipeline: picked, it opens as published, to run as it is or copy to change. */
function pipelineEntry(p, peers) {
  return entryRow("pipelines", p, [rowButton("Open", `Open ${p.title || p.id}`, "Open it as published: run it, or copy it to change",
                                             () => openPublished(p), `open:${P.key(p)}`)], peers);
}

/** Under a tags field: the tags in use (official first), each adding itself to the field; ones typed are left out. */
function tagHelp(input) {
  const label = input.closest("label");
  let box = label.nextElementSibling?.classList.contains("tag-suggest") ? label.nextElementSibling : null;
  if (!box) {
    box = document.createElement("div");
    box.className = "tag-chips tag-suggest";
    box.setAttribute("aria-label", "Tags in use: add one");
    label.after(box);
    input.addEventListener("input", () => tagHelp(input));
  }
  const typed = readTags(input.value).tags;
  const catalogue = [...newest(Object.values(state.tools)), ...newest(state.dataSources.filter((e) => e.kind !== "datatype")),
                     ...(state.pipelines ?? [])];
  const known = tagChoices(catalogue).filter((c) => !typed.includes(c.tag)).slice(0, 12);
  box.hidden = !known.length;
  box.replaceChildren(...known.map(({ tag, official }) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `tag-chip${official ? " official" : ""}`;
    chip.title = official ? "Official tag: add it" : "Add this tag";
    chip.textContent = tag;
    chip.addEventListener("click", () => {
      input.value = [...readTags(input.value).tags, tag].join(", ");
      input.dispatchEvent(new Event("change"));
      tagHelp(input);
    });
    return chip;
  }));
}

const LIBRARY_WIDTH = "hydrowf-studio.library-width", LIBRARY_DEFAULT = 340;

/** The library column `px` wide, kept within 240-560; `keep` remembers it (blocked storage only forgets it). */
function libraryWidth(px, keep = false) {
  const width = Math.round(Math.min(560, Math.max(240, px)));
  $("studio").style.setProperty("--lib-w", `${width}px`);
  $("lib-resize").setAttribute("aria-valuenow", String(width));
  if (keep) try { localStorage.setItem(LIBRARY_WIDTH, String(width)); } catch { /* not remembered */ }
}

// ---- the library: tools, data, configs and pipelines, the user's own and the public, narrowed by a search, by
// picked tags and by what fits the selected step

let libraryKind = "tools";
const collapsed = new Set();                                // groups (mine, public) closed while the page is open
const pickedTags = new Set();                               // the tag chips on: an entry must carry every one
let suggesting = false;                                     // tags are offered while typing, until one is picked, Escape or a press elsewhere
const KINDS = ["tools", "data", "configs", "pipelines"];

function palette() {
  const d = draft();
  const query = $("tool-filter").value;
  const step = contextStep(d);
  $("fits").disabled = !step;                               // kept in place: showing it would move the list
  $("fits-box").classList.toggle("idle", !step);
  $("fits-step").textContent = step ?? "a selected step";
  const only = Boolean(step) && $("fits").checked;
  const fitData = step ? dataFits(d, state.tools, step, state.dataSources) : new Map();
  const allTools = newest(Object.values(state.tools));
  const allData = newest(state.dataSources.filter((e) => e.kind === "data"));
  const allConfigs = newest(state.dataSources.filter((e) => e.kind === "config"));
  const all = { tools: allTools, data: allData, configs: allConfigs, pipelines: state.pipelines ?? [] };
  // the chips offer the tags of this kind's entries; a picked tag no entry of this kind carries is let go
  const choices = tagChoices(all[libraryKind]);
  for (const tag of pickedTags) if (!choices.some((c) => c.tag === tag)) pickedTags.delete(tag);
  const focused = document.activeElement?.closest?.("#tools [data-focus], #search-chips [data-focus], #search-suggest [data-focus]")?.dataset.focus;   // before the redraw
  searchChips();
  suggestTags(choices, query);
  const picked = [...pickedTags];
  const tools = allTools
    .filter((t) => matches(t, query, picked) && (!only || toolFits(d, state.tools, step, t, state.dataSources)));
  const data = allData
    .filter((e) => matches(e, query, picked) && (!only || fitData.has(P.key(e))));
  const configs = allConfigs
    .filter((e) => matches(e, query, picked) && (!only || fitData.has(P.key(e))));
  const pipelines = all.pipelines.filter((p) => matches(p, query, picked));
  const shownOf = { tools, data, configs, pipelines };
  for (const kind of KINDS) {
    $(`${kind}-count`).textContent = shownOf[kind].length;
    $(`lib-${kind}`).setAttribute("aria-pressed", String(libraryKind === kind));
  }
  const shown = shownOf[libraryKind];
  const peers = all[libraryKind];                          // a name shared across namespaces shows whole, whatever is searched
  const entry = libraryKind === "tools" ? (t) => toolEntry(d, t, peers)
    : libraryKind === "pipelines" ? (p) => pipelineEntry(p, peers) : (e) => dataEntry(d, e, step, fitData, peers);
  const searching = query.trim() !== "" || picked.length > 0;
  $("lib-usage").hidden = libraryKind !== "data";
  $("tools").replaceChildren(...groups(shown, NAMESPACES).map((group) => basin(group, entry, searching)));
  if (focused) [...document.querySelectorAll("#tools [data-focus], #search-chips [data-focus], #search-suggest [data-focus]")].find((el) => el.dataset.focus === focused)?.focus();
  if (!shown.length) {
    $("tools").textContent = state.catalogueFailed ? "The library couldn't be read: reload the page to try again."
      : !state.pipelineVersions ? "Loading the library…"   // not read yet: not empty
      : only ? `Nothing here connects to ${step}: clear "Only what connects to ${step}" to see everything.`
      : searching ? "Nothing matches the search and tags." : `No ${libraryKind} yet.`;
  }
}

/** The picked tags, as chips in the search box: pressing one drops it. */
function searchChips() {
  $("search-chips").replaceChildren(...[...pickedTags].map((tag) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "tag-chip picked";
    chip.dataset.focus = `chip:${tag}`;
    chip.setAttribute("aria-label", `Stop filtering by the tag ${tag}`);
    chip.innerHTML = "<span></span><span aria-hidden='true'>×</span>";
    chip.firstChild.textContent = tag;
    chip.addEventListener("click", () => { pickedTags.delete(tag); palette(); $("tool-filter").focus(); });
    return chip;
  }));
}

/** Under the search box while typing: the tags holding the word typed, official ones marked; picking one makes it a chip. */
function suggestTags(choices, query) {
  const offered = suggesting ? tagSuggestions(choices, query, pickedTags) : [];
  $("search-suggest").hidden = !offered.length;
  $("search-suggest").replaceChildren(...offered.map(({ tag, official, count }) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `tag-chip${official ? " official" : ""}`;
    item.dataset.focus = `suggest:${tag}`;
    item.title = `${official ? "Official tag" : "A user tag"}: ${count} ${count === 1 ? "entry" : "entries"}`;
    item.textContent = tag;
    item.addEventListener("click", () => pickTag(tag));
    return item;
  }));
}

/** Hides the suggestions without redrawing the list: a redraw on a press would swap the row under the pointer before its click. */
function closeSuggestions() {
  suggesting = false;
  $("search-suggest").hidden = true;
}

/** Makes `tag` a chip in place of the word typed for it. */
function pickTag(tag) {
  pickedTags.add(tag);
  $("tool-filter").value = withoutLastWord($("tool-filter").value);
  suggesting = false;
  palette();
  $("tool-filter").focus();
}

/** The step "Only what connects" and the rows' Add work with: the selected step, or the one selected before an entry
 *  was shown (it stays marked on the canvas); null when there is none or it is gone. */
function contextStep(d) {
  const name = state.selected?.kind === "step" ? state.selected.id : state.selected?.kind === "entry" ? state.selected.step : null;
  return name && d.steps.some((s) => s.name === name) ? name : null;
}

/** Shows `entry` (of the list's `kind`) in the panel and marks its row; the step selected stays the one rows connect to. */
function showEntry(kind, entry) {
  state.selected = { kind: "entry", entryKind: kind, id: entry.id, version: entry.version, step: contextStep(draft()) };
  panel();
  palette();
}

/** A row of the list: one button covering the row (a press anywhere shows the entry in the panel) with its name and
 *  version, its title under them, then `actions` (Add, Open, on canvas ×N). The full id, description, type and tags are
 *  in its tooltip and the panel. `peers`: the list's entries of this kind, for rowName. */
function entryRow(kind, entry, actions, peers) {
  const row = document.createElement("div");
  const shown = state.selected?.kind === "entry" && state.selected.entryKind === kind && state.selected.id === entry.id;
  row.className = `entry${shown ? " picked" : ""}`;
  const main = document.createElement("div");
  main.className = "entry-main";
  const pick = document.createElement("button");
  pick.type = "button";
  pick.className = "entry-pick";
  pick.dataset.focus = `${kind}:${P.key(entry)}`;
  const type = entry.type?.id && `${entry.type.id}${entry.type.version ? `@${entry.type.version}` : ""}`;
  pick.title = [`${entry.id}@${entry.version}`, entry.title, entry.description, type && `${kind === "configs" ? "follows " : ""}${type}`,
                entry.tags?.length && `tags: ${entry.tags.join(", ")}`, "Show it in the panel"].filter(Boolean).join("\n");
  if (shown) pick.setAttribute("aria-current", "true");
  pick.innerHTML = "<span class='entry-name'><b></b> <span class='version num'></span></span><span class='entry-title'></span>";
  const name = rowName(entry, peers);
  pick.querySelector("b").textContent = name;
  pick.querySelector(".version").textContent = entry.version;
  pick.querySelector(".entry-title").textContent = [entry.id, nameOf(entry), name].includes(entry.title) ? "" : entry.title ?? "";   // never the name twice
  pick.addEventListener("click", () => showEntry(kind, entry));
  main.append(pick);
  row.append(main, ...actions);
  if (kind !== "pipelines") {                               // onto the canvas: placed where it's dropped (dropEntry)
    row.draggable = true;
    row.addEventListener("dragstart", (e) => {
      dragged = { kind, entry, warned: false };
      e.dataTransfer.setData(DRAG_TYPE, "");                // marks the studio's own drags: a file or text dragged in isn't one
      e.dataTransfer.setData("text/plain", `${entry.id}@${entry.version}`);
      e.dataTransfer.effectAllowed = "copy";
    });
    row.addEventListener("dragend", () => { dragged = null; $("canvas").classList.remove("drop-here"); });
  }
  return row;
}

let dragged = null;                                         // the list entry being dragged: {kind, entry, warned}
const DRAG_TYPE = "application/x-hydrowf-entry";

/** A list entry dropped on the canvas at `at` (graph units), on `step` or on none: placed there, or (data or a config
 *  on a step) feeding the step's first open input it fits, as its row's Add would with that step selected. */
function dropEntry(kind, entry, step, at) {
  const plan = dropPlan(kind, entry, draft(), state.tools, step, state.dataSources);
  if (plan.feed) return addData(entry, step, plan.feed);
  const there = kind !== "tools" && P.dataBlocks(draft()).includes(P.key(entry));   // placeData only selects it then
  const want = { x: at.x - WIDTH / 2, y: at.y - 20 };       // the pointer over its title strip
  const placed = kind === "tools" ? placeTool(entry, want) : placeData(entry, want);
  if (placed && there) say(`${entry.id}@${entry.version} is on the canvas already: selected`);
  else if (placed && plan.why) say(`${plan.why}: placed beside it`);
  return placed;
}

/** A small button at a row's end: `text` shown, `label` read out (rows have many "Add"s), `act` on a press. */
function rowButton(text, label, title, act, focus) {
  const button = Object.assign(document.createElement("button"), { type: "button", className: "small entry-add", textContent: text, title });
  button.setAttribute("aria-label", label);
  button.dataset.focus = focus;
  button.addEventListener("click", act);
  return button;
}

/** Data or a config into the pipeline: it feeds `port` of `step` (an open input it fits), else goes on the canvas as
 *  a block, to wire in by dragging. Whether it went in: a published pipeline is refused (update says so). */
function addData(data, step, port) {
  if (!port) return placeData(data);
  if (!update(P.feedData(draft(), state.tools, P.key(data), { step, port: port.name }, state.dataSources))) return false;
  say(`${step}.${port.name} reads ${data.id}@${data.version}`);
  return true;
}

/** An entry of the list's `kind` into the pipeline, by the rules its row's Add follows. */
function addEntry(kind, entry) {
  if (kind === "tools") return placeTool(entry);
  const d = draft(), step = contextStep(d);
  return addData(entry, step, step ? dataFits(d, state.tools, step, state.dataSources).get(P.key(entry)) : null);
}

/** A group (the user's own, or the public) in a collapsible box. */
function basin(group, entry, searching) {
  const box = document.createElement("details");
  box.className = "basin";
  box.open = searching || !collapsed.has(group.key);        // a search shows its matches; closing stays remembered
  box.innerHTML = "<summary><span></span><span class='num'></span></summary>";
  box.querySelector("summary span").textContent = group.label;
  if (group.hint) box.querySelector("summary").title = group.hint;
  box.querySelector("summary .num").textContent = group.entries.length;
  box.addEventListener("toggle", () => {
    if (searching) return;
    if (box.open) collapsed.delete(group.key); else collapsed.add(group.key);
  });
  box.append(...group.entries.map(entry));
  return box;
}

/** An entry's tags in its panel, each a chip that narrows the list of its `kind` (opened if another is) to the
 *  entries carrying it; null without tags. The list filters on each entry's newest version: a tag only an older one
 *  (on show) carries is plain text, not a chip that would do nothing. */
function tagButtons(tags, kind, newest = tags) {
  if (!tags?.length) return null;
  const box = Object.assign(document.createElement("p"), { className: "tag-chips" });
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Tags");
  box.append(Object.assign(document.createElement("span"), { className: "muted small", textContent: "tags", ariaHidden: "true" }));
  box.append(...tags.map((tag) => {
    if (!newest?.includes(tag)) return Object.assign(document.createElement("span"), { className: "tag-chip", textContent: tag });
    const chip = Object.assign(document.createElement("button"), { type: "button", className: "tag-chip", textContent: tag,
                                                                   title: `Show only entries tagged ${tag}` });
    chip.addEventListener("click", () => { pickedTags.add(tag); showLibrary(kind); });
    return chip;
  }));
  return box;
}

/** Opens the library's list of `kind`. */
function showLibrary(kind) {
  libraryKind = kind;
  palette();
  if (kind === "data") readUsage();
}

/** Adds `tool` as a step, clear of the others, selected; false when the draft refuses (published). With a step selected that it fits, it lands beside that step (left when it feeds it, right
 *  when it reads it), linked through the first link that fits: one undo takes back both. */
function placeTool(tool, dropped = null) {
  const d = draft();
  const selected = contextStep(d);
  const join = selected && !dropped ? fitLink(d, state.tools, selected, tool, state.dataSources) : null;   // a drop links nothing
  const added = P.addStep(d, tool);
  const beside = join && editor.at(selected);
  const want = dropped ?? (beside ? { x: beside.x + (join.side === "after" ? 1 : -1) * (P.WIDEST + STEP_GAP), y: beside.y } : editor.centre());
  const at = editor.place(want, heightOf(added.draft.steps.at(-1), state.tools), true);
  let next = P.moveStep(added.draft, added.name, at.x, at.y);
  if (join) {
    try {
      next = P.link(join.format ? P.setFormat(next, added.name, join.from.output, join.format) : next,
                    state.tools, join.from, join.to, state.dataSources);
    } catch (err) { say(`${added.name} added, not linked: ${err.message}`, "error"); }
  }
  if (!update(next)) return false;
  editor.select({ kind: "step", id: added.name });
  return true;
}

const STEP_GAP = 40;                                        // between a step's slots and the step placed beside it

function toolEntry(d, tool, peers) {
  const actions = [];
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
    actions.push(used);
  }
  actions.push(rowButton("Add", `Add ${tool.title || tool.id} to the pipeline`, "Add it to the canvas", () => placeTool(tool),
                         `add:tools:${P.key(tool)}`));
  return entryRow("tools", tool, actions, peers);
}

/** A data source or config: Add with a step selected feeds the first open input of that step it fits; otherwise it
 *  places it on the canvas as a block. */
function dataEntry(d, data, step, fitData, peers) {
  const kind = data.kind === "config" ? "configs" : "data";
  const port = fitData.get(P.key(data));
  const add = rowButton("Add", `Add ${data.title || data.id} to the pipeline`,
                        port ? `Feed ${step}.${port.name} with it` : "Place it on the canvas, then drag it to an input",
                        () => addData(data, step, port), `add:${kind}:${P.key(data)}`);
  return entryRow(kind, data, [add], peers);
}

/** Puts `data` (a data source or config) on the canvas and selects it: left of the selected step, which it may feed
 *  next, else left of where a new step goes; never on a node. One already there is just selected. Whether it is
 *  there now: a published pipeline is refused (update says so). */
function placeData(data, dropped = null) {
  if (P.dataBlocks(draft()).includes(P.key(data))) { editor.select({ kind: "data", id: P.key(data) }); return true; }
  const step = contextStep(draft()), selected = step && draft().layout[step];
  const want = dropped ?? (selected ? { x: selected.x - BLOCK_LEFT, y: selected.y } : { x: editor.centre().x - BLOCK_LEFT, y: editor.centre().y });
  if (!update(P.addData(draft(), data, editor.place(want, P.BLOCK_H)))) return false;
  editor.select({ kind: "data", id: P.key(data) });
  return true;
}

const BLOCK_LEFT = 300;                                     // a new block's offset left of a step: its width and a gap

// ---- publish and run

function publish() {
  const d = draft();
  if (d.readOnly) return say(`${d.id}@${d.version} is published: Copy to edit to publish your own`, "error");
  openPipelineDialog();
}

/** The step a problem is about: problems about a step start with its name. */
const problemStep = (d, problem) => d.steps.find((s) => P.stepProblems([problem], s.name).length);

/** Takes the user to where `problem` is: the step it names, else the pipeline's own fields. */
function showProblem(d, problem) {
  const step = problemStep(d, problem);
  if (step) editor.select({ kind: "step", id: step.name });
  else openPipelineDialog(true);
}

/** Publishes the draft as it is now, once the user said yes in the Publish dialog. */
async function publishConfirmed() {
  const d = draft();
  if (d.readOnly || P.problems(d, state.tools, state.dataSources).length) return;   // changed under the dialog: ask again
  const key = state.current;
  const shape = P.pipelineShape(d, state.tools, state.dataSources);
  try {
    // opened from a draft run and published as it ran (step values too): its kept outputs can name this version
    const ran = d.fromRun && P.pipelineShape(d, state.tools, state.dataSources, { defaults: true }) === d.fromRun.shape
      ? d.fromRun.hash || d.fromRun.job : null;               // every run of what ran (its hash) names this version
    const stored = await api.publish(P.toPipeline(d, state.tools, state.dataSources));
    answered();
    if (state.drafts[key]) {                                  // not deleted meanwhile; Run compares
      state.drafts[key] = { ...state.drafts[key], published: { id: stored.id, version: stored.version, shape, ...(ran ? { ran } : {}) } };
      store();
    }
    say(ran ? `published ${stored.id}@${stored.version}, what job ${d.fromRun.job} ran: its kept outputs, and those of every run of it, can be published from Runs within a minute`
      : `published ${stored.id}@${stored.version}: Run turns on when it can run, within a minute (bump the version to publish changes)`);
    untilRunnable(stored.id, stored.version);
    refreshCatalogue();
  } catch (err) { failed(err); }
}

const readying = new Set();                                 // id@version published from here that /ogc can't run yet
const READY_TRIES = 36, READY_EVERY_MS = 5000;              // three minutes: /ogc picks a pipeline up within one

/** Look for the published `id`@`version` on /ogc until it can run: meanwhile Run says "Publishing…". */
async function untilRunnable(id, version) {
  const k = `${id}@${version}`;
  readying.add(k);
  canvas();
  try {
    for (let i = 0; i < READY_TRIES; i++) {
      await new Promise((done) => setTimeout(done, READY_EVERY_MS));
      try {
        await api.process(`${P.ogcId(id)}@${version}`);
        const d = draft();
        if (d && `${d.id}@${d.version}` === k) say(`${k} is ready: Run it`);
        return;
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) return;   // not "not yet": Run says what is wrong
      }
    }
    say(`${k} still can't run after three minutes: try Run, it says what is wrong`, "error");
  } finally {
    readying.delete(k);
    if (state.job?.ran) jobPanel();                         // its kept outputs' Publish waits for this version
    canvas();
  }
}

async function openRun() {
  const d = draft();
  if (!Object.keys(state.tools).length) return say("the tools are still loading: try Run again in a moment", "error");
  if (P.runsAs(d, P.pipelineShape(d, state.tools, state.dataSources)) === "published") {
    // a published pipeline opened as it is: its step values are fixed in it, /ogc asks only its inputs
    return runDialog(publishedRun(`${P.ogcId(d.id)}@${d.version}`), d.readOnly ? {} : P.runValues(d, state.tools), d, "the draft's");
  }
  const problems = P.problems(d, state.tools, state.dataSources);   // an id first: Run asks for one, publishes nothing
  if (problems.length) {
    showProblem(d, problems[0]);
    return say(`not yet: ${problems[0]}`, "error");
  }
  return runDialog(draftRun(P.toPipeline(d, state.tools, state.dataSources)), P.runValues(d, state.tools), d, "the draft's");
}

/** What the Run dialog runs: a published version, by its /ogc process id (namespace:name@version)... */
const publishedRun = (id) => ({ name: shownId(id), title: `Run ${shownId(id)}`, describe: () => api.process(id),
                                start: (inputs, keep) => api.run(id, inputs, keep), fixed: "publish a new version to choose",
                                missing: `${shownId(id)} can't run yet: publish it first, or, just published, try again in a minute` });
/** ...or a pipeline never published (toPipeline's JSON), run as a draft: /ogc checks it as it checks a published one. */
const draftRun = (pipeline) => ({ name: pipeline.id, title: `Run ${pipeline.id} as a draft`, describe: () => api.describeDraft(pipeline),
                                  start: (inputs, keep) => api.runDraft(pipeline, inputs, keep),
                                  fixed: "Run the draft from Build to choose" });

/** The Run dialog for `target` (publishedRun or draftRun): its fields prefilled with `values` (whose, for a value
 *  that doesn't fit), the outputs to keep offered from `keepFrom`, a draft of that pipeline. */
async function runDialog(target, values, keepFrom, whose) {
  // the hosted data the caller may use (theirs and public), offered for file and folder inputs; unreadable,
  // links are typed as before
  const hostedSoon = api.data().catch((err) => { console.warn("the Run dialog can't list data", err); return []; });
  let description;
  try { description = await target.describe(); } catch (err) {
    if (err instanceof ApiError && err.status === 404 && target.missing) return say(target.missing, "error");
    return failed(err);
  }
  answered();
  const hosted = await hostedSoon;
  const specs = new Map((keepFrom ? P.toPipeline(keepFrom, state.tools, state.dataSources).inputs : []).map((s) => [s.name, s]));
  const fields = $("run-fields");
  const error = $("run-error");
  error.textContent = "";
  const fixed = Object.keys(values).filter((name) => !(name in (description.inputs ?? {})));
  if (fixed.length) {                                        // published with them fixed: a run can't change them
    return say(`${target.name} has ${fixed.join(", ")} fixed: ${target.fixed} ${fixed.length > 1 ? "them" : "it"} at each run`, "error");
  }
  fields.replaceChildren(...Object.entries(description.inputs ?? {}).map(([name, input]) => runField(name, input, values[name],
                                                                                     P.runDataChoices(specs.get(name), hosted))));
  for (const named of fields.querySelectorAll("[data-default-from]")) {    // named after a config until typed in
    const source = fields.querySelector(`[data-input="${CSS.escape(named.dataset.defaultFrom)}"]`);
    if (!source) continue;
    // typed: a name other than the config's; Run again's recorded name follows the config only if it was its name
    const isTyped = () => named.value !== "" && named.value !== P.configLabel(source.value);
    let typed = isTyped();
    named.addEventListener("input", () => { typed = isTyped(); });
    const placeholder = named.placeholder;
    const follow = () => {
      named.disabled = runWords(source.value).length > 1;   // several configs: /ogc names each branch after its own
      named.placeholder = named.disabled ? "each branch is named after its config" : placeholder;
      if (named.disabled) named.value = "";
      else if (!typed) named.value = P.configLabel(source.value);
    };
    source.addEventListener("change", follow);
    follow();
  }
  const unfit = [...fields.querySelectorAll("[data-prefill]")].filter((c) => c.value !== c.dataset.prefill);
  error.textContent = unfit.length ? `${whose} ${unfit.map((c) => c.dataset.input).join(", ")} doesn't fit: set it here` : "";
  const keepList = $("run-keep-list");
  keepList.replaceChildren(...keepChoices(keepFrom, state.tools).map((choice) => {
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
  $("run-title").textContent = target.title;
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
      if (value === "" && control.dataset.prefill !== "") continue;         // "" set on the step is sent
      if (control.dataset.kind === "array") {
        const type = JSON.parse(control.dataset.items ?? "{}").type;
        inputs[control.dataset.input] = runWords(value).map((w) => (["integer", "number"].includes(type) ? Number(w)
          : type === "boolean" ? w === "true" : w));
        continue;
      }
      inputs[control.dataset.input] = control.type === "number" ? Number(value) : value;
    }
    const keep = [...keepList.querySelectorAll("input:checked")].map((box) => box.value);
    if (keep.length > MAX_KEEP) { error.textContent = `keep at most ${MAX_KEEP} outputs`; return; }
    start.disabled = true;                                    // one run per click
    try {
      const started = await target.start(inputs, keep);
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

/** A list of configs as checkboxes, one control as the Run dialog reads it: `value` is the checked ones, in list
 *  order, separated by spaces (a config's id@version has none), as a list field's text is. */
function configChecklist(name, refs) {
  const box = document.createElement("div");
  box.className = "checklist";
  box.setAttribute("role", "group");
  box.dataset.checklist = "true";
  box.append(...refs.map((ref) => {
    const label = document.createElement("label");
    const check = document.createElement("input");
    Object.assign(check, { type: "checkbox", value: ref, name: `run-${name}` });
    label.append(check, ` ${ref}`);
    return label;
  }));
  const checks = () => [...box.querySelectorAll("input")];
  Object.defineProperty(box, "value", {
    get: () => checks().filter((c) => c.checked).map((c) => c.value).join(" "),
    set: (text) => { const chosen = new Set(runWords(text)); for (const c of checks()) c.checked = chosen.has(c.value); },
  });
  box.focus = () => checks()[0]?.focus();
  return box;
}

function runField(name, input, value, dataChoices = []) {
  const schema = input.schema ?? {};
  const required = (input.minOccurs ?? 1) >= 1 && schema.default == null;
  let label = document.createElement("label");
  label.className = "field";
  const title = document.createElement("span");
  title.className = "field-title";
  title.textContent = `${input.title || name}${required ? " *" : ""}`;
  let control;
  const each = schema.type === "array" ? schema.items ?? {} : schema;       // a list: patterns and choices are each item's
  if (schema.type === "array" && Array.isArray(input["x-hydrowf-schemas"])) {   // configs: one branch each
    control = configChecklist(name, P.runConfigChoices(input["x-hydrowf-schemas"], state.dataSources));
    label = document.createElement("div");                  // its checkboxes have labels of their own
    label.className = "field";
    title.id = `run-title-${name}`;
    control.setAttribute("aria-labelledby", title.id);
  } else if (schema.type === "array") {
    control = document.createElement("input");
    control.spellcheck = false;
    control.placeholder = Array.isArray(schema.default) ? `(default: ${schema.default.join(" ")})` : "";
  } else if (Array.isArray(input["x-hydrowf-schemas"])) {      // a config: the ones the caller can see that fit
    control = document.createElement("select");
    control.append(new Option("", ""), ...P.runConfigChoices(input["x-hydrowf-schemas"], state.dataSources)
      .map((ref) => new Option(ref, ref)));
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
    if (dataChoices.length) {                                 // pick your data, or type any link
      const list = document.createElement("datalist");
      list.id = `run-data-${name}`;
      list.append(...dataChoices.map((choice) => new Option(choice.label, choice.s3)));
      control.setAttribute("list", list.id);
      control.placeholder = "pick your data, or type an s3:// link";
      label.append(list);
    }
  }
  const more = (each.allOf ?? []).map((part) => part?.pattern).filter((p) => typeof p === "string");
  if (input["x-hydrowf-default-from"]) {                       // left empty, /ogc names it after that config
    control.dataset.defaultFrom = input["x-hydrowf-default-from"];
    control.placeholder = `named after the ${input["x-hydrowf-default-from"]} chosen`;
  }
  Object.assign(control.dataset, { input: name, kind: schema.type ?? "string", required: String(required),
                                   ...(each.pattern ? { pattern: each.pattern } : {}),
                                   ...(more.length ? { patterns: JSON.stringify(more) } : {}),
                                   ...(schema.type === "array" ? { items: JSON.stringify(each) } : {}) });
  label.append(title, control);
  if (schema.type === "array") {
    const hint = document.createElement("small");
    hint.className = "muted small";
    hint.textContent = control.dataset.checklist ? "each one checked runs as its own branch, in this order"
      : Array.isArray(each.enum) ? `in order, separated by spaces, from: ${each.enum.join(" ")}` : "in order, separated by spaces";
    label.append(hint);
  }
  if (input.description) {                                  // shown, not a tooltip: it says which file goes where
    const note = document.createElement("small");
    Object.assign(note, { className: "muted small", id: `run-note-${name}`, textContent: input.description });
    control.setAttribute("aria-describedby", note.id);
    label.append(note);
  }
  if (value != null) {                                       // null: an optional input left unset
    if (control.type === "checkbox") control.checked = value === true;
    else control.value = control.dataset.prefill = Array.isArray(value) ? value.join(" ") : String(value);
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
    const want = $("jobs-filter").value;                    // all, or one status ("running" takes accepted too)
    const shown = jobs.filter((job) => !want || (want === "running" ? ACTIVE.includes(job.status) : job.status === want));
    if (!shown.length) {
      $("jobs").replaceChildren(Object.assign(document.createElement("p"), { className: "muted small",
        textContent: jobs.length ? "No run has that status." : "No runs yet: build a pipeline and press Run…" }));
      return;
    }
    $("jobs").replaceChildren(...shown.map((job) => {
      const item = document.createElement("button");
      item.className = `job status-${job.status}`;
      item.innerHTML = "<strong class='num'></strong><small></small>";
      item.querySelector("strong").textContent = shownId(job.processID ?? job.jobID);
      item.querySelector("small").textContent = `${job.status} · ${String(job.created ?? "").replace("T", " ").slice(0, 16)}`;
      item.querySelector("small").className = "num";
      item.dataset.job = job.jobID;
      item.setAttribute("aria-pressed", String(state.job?.id === job.jobID));   // the open run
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
  for (const row of $("jobs").children) row.setAttribute("aria-pressed", "false");
  $("job").replaceChildren();
  canvas();
}

async function showJob(id) {
  stopPolling();
  for (const row of $("jobs").children) row.setAttribute("aria-pressed", String(row.dataset.job === id));
  state.job = { id, generation, record: null, steps: {}, kept: [], paused: null, ...handledOf(id), results: null,
                logStep: null, log: null, logError: "", logScroll: null };   // the open step log: its read, its place
  editor.fitView();                                         // its statuses are on the steps: show them all
  $("job").replaceChildren(Object.assign(document.createElement("p"), { className: "muted", textContent: "Opening the run…" }));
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
    const inputs = answer.inputs && typeof answer.inputs === "object" ? answer.inputs : null;   // the values it ran with
    const branches = answer.branches && typeof answer.branches === "object" ? answer.branches : {};   // copy -> {step, config}
    const stored = answer.draft && typeof answer.draft === "object" ? answer.draft : null;   // a draft run: {hash, pipeline}
    const ran = stored && { hash: String(stored.hash ?? ""),
                            pipeline: Array.isArray(stored.pipeline?.steps) ? stored.pipeline : null };   // else unreadable
    Object.assign(job, { record, steps, kept, paused, results, pipeline, inputs, branches, ran });
    answered();
    if (record.status === "failed" && !job.logStep && !job.failureShown) {   // why it failed, without a search
      job.failureShown = true;
      job.logStep = Object.keys(steps).find((k) => steps[k] === "failed") ?? null;
    }
    if (job.logStep) await readLog(job, current);
  } catch (err) {
    if (!current()) return;
    if (err instanceof ApiError && err.status === 404) { closeJob(); say(`job ${job.id} is gone`); listJobs(); return; }
    failed(err);
  }
  jobPanel();
  canvas();                                                 // the statuses only: the side panel keeps what's typed
  if (ACTIVE.includes(job.record?.status)) pollTimer = setTimeout(() => pollJob(job), POLL_MS);
  else if (finished) { listJobs(); readUsage(); }              // it ended while shown: the counts and storage changed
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

/** Shows `step`'s log (and inputs) in the open run, or none; read now, followed while the run polls. */
async function openStepLog(job, step) {
  Object.assign(job, { logStep: step, log: null, logError: "", logScroll: null });
  delete $("job").querySelector(".step-log pre")?.dataset.placed;   // the old step's place isn't this one's
  jobPanel();
  if (!step) return;
  await readLog(job);
  if (state.job === job) jobPanel();
}

/** The run's own name for a step drawn on its canvas: itself, or its first copy when it ran once per config. */
const runStepKey = (job, name) => (name in job.steps ? name
  : Object.keys(job.steps).find((k) => job.branches?.[k]?.step === name) ?? null);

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
  const said = job.record.message || job.id;
  const { made } = whatRan(job);                            // what it ran, published since: the name to know it by
  head.querySelector("p").textContent = !job.ran ? said
    : made ? `draft run · published as ${made.id}@${made.version} · ${said}` : `draft run · hash ${job.ran.hash.slice(0, 12)} · ${said}`;
  head.querySelector("ul").append(...Object.entries(job.steps).map(([step, status]) => {
    const li = document.createElement("li");
    li.className = `status-${status}`;
    const open = document.createElement("button");
    open.className = "step-button";
    open.dataset.step = step;
    open.setAttribute("aria-pressed", String(job.logStep === step));
    open.title = job.logStep === step ? "Close its log" : "Show its log";
    const branch = job.branches?.[step];                    // a copy of a step run once per config: which one
    open.textContent = `${step}: ${status}${branch ? ` · ${branch.config}` : ""}`;
    open.addEventListener("click", () => {
      if (job.logStep === step) return openStepLog(job, null);
      editor.select({ kind: "step", id: branch?.step ?? step });   // shown on the canvas too: it opens the log
      if (job.logStep !== step) openStepLog(job, step);        // a step the canvas doesn't draw
    });
    li.append(open);
    return li;
  }));
  box.append(head);
  if (job.logStep && runDraft(job)) box.append(inputsView(job));
  if (job.logStep) box.append(logView(job, job.logScroll));
  if (focused) box.querySelector(`[data-step="${CSS.escape(focused)}"]`)?.focus();
  if (logFocused) box.querySelector(".step-log pre")?.focus({ preventScroll: true });
  if (job.paused) box.append(pausedNotice(job));
  if (job.results) box.append(resultList(job));
  if (job.kept.length) box.append(keptList(job));
  if (job.pipeline && runDraft(job)) {
    const again = document.createElement("button");
    again.textContent = "Run again…";
    again.title = job.inputs ? "Start a new run of this version with this run's values, to change some"
      : "Start a new run of this version (this run's values weren't recorded: its fields show the defaults)";
    again.addEventListener("click", () => runDialog(publishedRun(`${P.ogcId(job.pipeline.id)}@${job.pipeline.version}`),
                                                    job.inputs ?? {}, runDraft(job), "this run's"));
    const build = document.createElement("button");
    build.textContent = "Open in Build";
    build.title = "Open this version in Build, to copy it and change what failed or what to try next";
    build.addEventListener("click", () => {
      const ran = state.pipelineVersions.find((p) => p.id === job.pipeline.id && p.version === job.pipeline.version);
      if (!ran) return say(`${job.pipeline.id}@${job.pipeline.version} is no longer in the registry`, "error");
      openPublished(ran);
      view("build");
    });
    box.append(Object.assign(document.createElement("menu"), { className: "actions" }));
    box.lastChild.append(again, build);
  } else if (job.ran?.pipeline && runDraft(job)) {          // a draft run: again, as it ran (checked again today)
    const again = document.createElement("button");
    again.textContent = "Run again…";
    again.title = job.inputs ? "Start a new run of this draft as it ran, with this run's values, to change some"
      : "Start a new run of this draft as it ran (this run's values weren't recorded: its fields show the defaults)";
    again.addEventListener("click", () => runDialog(draftRun(job.ran.pipeline), job.inputs ?? {}, runDraft(job), "this run's"));
    const opened = document.createElement("button");
    opened.textContent = "Open as a draft";
    opened.title = "Open the pipeline this run used as a new draft in Build, to change it or publish it";
    opened.addEventListener("click", () => {
      openWhatRan(job);
      say(`opened what job ${job.id} ran as a draft: publish it unchanged to publish the run's kept outputs`);
    });
    const publishRan = document.createElement("button");
    publishRan.textContent = "Publish what ran";
    publishRan.disabled = Boolean(made);
    publishRan.title = made ? `Published as ${made.id}@${made.version}`
      : "Publish the pipeline this run used, as it ran: then its kept outputs can be published";
    publishRan.addEventListener("click", () => publishWhatRan(job));
    box.append(Object.assign(document.createElement("menu"), { className: "actions" }));
    box.lastChild.append(again, opened, publishRan);
  }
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

/** The open step's inputs: what fed each one in this run. */
function inputsView(job) {
  const box = document.createElement("section");
  box.className = "step-inputs";
  box.setAttribute("aria-label", `Inputs of ${job.logStep}`);
  const title = document.createElement("h4");
  title.textContent = `Inputs · ${job.logStep}`;
  const list = document.createElement("dl");
  for (const { port, text, note, config } of P.runStepInputs(runDraft(job), job.logStep, job.inputs, job.branches?.[job.logStep])) {
    const name = document.createElement("dt");
    name.textContent = port;
    const value = document.createElement("dd");
    value.textContent = text;
    const more = document.createElement("small");
    more.className = "muted";
    more.textContent = ` · ${note}`;
    value.append(more);
    if (config) value.append(" ", ...configValue(job, `${job.logStep}/${port}`, config));
    list.append(name, value);
  }
  box.append(title, list);
  return box;
}

/** A Show button for the config that fed an input, and its value (read-only) while shown; the run view redraws
 *  while it follows the job, so what is open is kept on the job. */
function configValue(job, where, key) {
  const open = (job.openConfigs ??= new Set());
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "small";
  toggle.textContent = open.has(where) ? "Hide" : "Show";
  toggle.setAttribute("aria-expanded", String(open.has(where)));
  toggle.title = `The settings of ${key}`;
  toggle.dataset.configToggle = where;
  toggle.addEventListener("click", () => {
    if (open.has(where)) open.delete(where); else open.add(where);
    jobPanel();                                                // redrawn: the new button takes the focus back
    [...document.querySelectorAll("[data-config-toggle]")].find((b) => b.dataset.configToggle === where)?.focus();
  });
  if (!open.has(where)) return [toggle];
  const config = state.dataSources.find((e) => e.kind === "config" && P.key(e) === key);
  const shown = document.createElement("pre");
  shown.className = "config-value num";
  shown.tabIndex = 0;                                        // scrollable by keyboard
  shown.textContent = config ? JSON.stringify(config.value, null, 2)
    : "Not in the registry, or not yours to read: its settings can't be shown.";
  return [toggle, shown];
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
  const { made, waiting } = whatRan(job);
  list.append(...job.kept.map((ref) => {
    const item = document.createElement("li");
    const name = document.createElement("code");
    name.textContent = ref;
    const button = document.createElement("button");
    button.className = "small";
    button.textContent = "Publish…";
    const gone = job.deleted.has(ref);
    const published = job.published.has(ref);
    button.disabled = !done || gone || published || waiting;
    button.title = gone ? "deleted" : published ? "published: it is your data now" : !done ? why
      : job.ran && !made ? FIRST_WHAT_RAN : waiting ? WAITING_WHAT_RAN : "Publish it as a data source of yours";
    button.addEventListener("click", () => (job.ran && !made ? firstWhatRan(job) : openPublish(job, ref, made)));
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

/** For a draft run: the pipeline published from here that runs what it ran (null: none yet), and whether /ogc
 *  doesn't offer it yet (just published). A published pipeline's run: neither. */
function whatRan(job) {
  const old = job.ran && Object.values(state.drafts).find((d) => d?.published?.ran === job.id);
  if (old) { old.published.ran = job.ran.hash; store(); }  // recorded by job (before #86): every run of it matches now
  const made = job.ran ? P.ranAs(state.drafts, { id: job.id, hash: job.ran.hash }) : null;
  return { made, waiting: Boolean(made) && readying.has(`${made.id}@${made.version}`) };
}

const FIRST_WHAT_RAN = "Publish what ran first: the published data names the pipeline that made it";
const WAITING_WHAT_RAN = "What ran is published: this turns on when the run service has it, within a minute";

/** A draft run's output, published or saved before what ran is: publish what ran first, said why. */
function firstWhatRan(job) {
  openWhatRan(job);
  say(`first publish what job ${job.id} ran (unchanged): the data names the pipeline that made it. Then publish the output from Runs`);
  publish();                                                // a problem it finds is said instead
}

/** Publish kept output `ref` of `job`; `made` ({id, version}) names the pipeline that runs what a draft run ran. */
function openPublish(job, ref, made = null) {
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
      const stored = await api.publishOutput(jobId, step, output, { ...publishBody(fields), ...(made ? { pipeline: made } : {}) });
      answered();
      $("publish-dialog").close();
      say(`published ${stored.id}@${stored.version} (${stored.visibility === "public" ? "public" : "only you"})`);
      job.published.add(ref);
      if (state.job === job) jobPanel();
      refreshCatalogue();                                     // the library's Data has it
    } catch (err) {
      failed(err, (text) => { error.textContent = text; }, "publishing again answers that it exists if it went through");
    } finally {
      start.disabled = false;
    }
  };
  tagHelp($("publish-form").elements.tags);
  $("publish-dialog").showModal();
}

/** A result saved as a config of the user's (configResults: a file whose datatype names its schema). */
function openSaveConfig(job, { result, step, output, schema }, made = null) {
  const form = $("config-form");
  form.reset();                                             // nothing carried over from another result's save
  namespaced(form.elements.id, "", "my-config");
  const error = $("config-error");
  error.textContent = "";
  $("config-title").textContent = `Save ${result} of job ${job.id} as a config`;
  $("config-schema").textContent = schema;
  form.onsubmit = async (event) => {
    event.preventDefault();
    const fields = idFields(form);
    const problem = publishProblem(fields, "config");
    if (problem) { error.textContent = problem; return; }
    const start = $("config-start");
    start.disabled = true;                                    // one save per click
    try {
      const stored = await api.saveOutputAsConfig(job.id, step, output, { ...configBody(fields, schema), ...(made ? { pipeline: made } : {}) });
      answered();
      $("config-dialog").close();
      say(`saved ${stored.id}@${stored.version} as a config (${stored.visibility === "public" ? "public" : "only you"}): ` +
          "runs can use it within a minute");
      refreshCatalogue();                                     // the configs a run can pick
    } catch (err) {
      failed(err, (text) => { error.textContent = text; }, "saving again answers that it exists if it went through");
    } finally {
      start.disabled = false;
    }
  };
  tagHelp($("config-form").elements.tags);
  $("config-dialog").showModal();
}

function resultList(job) {
  const results = job.results;
  const ran = job.ran?.pipeline ?? (state.pipelineVersions ?? []).find((p) => p.id === job.pipeline?.id && p.version === job.pipeline?.version);
  const { made, waiting } = whatRan(job);
  const saveable = Object.fromEntries(configResults(ran, state.tools, state.dataSources, job.branches, results)
    .map((r) => [r.result, r]));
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
    const where = link?.s3 ?? link?.href ?? "";
    if (where) {                                              // the storage address: for scripts, not to read
      const copy = Object.assign(document.createElement("button"), { type: "button", className: "small", title: where,
                                                                      textContent: "Copy address" });
      copy.addEventListener("click", () => navigator.clipboard.writeText(where)
        .then(() => say(`copied ${where}`), () => say(`can't copy here: ${where}`, "error")));
      item.append(copy);
    }
    if (Array.isArray(link?.files) && link.files.length) item.append(` (${link.files.length} files${link.truncated ? "+" : ""})`);
    if (Object.hasOwn(saveable, name)) {
      const save = document.createElement("button");
      save.className = "small";
      save.textContent = "Save as config…";
      save.disabled = waiting;
      save.title = job.ran && !made ? FIRST_WHAT_RAN : waiting ? WAITING_WHAT_RAN
        : `Save this file as a config of ${saveable[name].schema}: runs can choose it`;
      save.addEventListener("click", () => (job.ran && !made ? firstWhatRan(job) : openSaveConfig(job, saveable[name], made)));
      item.append(" ", save);
    }
    list.append(item);
  }
  return list;
}

// ---- an entry's details in the panel: a tool, config, data or pipeline of the list, its versions and files

/** "Add to pipeline" in an entry's details; off, saying why, while a published pipeline is on show (`add` null). */
function addToPipeline(add) {
  const box = Object.assign(document.createElement("div"), { className: "entry-use" });
  const button = Object.assign(document.createElement("button"), { type: "button", className: "primary", textContent: "Add to pipeline" });
  box.append(button);
  if (add) button.addEventListener("click", add);
  else {
    button.disabled = true;
    box.append(Object.assign(document.createElement("p"), { className: "muted small",
      textContent: "A published pipeline is on show: Copy to edit it, or open a draft, to add to one." }));
  }
  return box;
}

/** The entry on show in the panel (state.selected of kind "entry"), from the catalogue: its details, or what became of it. */
function entryPanel(d, sel) {
  const pool = sel.entryKind === "tools" ? Object.values(state.tools) : sel.entryKind === "pipelines" ? state.pipelineVersions ?? []
    : state.dataSources.filter((e) => e.kind === (sel.entryKind === "configs" ? "config" : "data"));
  const { versions, picked } = entryOnShow(pool, sel.id, sel.version);
  if (!picked) {
    return [Object.assign(document.createElement("p"), { className: "muted",
      textContent: `${sel.id} is no longer in the library: it was removed, or isn't shared with you any more.` })];
  }
  const mine = NAMESPACES.includes(picked.id.split("/")[0]);
  const pick = (v) => { state.selected = { ...sel, version: v.version }; panel(); };
  const add = d.readOnly ? null : () => addEntry(sel.entryKind, picked);
  if (sel.entryKind === "tools") return toolDetails(versions, mine, picked, pick, add);
  const placed = P.dataBlocks(d).includes(P.key(picked));   // the full view edits the block on the canvas
  if (sel.entryKind === "configs") return configDetails(versions, mine, picked, pick, add, placed ? () => openConfigView(P.key(picked)) : null);
  if (sel.entryKind === "pipelines") return pipelineDetails(versions, mine, picked, pick);
  const box = document.createElement("div");
  datumDetails(box, picked, mine, { versions, pick, add });
  return [box];
}

/** A tool's details: about it, Add to pipeline, its versions (the user's own can be removed; `pick(v)` shows one),
 *  the picked version's image, inputs, outputs and resources. */
function toolDetails(versions, mine, picked, pick, add) {
  const el = (tag, text = "", className = "") => Object.assign(document.createElement(tag), { textContent: text, className });
  const head = el("div");
  head.append(el("h4", `${picked.title || picked.id} · ${picked.id}@${picked.version}`),
              ...[picked.description && el("p", picked.description, "muted small"), tagButtons(picked.tags, "tools", versions[0]?.tags),
                  mine && editDetails(head, versions[0])].filter(Boolean));
  const ports = (list) => {
    const ul = el("ul", "", "results");
    ul.append(...(list?.length ? list.map((port) => {
      const li = el("li");
      li.append(el("span", port.name, "num"), el("span", ` ${portLine(port)}`, "muted small"));
      if (port.description) li.title = port.description;
      return li;
    }) : [el("li", "none", "muted small")]));
    return ul;
  };
  const runs = [`cpu ${picked.cpu ?? DEFAULTS.cpu}`, `${picked.ram_mb ?? DEFAULTS.ram_mb} MB`, picked.network && "reads the internet",
    picked.memoizable && "same inputs give the same outputs",
    NAMESPACES.includes(PLATFORM) && `runs on ${(picked.runs_on ?? DEFAULTS.runs_on).join(" and ") || "nothing"}`];   // tool-authors
  return [head, addToPipeline(add), el("h5", "Versions"), versionList(versions, mine, picked, pick),
    el("h5", "Image"), el("p", picked.image, "num small"), el("h5", "Inputs"), ports(picked.inputs),
    el("h5", "Outputs"), ports(picked.outputs), el("h5", "Resources"), el("p", runs.filter(Boolean).join(" · "), "muted small")];
}

/** An entry's versions, newest first, each pickable (`pick(v)`); the user's own can be removed. */
function versionList(versions, mine, picked, pick) {
  const el = (tag, text = "", className = "") => Object.assign(document.createElement(tag), { textContent: text, className });
  const table = el("table", "", "versions"), head = el("tr");
  head.append(el("th", "Version"), el("th", "Seen by"), el("th"), ...(mine ? [el("th")] : []));
  for (const th of head.children) th.scope = "col";
  table.append(el("thead"), el("tbody"));
  table.tHead.append(head);
  for (const v of versions) {
    const row = el("tr", "", v === picked ? "picked" : ""), choose = Object.assign(el("button", v.version, "version-pick num"), { type: "button" });
    choose.setAttribute("aria-pressed", String(v === picked));
    choose.setAttribute("aria-label", `version ${v.version}`);
    choose.addEventListener("click", () => {
      pick(v);                                              // redraws the panel: focus goes to the version now on show
      $("panel").querySelector(".versions [aria-pressed='true']")?.focus();
    });
    const cell = (...nodes) => { const td = el("td"); td.append(...nodes); return td; };
    row.append(cell(choose), cell(el("span", v.visibility === "public" ? "public" : "only you", "muted small")),
      cell(...(v === versions[0] ? [el("span", "newest", "badge")] : [])));
    if (mine) {
      const withdraw = Object.assign(el("button", "Remove", "remove"), { type: "button" });
      withdraw.setAttribute("aria-label", `Remove version ${v.version}`);
      withdraw.addEventListener("click", () => withdrawEntry(v, withdraw));
      row.append(cell(withdraw));
    }
    table.tBodies[0].append(row);
  }
  return table;
}

/** A config's details: about it, Add to pipeline, its versions (the user's own can be removed; `pick(v)` shows one),
 *  the settings of `picked` as an outline, and (`openFull`: in Build, when that version is on the canvas) its full view. */
function configDetails(versions, mine, picked, pick, add, openFull = null) {
  const el = (tag, text = "", className = "") => Object.assign(document.createElement(tag), { textContent: text, className });
  const head = el("div");
  head.append(el("h4", `${picked.title || picked.id} · ${picked.id}@${picked.version}`),
              el("p", [picked.description, picked.type && `follows ${picked.type.id}@${picked.type.version}`].filter(Boolean).join(" · "), "muted small"),
              ...[tagButtons(picked.tags, "configs", versions[0]?.tags), mine && editDetails(head, versions[0])].filter(Boolean));
  const settings = el("div", "", "library-peek");
  drawOutline(settings, picked.value, { open: openTo(picked.value, 2) });
  const full = openFull && Object.assign(el("button", "Open full view", "small open-view"), { type: "button" });
  full?.addEventListener("click", openFull);
  return [head, addToPipeline(add), el("h5", "Versions"), versionList(versions, mine, picked, pick),
          el("h5", `Settings of ${picked.version}`), settings, ...(full ? [full] : [])];
}

/** A published pipeline's details: about it (`mine`: Edit details), its versions (`pick(v)` shows one), and Open (as
 *  published: run it, or copy it to change). */
function pipelineDetails(versions, mine, picked, pick) {
  const el = (tag, text = "", className = "") => Object.assign(document.createElement(tag), { textContent: text, className });
  const head = el("div");
  head.append(el("h4", `${picked.title || picked.id} · ${picked.id}@${picked.version}`),
              ...[picked.description && el("p", picked.description, "muted small"), tagButtons(picked.tags, "pipelines", versions[0]?.tags),
                  mine && editDetails(head, versions[0])].filter(Boolean));
  const open = Object.assign(el("button", "Open", "primary"), { type: "button", title: "Open it as published: run it, or copy it to change" });
  open.addEventListener("click", () => openPublished(picked));
  const actions = el("div", "", "entry-use");
  actions.append(open);
  return [head, actions, el("h5", "Versions"), versionList(versions, false, picked, pick)];
}

/** Removes one of the user's config or tool versions, after asking: it leaves the list, past runs keep it. */
async function withdrawEntry(entry, button) {
  const what = entry.kind === "tool"
    ? "It leaves every list and new pipelines can't use it; the registry refuses while a pipeline uses it."
    : "It leaves every list and can't be picked for new runs; pipelines and runs that name it keep it.";
  if (!confirm(`Remove ${entry.id}@${entry.version}? ${what} Its version number can't be published again.`)) return;
  button.disabled = true;                                   // one withdrawal per click
  try {
    await api.withdraw(idParts(entry.id), entry.version);
    answered();
    say(`removed ${entry.id}@${entry.version}`);
    refreshCatalogue();                                     // Build's panel moves to the newest version left
  } catch (err) {
    failed(err, say, "it may be removed already");
    refreshCatalogue();                                     // the panel shows what is left
    button.disabled = false;
  }
}

/** Edit details under an entry's title, in `head` (the entry is in one of the user's namespaces): its title,
 *  description and tags, changed in place on every version (hydrowf-core labels.md). The form opens with `newest`'s,
 *  the version the registry compares `was` with. */
function editDetails(head, newest) {
  const button = Object.assign(document.createElement("button"), { type: "button", className: "small edit-details", textContent: "Edit details" });
  button.addEventListener("click", () => openDetailsForm(head, newest));
  return button;
}

function openDetailsForm(head, newest) {
  const opened = { title: newest.title ?? null, description: newest.description ?? "", tags: newest.tags ?? [] };   // the registry's defaults
  const form = document.createElement("form");
  form.className = "details-form";
  form.innerHTML = `<label class="field"><span class="field-title">title *</span><input name="title"></label>
    <label class="field"><span class="field-title">description</span><textarea name="description" rows="3"></textarea></label>
    <label class="field"><span class="field-title">tags</span><input name="tags" spellcheck="false" placeholder="nextgen, my-basin"
      title="Words that help find it: lower-case letters, digits and dashes, commas or spaces between"></label>
    <p class="muted small">Changes every version's title, description and tags. Pipelines and runs keep working: nothing they read changes.</p>
    <p class="field-problem" role="alert"></p>
    <menu class="actions"><button type="submit" class="primary">Save</button><button type="button">Cancel</button></menu>`;
  const { title, description, tags } = form.elements, problem = form.querySelector(".field-problem");
  Object.assign(title, { value: opened.title ?? "" });
  Object.assign(description, { value: opened.description });
  Object.assign(tags, { value: opened.tags.join(", ") });
  const save = form.querySelector("[type=submit]");
  const refocus = () => { if (document.activeElement === document.body) $("panel").querySelector(".edit-details")?.focus(); };
  const close = () => { panel(); setTimeout(refocus); };     // after a click panel() redraws late (pressing)
  form.querySelector("[type=button]").addEventListener("click", close);
  form.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const typed = readTags(tags.value);
    const why = !title.value.trim() ? "a title is needed" : typed.problem;
    if (why) return void (problem.textContent = why);
    const edit = labelEdit(opened, { title: title.value.trim(), description: description.value.trim(), tags: typed.tags });
    if (!edit) return close();
    save.disabled = true;                                   // one save per click
    try {
      await api.editDetails(idParts(newest.id), edit.set, edit.was);
      answered();
      say(`saved the details of ${newest.id}`);
      await refreshCatalogue();                             // every version's panel and row show them
      refocus();
    } catch (err) {
      const stale = err instanceof ApiError && err.status === 409;
      const again = stale || (err instanceof ApiError && err.outcome === "unknown");   // show what is stored now
      const tell = (text) => { if (form.isConnected && !again) problem.textContent = text; else say(text, "error"); };
      if (stale) tell(`someone changed the details of ${newest.id} meanwhile: here they are now`);
      else failed(err, tell, "it may have been saved: here is what is stored now");
      if (again) return refreshCatalogue().then(refocus);
      save.disabled = false;
    }
  });
  head.replaceChildren(head.querySelector("h4"), form);
  title.focus();
}

/** Storage use, under the list's Data tab and in the header's bar: its own call, as /ogc may not be able to say it. */
function readUsage() {
  api.usage().then((usage) => {
    $("lib-usage").textContent = usageText(usage) + (atQuota(usage) ? ": new runs and uploads are refused until you delete some" : "");
    quota(usage);
  }, () => {
    $("lib-usage").textContent = "storage use can't be read right now";
    $("quota-text").textContent = "unknown";
  });
}

/** The header's storage bar: the total against the quota, full (and red) at the quota. */
function quota(usage) {
  const share = usage.quota ? Math.min(1, usage.total / usage.quota) : 0;
  $("quota-fill").style.width = share > 0 ? `max(2px, ${share * 100}%)` : "0";   // a little stored still shows
  $("quota-fill").classList.toggle("full", atQuota(usage));
  $("quota-text").textContent = usage.quota != null ? `${size(usage.total)} / ${size(usage.quota)}` : size(usage.total);
}

const datumCache = new Map();                               // id@version -> its detail (files), read once: a redraw shows it again

/** Data's details into `box`: about it, Add to pipeline (`add(detail)`; null is off, while a published pipeline is on
 *  show), its `versions` (`pick(v)` shows one), catalog links, files, and (`mine`)
 *  Delete. Its files are read from /ogc once (datumCache); a redraw makes a new box, so an older load lands off the page. */
async function datumDetails(box, entry, mine, { versions = null, pick = null, add = null } = {}) {
  const parts = idParts(entry.id);
  if (!parts) return box.replaceChildren(Object.assign(document.createElement("p"), { className: "field-problem", textContent: `${entry.id} isn't a data id the studio can open` }));
  const k = P.key(entry);
  const loading = document.createElement("p");
  loading.className = "muted";
  loading.textContent = `Loading ${entry.title || entry.id}…`;
  box.replaceChildren(loading);
  let detail;
  if (!datumCache.has(k)) datumCache.set(k, api.datum(parts, entry.version));
  const asked = datumCache.get(k);
  const forget = () => { if (datumCache.get(k) === asked) datumCache.delete(k); };   // not a newer ask's answer
  try { detail = await asked; } catch (err) {
    forget();                                               // asked again next time
    failed(err, (text) => {                                 // in the panel that failed, not the bar at the bottom
      const problem = document.createElement("p");
      problem.className = "field-problem";
      problem.setAttribute("role", "alert");
      problem.textContent = `${entry.title || entry.id} can't be opened: ${text}`;
      box.replaceChildren(problem);
    });
    return;
  }
  if (fileLinks(detail, () => null).unreadable) forget();   // storage down: asked again next time
  answered();
  box.replaceChildren();
  const head = document.createElement("div");
  head.innerHTML = "<h4></h4><p class='muted small'></p>";
  // labels from the catalogue (`entry`), read again after Edit details; /ogc's copy may be up to a minute old
  head.querySelector("h4").textContent = `${entry.title || entry.id} · ${detail.id}@${detail.version}`;
  head.querySelector("p").textContent = [entry.description, detail.type && `${detail.type.id}@${detail.type.version}`,
                                         detail.visibility === "owner" ? "only you" : detail.visibility].filter(Boolean).join(" · ");
  const tags = tagButtons(entry.tags, "data", versions?.[0]?.tags ?? entry.tags);   // the library entry's, which the list filters on
  if (tags) head.append(tags);
  if (mine && versions) head.append(editDetails(head, versions[0]));
  box.append(head, addToPipeline(add && (() => add(detail))));
  if (versions) {
    box.append(Object.assign(document.createElement("h5"), { textContent: "Versions" }), versionList(versions, false, entry, pick));
    // drawn after panel() looked for the version picked: focus goes back to it, not the page
    if (document.activeElement === document.body) box.querySelector(".versions [aria-pressed='true']")?.focus();
  }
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
    box.append(Object.assign(document.createElement("h5"), { textContent: "Files" }), list);
    if (truncated) box.append("(more files than shown)");
    const sized = files.filter((f) => f.size != null);
    if (sized.length) head.querySelector("p").append(` · ${size(sized.reduce((sum, f) => sum + f.size, 0))}${truncated ? " or more" : ""}`);
  }
  if (mine) {
    const actions = Object.assign(document.createElement("menu"), { className: "actions" });
    const remove = document.createElement("button");
    remove.className = "danger";
    remove.textContent = "Delete this data";
    remove.addEventListener("click", async () => {
      if (!confirm(`Delete ${detail.id}@${detail.version}? It is removed (runs naming it are refused) and its files ` +
                   "are deleted. This can't be undone.")) return;
      remove.disabled = true;                               // one delete per click
      try {
        const answer = await api.deleteData(parts, detail.version);
        answered();
        say(deletedText(detail.id, detail.version, answer));
        datumCache.delete(k);
        box.replaceChildren();                              // a box redrawn meanwhile is off the page: no harm
        refreshCatalogue();                                 // Build's list and panel: it is gone
      } catch (err) {
        failed(err, say, "it may be deleted already; deleting again is safe");
        remove.disabled = false;
      }
    });
    actions.append(remove);
    box.append(actions);
  }
}

// ---- adding to the library (docs/design/library.md): data, files straight to S3 with the keys /ogc hands out, then
// published as the user's data; a config, a JSON or YAML file read by config-text/ and published as an entry

let chosen = { files: [], folder: false };   // from an input's Files (upload.js selection), never re-made from entries
let written = null;                 // {key, uploadId, items, folder}: written to S3, its publish not accepted yet
let uploading = false;              // while true the dialog stays open and its selection can't change
let addKind = "data";               // what the Add dialog adds: "data", "config" or "tool"
let configFile = null;              // the config file chosen in the Add dialog
let pinnedImage = null;             // the tool image Read pinned; editing the image field clears it
let readTurn = 0;                   // bumped by an edit or a new dialog: a Read answering after that is dropped
let labelText = "";                 // the contract as the last label filled it (JSON)
let toolWork = { value: {}, text: null, tab: "form" };   // the contract both views edit; text: the JSON / YAML view's, unread
let toolImage = null;               // what Read found: the entrypoint, command's hint

/** The Add dialog's kind: its source shows and is sent; the other's fieldset is disabled, so FormData leaves it out. */
function setAddKind(kind) {
  addKind = kind;
  $("add-title").textContent = { data: "Add data", config: "Add a config", tool: "Add a tool" }[kind];
  for (const [k, id] of [["data", "add-data"], ["config", "add-config"], ["tool", "add-tool"]]) {
    Object.assign($(id), { hidden: k !== kind, disabled: k !== kind });
  }
  $("upload-start").textContent = { data: "Upload and publish", config: "Publish", tool: "Publish tool" }[kind];
  $("add-about-more").open = kind !== "tool";               // a tool's description and tags wait under Details
  $("upload-error").textContent = "";
}

/** Publishes the chosen file as a config: read as hydrowf-core reads a config upload, then checked by the registry. */
async function addConfig(form) {
  const error = $("upload-error"), fields = idFields(form);
  const problem = (configFile ? null : "choose a JSON or YAML file")
    ?? (configFile.size > MAX_CONFIG_FILE ? `${configFile.name} is ${size(configFile.size)}: a config is at most 256 KB as JSON` : null)
    ?? (fields.schema ? null : "choose the schema it follows") ?? publishProblem(fields, "config");
  if (problem) { error.textContent = problem; return; }
  const start = $("upload-start");
  start.disabled = true;                                    // one publish per click
  error.textContent = "";
  try {
    const { value } = await api.configText(await configFile.text());
    const valueProblem = configValueProblem(value);
    if (valueProblem) { error.textContent = valueProblem; return; }
    const stored = await api.publish(configEntry(fields, fields.schema, value));
    answered();
    $("upload-dialog").close();
    say(`published ${stored.id}@${stored.version} as a config (${stored.visibility === "public" ? "public" : "only you"}): ` +
        "it is under Yours in the library's Configs");
    refreshCatalogue();
  } catch (err) {
    failed(err, (text) => { error.textContent = text; }, "publishing again answers that it exists if it went through");
  } finally {
    start.disabled = false;
  }
}

/** Read: pins the image and fills the contract box from its label, and the About fields it gives defaults for. */
async function readImage() {
  const form = $("upload-form"), error = $("upload-error"), note = $("add-tool-pinned");
  const ref = $("add-tool-image").value.trim(), turn = ++readTurn;
  if (!ref) { error.textContent = "name an image to read"; return; }
  const button = $("add-tool-read");
  button.disabled = true;
  error.textContent = "";
  note.textContent = `reading ${ref}…`;
  try {
    const found = await api.image(ref);
    if (turn !== readTurn) return;                         // the image was edited, or the dialog reopened
    pinnedImage = found.image;
    toolImage = found;
    const untouched = toolWork.text === null && [labelText, "{}"].includes(JSON.stringify(toolWork.value));
    $("add-tool-use-label").hidden = !found.contract || untouched;   // a label never replaces what was typed unasked
    if (found.contract && untouched) useLabel();
    else {
      if (!found.contract && untouched) {
        toolWork = { value: {}, text: null, tab: toolWork.tab };   // another image's label, untouched: not this one's
        labelText = "";
      }
      drawTool();
      if (!found.contract) $("add-tool-how").open = true;   // no label: the author says how it runs
    }
    const ignored = found.ignored.length ? ` (its ${found.ignored.join(", ")} ignored: the studio sets them)` : "";
    const entry = found.entrypoint ? ` Its entrypoint, run when command is left out: ${JSON.stringify(found.entrypoint)}.` : "";
    note.textContent = `pinned: ${found.image}. ` + (found.contract && !untouched ? "Its label differs from what you've typed: Use its label replaces it."
      : found.contract ? `How it runs comes from its label${ignored}.`
      : `${found.label_problem ?? "It has no org.hydrowf.tool label: describe how it runs below."}${entry}`);
    const fill = (name, value) => { if (value && !form.elements[name].value.trim()) form.elements[name].value = value; };
    fill("id", nameFrom(ref.split("@")[0].split("/").pop().split(":")[0]));
    fill("title", found.title);
    fill("description", found.description);
    fill("tags", found.tags.join(", "));
    if (form.elements.description.value.trim() || form.elements.tags.value.trim()) $("add-about-more").open = true;
    const version = form.elements.version;                 // starts at 1.0.0: replaced only while untouched
    if (found.version && version.value === version.defaultValue) version.value = found.version;
  } catch (err) {
    if (turn !== readTurn) return;
    note.textContent = "";
    failed(err, (text) => { error.textContent = text; });
  } finally {
    button.disabled = false;
  }
}

/** Publishes the pinned image with the contract as a tool; the registry checks it with hydrowf-core's Tool. */
async function addTool(form) {
  const error = $("upload-error"), fields = idFields(form), image = pinnedImage;
  const problem = (image ? null : "read the image first: publishing pins it to a digest") ?? publishProblem(fields, "tool");
  if (problem && problem === readTags(fields.tags).problem) $("add-about-more").open = true;   // the field it names, shown
  if (problem) { error.textContent = problem; return; }
  const start = $("upload-start");
  start.disabled = true;                                    // one publish per click
  error.textContent = "";
  try {
    if (!(await readToolText(false))) { $("add-tool-how").open = true; return; }   // the text to fix, shown
    const cant = unreadable(toolWork.value);
    if (cant.length) { $("add-tool-how").open = true; error.textContent = cant.join("; "); return; }
    if (toolChecks().some((p) => !p.warn)) {
      $("add-tool-how").open = true;
      error.textContent = "fix what's listed under How it runs first";
      return;
    }
    const stored = await api.publish(toolBody(fields, image, toolWork.value));
    answered();
    $("upload-dialog").close();
    say(`published the tool ${stored.id}@${stored.version} (${stored.visibility === "public" ? "public" : "only you"}): ` +
        "it is under Yours in the library's Tools");
    refreshCatalogue();
  } catch (err) {
    failed(err, (text) => { error.textContent = text; }, "publishing again answers that it exists if it went through");
  } finally {
    start.disabled = false;
  }
}

/** The JSON / YAML view's text read into the contract (the config reader refuses anything but an object). `toForm`:
 *  also switch to the form, refused (said) when the form can't show what the text holds. */
async function readToolText(toForm) {
  const error = $("upload-error");
  if (toolWork.tab === "text" && toolWork.text !== null) {
    const sent = toolWork.text;
    try {
      toolWork.value = (await api.configText(sent)).value;
      answered();
    } catch (err) { failed(err, (text) => { error.textContent = text; }); return false; }
    if (toolWork.text !== sent) return readToolText(toForm);   // typed on while it was read: read the newer text
    toolWork.text = null;
  }
  const cant = unreadable(toolWork.value);
  if (toForm && cant.length) { error.textContent = `the form can't show this: ${cant.join("; ")}`; return false; }
  if (toForm) toolWork.tab = "form";
  error.textContent = "";
  return true;
}

/** The datatype ids and schema versions the user can see, for the pickers and their problems; null before the
 *  catalogue has answered (nothing is said unknown then). */
function knownRefs() {
  const datatypes = state.dataSources.filter((e) => e.kind === "datatype");
  if (!datatypes.length) return { datatypes: null, schemas: null };
  return { datatypes: new Set(datatypes.map((e) => e.id)), schemas: new Set(schemaChoices(state.dataSources).map(P.key)) };
}

/** Shows the contract's problems and what the form doesn't show; returns the problems. */
function toolChecks() {
  const cant = toolWork.text === null ? unreadable(toolWork.value) : [];
  const readable = toolWork.text === null && !cant.length;
  const problems = readable ? toolProblems(toolWork.value, knownRefs()) : cant.map((text) => ({ at: "", text }));
  const more = readable && toolWork.tab === "form" ? moreSettings(toolWork.value) : [];
  $("add-tool-more").textContent = more.length
    ? `${more.length} more setting${more.length === 1 ? "" : "s"} in the JSON / YAML view: ${more.join(", ")}` : "";
  $("add-tool-summary").textContent = toolWork.text !== null || cant.length ? "edited as JSON / YAML"
    : Object.keys(toolWork.value).length ? summaryLine(toolWork.value) : "not described yet";
  $("add-tool-problems").replaceChildren(...problems.map((p) => Object.assign(document.createElement("li"),
    { textContent: p.warn ? `check: ${p.text} (the registry decides)` : p.text })));
  for (const field of $("add-tool-form").querySelectorAll("[data-at]")) {
    if (problems.some((p) => p.at === field.dataset.at)) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
  }
  return problems;
}

/** Draws the contract in its view: the form, or the JSON / YAML text. */
function drawTool() {
  if (toolWork.tab === "form" && unreadable(toolWork.value).length) toolWork.tab = "text";
  for (const button of document.querySelectorAll("[data-tool-tab]")) {
    button.setAttribute("aria-pressed", String(button.dataset.toolTab === toolWork.tab));
  }
  const { datatypes, schemas } = knownRefs();
  $("tool-datatypes").replaceChildren(...[...(datatypes ?? [])].sort().map((id) => new Option(id)));
  $("tool-schemas").replaceChildren(...[...(schemas ?? [])].map((k) => new Option(k)));
  if (toolWork.tab === "text") $("add-tool-contract").value = toolWork.text ?? JSON.stringify(toolWork.value, null, 2);
  else {
    const opened = $("add-tool-form").querySelector(":scope > details")?.open;   // a redraw keeps Advanced as the user left it
    $("add-tool-form").replaceChildren(portsPart("inputs"), portsPart("outputs"), runPart(), resourcesPart(), advancedPart(opened));
  }
  $("add-tool-form").hidden = toolWork.tab !== "form";
  $("add-tool-text").hidden = toolWork.tab !== "text";
  return toolChecks();
}

/** A contract change from the form: drawn again when the form's shape changes, else only checked (keeps focus). */
function setContract(value, redraw = false) {
  toolWork.value = value;
  if (redraw) drawTool();
  else toolChecks();
}

function runPart() {
  const part = document.createElement("div");
  part.innerHTML = `<h4>Command and args</h4><label class="field"><span class="field-title">command</span><input class="mono" spellcheck="false" data-at="command"></label>
    <label class="field"><span class="field-title">args <span class="muted">(words; "a word with spaces" in quotes)</span></span><textarea rows="3" class="mono" spellcheck="false" data-at="args"></textarea></label>
    <div class="tool-chips"></div>
    <p class="muted small">Each {name} is replaced when it runs: an input's name by its value, an output's {name_format} by the datatype its step picks, {workdir} by the working folder, {cpu} by the cpu count, {run} by the run's id.</p>`;
  const v = toolWork.value;
  const command = part.querySelector("input"), args = part.querySelector("textarea");   // after the ports: chips hold their names
  const entry = toolImage?.entrypoint;
  command.placeholder = entry?.length ? `empty: the image's own, ${JSON.stringify(entry)}` : "empty: the image's own entrypoint";
  for (const [field, name] of [[command, "command"], [args, "args"]]) {
    const text = wordsText(v[name] ?? []);
    field.value = text ?? "";
    field.disabled = text === null;                      // args added when an input is set, or a word holding a "
    if (text === null) field.placeholder = "edited in the JSON / YAML view";
    field.addEventListener("input", () => setContract(withSetting(toolWork.value, name, words(field.value))));
  }
  fillChips(part.querySelector(".tool-chips"), args);
  return part;
}

/** The insert chips: {name} for each input, each output's format, and the runtime's names. Refilled alone when a name
 *  changes: drawing the whole form then would swallow the click that took the focus away. */
function fillChips(chips, args) {
  chips.replaceChildren(Object.assign(document.createElement("span"), { className: "muted small", textContent: "put in args:" }));
  const meaning = chipMeanings(toolWork.value);
  for (const name of Object.keys(meaning)) {
    const chip = Object.assign(document.createElement("button"), { type: "button", textContent: `{${name}}`, disabled: args.disabled,
      title: `put {${name}} in args: ${meaning[name]}` });
    chip.addEventListener("click", () => {
      const before = args.value.slice(0, args.selectionStart);
      args.setRangeText(`${before && !/\s$/.test(before) ? " " : ""}{${name}}`, args.selectionStart, args.selectionEnd, "end");
      args.dispatchEvent(new Event("input"));
      args.focus();
    });
    chips.append(chip);
  }
}

function portsPart(side) {
  const part = document.createElement("div");
  part.innerHTML = `<h4></h4><div class="port-rows"></div><button type="button"></button>`;
  part.querySelector("h4").textContent = side === "inputs" ? "Inputs" : "Outputs";
  const ports = toolWork.value[side] ?? [];
  part.querySelector(".port-rows").append(...ports.map((port, i) => portRow(side, i, port)));
  const add = part.querySelector(":scope > button");
  add.textContent = side === "inputs" ? "+ input" : "+ output";
  add.addEventListener("click", () => {                     // the ports now: edits since the last draw are in toolWork only
    const now = toolWork.value[side] ?? [];
    setContract(withSetting(toolWork.value, side, [...now, newPort(side, now)]), true);
  });
  return part;
}

/** One port: name, type and the fields its type takes; optional, remove, and its description behind a disclosure. */
function portRow(side, i, port) {
  const at = `${side}.${i}`;
  const row = document.createElement("div");
  row.className = "port-row";
  row.innerHTML = `<input class="port-name" spellcheck="false" aria-label="name" data-at="${at}.name"><select aria-label="type"></select>
    <span class="port-fields"></span><label class="tool-check"><input type="checkbox"> optional</label>
    <button type="button" class="remove" aria-label="remove">✕</button>
    <details><summary class="muted small">description</summary><textarea rows="2" aria-label="description"></textarea></details>`;
  const update = (change, redraw = false) => {
    const ports = [...toolWork.value[side]];
    ports[i] = change(ports[i]);
    setContract(withSetting(toolWork.value, side, ports), redraw);
  };
  const name = row.querySelector(".port-name");
  name.value = port.name ?? "";
  name.addEventListener("input", () => update((p) => withPortField(p, "name", name.value)));
  name.addEventListener("change", () => fillChips($("add-tool-form").querySelector(".tool-chips"), $("add-tool-form").querySelector("textarea")));
  const type = row.querySelector("select");
  type.append(...typesFor(side).map((t) => new Option(t, t)));
  type.value = port.type;
  type.addEventListener("change", () => update((p) => withType(p, type.value, side), true));
  const optional = row.querySelector(".tool-check input");
  optional.checked = Boolean(port.optional);
  optional.addEventListener("change", () => update((p) => withPortField(p, "optional", optional.checked)));
  row.querySelector(".remove").addEventListener("click", () => setContract(
    withSetting(toolWork.value, side, toolWork.value[side].filter((_, j) => j !== i)), true));
  const description = row.querySelector("textarea");
  description.value = port.description ?? "";
  row.querySelector("details").open = Boolean(port.description);
  description.addEventListener("input", () => update((p) => withPortField(p, "description", description.value)));
  const fields = row.querySelector(".port-fields");
  for (const field of portFields(side, port.type).filter((f) => f !== "formats" && f !== "pattern")) {
    fields.append(portField(field, port, side, at, update));
  }
  return row;
}

function portField(field, port, side, at, update) {
  const input = (attrs) => Object.assign(document.createElement("input"), { spellcheck: false, value: portText(port, field), ...attrs });
  let el;
  if (field === "many") {
    const label = Object.assign(document.createElement("label"), { className: "tool-check" });
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: Boolean(port.many) });
    box.addEventListener("change", () => update((p) => withPortField(p, "many", box.checked), true));
    label.append(box, " list");
    return label;
  }
  if (field === "file_format" || (field === "default" && (port.type === "boolean" || (port.type === "enum" && !port.many)))) {
    el = document.createElement("select");
    const choices = field === "file_format" ? ["json", "yaml"] : port.type === "boolean" ? ["true", "false"] : port.symbols ?? [];
    el.append(new Option(field === "file_format" ? "file as json" : "no default", ""), ...choices.map((c) => new Option(c, c)));
    const value = portText(port, field);
    if (value && !choices.includes(value)) el.append(new Option(`${value} (not a value)`, value));   // shown, and a problem
    el.value = value;
    el.addEventListener("change", () => update((p) => withPortField(p, field, el.value)));
  } else {
    const placeholder = {
      data: side === "outputs" && port.type !== "dataset" ? "datatype (several: formats)" : "datatype",
      schemas: "schema@version, …", symbols: "values, comma-separated", default: port.many ? "default words" : "default",
      path: side === "outputs" ? "path it is written to *" : `path (inputs/${port.name || "name"})`,
    }[field];
    el = input({ placeholder, className: field === "path" ? "mono" : "" });
    if (field === "data") el.setAttribute("list", "tool-datatypes");
    if (field === "schemas") el.setAttribute("list", "tool-schemas");
    el.addEventListener("input", () => update((p) => withPortField(p, field, el.value)));
    if (field === "symbols") {                              // the default picker lists them: redrawn alone (see fillChips)
      el.addEventListener("change", () => {
        const row = el.closest(".port-row"), now = toolWork.value[side][Number(at.split(".")[1])];
        row.querySelector(`[data-at="${at}.default"]`)?.replaceWith(portField("default", now, side, at, update));
      });
    }
  }
  el.setAttribute("aria-label", field);
  el.title = { data: "datatype", schemas: "schema versions", symbols: "values", file_format: "written as" }[field] ?? field;
  el.dataset.at = `${at}.${field}`;
  return el;
}

function resourcesPart() {
  const part = document.createElement("div");
  part.innerHTML = `<h4>Resources</h4><div class="field-row">
      <label class="field"><span class="field-title">cpu</span><input type="number" min="0" step="any" data-at="cpu"></label>
      <label class="field"><span class="field-title">ram MB</span><input type="number" min="1" step="1" data-at="ram_mb"></label></div>`;
  const v = toolWork.value;
  for (const name of ["cpu", "ram_mb"]) {
    const field = part.querySelector(`[data-at=${name}]`);
    field.value = v[name] ?? DEFAULTS[name];
    field.addEventListener("input", () => setContract(withSetting(toolWork.value, name, field.value === "" ? null : Number(field.value))));
  }
  return part;
}

/** Advanced, folded unless a setting differs from Tool's default: the internet, reuse, where it runs. */
function advancedPart(opened = false) {
  const part = document.createElement("details");
  part.className = "optional";
  part.innerHTML = `<summary>Advanced</summary>
    <label class="tool-check"><input type="checkbox" data-s="network"> reads the internet</label>
    <label class="tool-check"><input type="checkbox" data-s="memoizable"> same inputs give the same outputs (runs reuse them)</label>
    <div data-at="runs_on"><span class="muted small">runs on</span> <label class="tool-check"><input type="checkbox" data-run="argo"> argo</label>
      <label class="tool-check"><input type="checkbox" data-run="hpc"> hpc</label></div>`;
  const v = toolWork.value;
  part.open = opened || Boolean(v.network || v.memoizable) || (v.runs_on !== undefined && String(v.runs_on) !== String(DEFAULTS.runs_on));
  for (const box of part.querySelectorAll("[data-s]")) {
    box.checked = Boolean(v[box.dataset.s]);
    box.addEventListener("change", () => setContract(withSetting(toolWork.value, box.dataset.s, box.checked)));
  }
  const runs = [...part.querySelectorAll("[data-run]")];
  for (const box of runs) {
    box.checked = (v.runs_on ?? DEFAULTS.runs_on).includes(box.dataset.run);
    box.addEventListener("change", () => setContract(withSetting(toolWork.value, "runs_on", runs.filter((b) => b.checked).map((b) => b.dataset.run))));
  }
  return part;
}

/** The image's label as the contract, replacing what was typed. */
function useLabel() {
  toolWork = { value: toolImage.contract, text: null, tab: unreadable(toolImage.contract).length ? "text" : "form" };
  labelText = JSON.stringify(toolImage.contract);
  $("add-tool-use-label").hidden = true;
  const problems = drawTool();                             // folded to its summary line, unless it has problems
  if (toolWork.tab === "text" || problems.some((p) => !p.warn)) $("add-tool-how").open = true;
}

/** Copy as label: the contract and the About fields, one line of JSON for LABEL org.hydrowf.tool. */
async function copyLabel() {
  if (!(await readToolText(false))) return;
  const form = $("upload-form");
  const about = { title: form.elements.title.value.trim(), description: form.elements.description.value.trim(),
    tags: readTags(form.elements.tags.value).tags };
  try {
    await navigator.clipboard.writeText(labelJson(toolWork.value, about));
    say("copied: put it in the Dockerfile as LABEL org.hydrowf.tool='<the copied JSON>' (a ' inside needs '\\'')");
  } catch {
    $("upload-error").textContent = "the browser didn't let the page copy: open JSON / YAML and copy from there";
  }
}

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

/** Readies the Add menu under `button`, before its popovertarget opens it: Config needs a schema to follow, and Tool
 *  is offered to tool-authors (a hint; the registry decides). */
function placeAddMenu(button) {
  const menu = $("add-menu"), schemas = schemaChoices(state.dataSources).length > 0;
  const config = menu.querySelector("[data-add=config]");
  config.disabled = !schemas;                              // the reason is shown, not a tooltip: a disabled button gets no focus
  config.querySelector("small").textContent = schemas ? "From a JSON or YAML file" : "Needs a schema to follow: none yet";
  menu.querySelector("[data-add=tool]").hidden = !NAMESPACES.includes(PLATFORM);
  const at = button.getBoundingClientRect();
  Object.assign(menu.style, { top: `${at.bottom + 4}px`, left: `${Math.max(8, Math.min(at.left, innerWidth - 268))}px` });
}

/** The Add dialog, on `kind` ("data", "config", or "tool" for tool-authors). */
function openUpload(kind) {
  const form = $("upload-form");
  form.reset();
  namespaced(form.elements.id, "", { config: "my-config", tool: "my-tool" }[kind] ?? "my-data");
  chosen = selection([], false);
  showChosen();
  configFile = null;
  $("add-config-chosen").textContent = "";
  const schemas = schemaChoices(state.dataSources);
  $("add-config-schema").replaceChildren(...schemas.map((s) => new Option(`${s.title || s.id} (${P.key(s)})`, P.key(s))));
  pinnedImage = null;
  toolImage = null;
  $("add-tool-use-label").hidden = true;
  toolWork = { value: {}, text: null, tab: "form" };
  labelText = "";
  $("add-tool-how").open = false;                          // folded: "not described yet" until a Read or the author opens it
  $("add-tool-form").replaceChildren();                    // the last dialog's form: its Advanced isn't carried over
  drawTool();
  readTurn++;
  $("add-tool-pinned").textContent = "";
  setAddKind(kind === "config" && schemas.length ? "config" : kind === "tool" && NAMESPACES.includes(PLATFORM) ? "tool" : "data");
  $("upload-error").textContent = "";
  $("upload-progress").hidden = true;
  const types = uploadTypes(state.dataSources);
  $("upload-type").replaceChildren(...types.map((t) => new Option(`${t.title || t.id} (${t.id}@${t.version})`, P.key(t))));
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (addKind === "config") return addConfig(form);
    if (addKind === "tool") return addTool(form);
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
      refreshCatalogue();                                   // the library's Data has it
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
  tagHelp($("upload-form").elements.tags);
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
    const { readOnly: _r, owner: _o, ...read } = P.normalizeDraft(parsed?.kind === "pipeline" ? P.fromPipeline(parsed) : parsed);
    d = read;                                                // checked before it's kept; a file is the user's draft, never "published"
  } catch {
    return say(`${file.name} isn't a draft or a pipeline`, "error");
  }
  newDraft(d);
  say(`imported ${file.name}`);
}

async function refreshCatalogue() {
  try {
    const [tools, dataSources, datatypes, configs, schemas, pipelines] = await Promise.all([
      api.tools(), api.dataSources(), api.datatypes(), api.configs(), api.schemas(), api.pipelines()]);
    answered();
    state.tools = Object.fromEntries(tools.map((t) => [P.key(t), t]));
    state.dataSources = [...dataSources, ...datatypes, ...configs, ...schemas];
    state.pipelineVersions = pipelines;                     // every version: a run's canvas draws the one it ran
    state.pipelines = newest(pipelines);
    state.catalogueFailed = false;                          // before show(): its palette() reads it
    datumCache.clear();                                     // files and visibility may have changed
    show();
    readUsage();
    if (state.job?.results && $("studio").dataset.view === "runs") jobPanel();   // its results' Save as config buttons
  } catch (err) {
    state.catalogueFailed = !state.pipelineVersions;          // never read: the list says so after the bar clears
    failed(err);
    palette();
  }
}

/** Whether Delete is meant for the canvas: it is shown, and nothing else (a field, a dialog) has the focus. */
function deleting() {
  const active = document.activeElement;
  if (viewing) return false;                                // the config view: its block isn't on show
  return !active || active === document.body || $("canvas").contains(active);
}

function wire() {
  const menu = (id, act) => $(id).addEventListener("click", () => { $("pipeline-menu").hidePopover(); act(); });
  menu("new", () => newDraft());
  menu("export", exportDraft);
  $("messages").addEventListener("click", () => say(""));       // the bar stays until replaced or dismissed
  menu("import-button", () => $("import").click());
  for (const v of ["build", "runs"]) $(`view-${v}`).addEventListener("click", () => view(v));
  $("pipeline-menu").addEventListener("beforetoggle", (e) => {     // under its button: popovers open centred
    if (e.newState !== "open") return;
    const at = $("pipeline-menu-button").getBoundingClientRect();
    Object.assign($("pipeline-menu").style, { top: `${at.bottom + 4}px`, left: `${Math.max(8, Math.min(at.left, innerWidth - 328))}px` });
  });
  $("fit").addEventListener("click", () => editor.fitView());
  $("undo").addEventListener("click", () => step("undo"));
  $("redo").addEventListener("click", () => step("redo"));
  // a draft is laid out and saved; a run or a published version only in this view, as a drag is
  const arrangeBy = (down) => {
    const laid = (d) => P.arrange(d, (s) => heightOf(s, state.tools), { ...editor.room(), down });
    if (editor.readOnly) editor.arrangeView(laid(editor.draft).layout);
    else update(laid(draft()));
    editor.fitView();
  };
  $("arrange").addEventListener("click", () => arrangeBy(false));
  $("arrange-down").addEventListener("click", () => arrangeBy(true));
  for (const box of ["panel", "pipeline-menu"]) {
    $(box).addEventListener("pointerdown", (e) => {        // a select's popup or a context menu can keep the release
      if (e.button === 0 && !e.target.closest("select")) pressing = true;
    }, true);
  }
  const released = () => {
    if (!pressing) return;
    setTimeout(() => {                                      // after the click the release makes
      pressing = false;
      if (panelLater) { panelLater = false; panel(); }
      if (draftsLater) { draftsLater = false; draftList(); }
    });
  };
  document.addEventListener("pointerup", released, true);
  document.addEventListener("pointercancel", released, true);
  window.addEventListener("blur", released);
  $("publish").addEventListener("click", publish);
  $("publish-pipeline-cancel").addEventListener("click", () => $("publish-pipeline-dialog").close());
  $("publish-pipeline-start").addEventListener("click", () => {   // a button, not submit: Enter in a field never publishes
    $("publish-pipeline-dialog").close();
    if (pipelineForRun) openRun(); else publishConfirmed();
  });
  $("copy-to-edit").addEventListener("click", copyToEdit);
  $("run").addEventListener("click", openRun);
  $("import").addEventListener("change", (e) => {
    if (e.target.files[0]) importDraft(e.target.files[0]);
    e.target.value = "";
  });
  $("tool-filter").addEventListener("input", () => { suggesting = true; palette(); });
  const escapeSuggestions = (e) => {                       // Escape closes them, not the config view behind (nor clears the search)
    e.preventDefault();
    e.stopPropagation();
    closeSuggestions();
    $("tool-filter").focus();
  };
  $("tool-filter").addEventListener("keydown", (e) => {
    if (e.isComposing) return;                              // Enter ends an IME composition: not a pick
    const first = $("search-suggest").hidden ? null : $("search-suggest").querySelector("button");
    if (e.key === "ArrowDown" && first) { e.preventDefault(); first.focus(); }
    else if (e.key === "Enter" && first) { e.preventDefault(); pickTag(first.textContent); }
    else if (e.key === "Escape" && first) escapeSuggestions(e);
    else if (e.key === "Backspace" && !e.target.value && pickedTags.size) { pickedTags.delete([...pickedTags].at(-1)); palette(); }
  });
  $("search-suggest").addEventListener("keydown", (e) => {
    const items = [...$("search-suggest").querySelectorAll("button")], at = items.indexOf(document.activeElement);
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (step) { e.preventDefault(); (items[at + step] ?? (step < 0 ? $("tool-filter") : items[at])).focus(); }
    else if (e.key === "Escape") escapeSuggestions(e);
  });
  document.addEventListener("pointerdown", (e) => {        // the suggestions close like a menu: a press anywhere else
    if (suggesting && !e.target.closest?.(".lib-search")) closeSuggestions();
  });
  document.querySelector(".lib-search").addEventListener("focusout", (e) => {   // Tab past them: they would cover what has the focus
    if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) closeSuggestions();   // null (a press): pointerdown decides
  });
  let storedWidth = null;
  try { storedWidth = localStorage.getItem(LIBRARY_WIDTH); } catch { /* blocked storage: the default */ }
  libraryWidth(Number(storedWidth) || LIBRARY_DEFAULT);
  const handle = $("lib-resize");
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();                                     // no text selected while dragging
    handle.setPointerCapture(e.pointerId);
    const left = $("studio").getBoundingClientRect().left;
    const move = (m) => libraryWidth(m.clientX - left);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", () => {   // up or cancelled: the canvas refits itself (its ResizeObserver)
      handle.removeEventListener("pointermove", move);
      libraryWidth(Number(handle.getAttribute("aria-valuenow")), true);
    }, { once: true });
  });
  handle.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
    if (step) { e.preventDefault(); libraryWidth(Number(handle.getAttribute("aria-valuenow")) + step, true); }
  });
  $("fits").addEventListener("change", palette);
  for (const kind of KINDS) {
    $(`lib-${kind}`).addEventListener("click", () => showLibrary(kind));
  }
  const startWith = (kind) => {                              // everything of that kind: no old search or tags
    libraryKind = kind;
    $("tool-filter").value = "";
    pickedTags.clear();
    palette();
    $("tool-filter").focus();
  };
  $("start-tools").addEventListener("click", () => startWith("tools"));
  $("start-pipelines").addEventListener("click", () => startWith("pipelines"));
  $("refresh-jobs").addEventListener("click", listJobs);
  $("jobs-filter").addEventListener("change", listJobs);
  $("lib-add").addEventListener("click", (e) => placeAddMenu(e.currentTarget));
  const canvasEl = $("canvas"), dropBox = canvasEl.parentElement;   // the box: its start card and toolbar sit over the svg
  dropBox.addEventListener("dragover", (e) => {
    if (!dragged || !e.dataTransfer.types.includes(DRAG_TYPE) || $("studio").dataset.view !== "build" || viewing) return;
    if (draft()?.readOnly) {                                // not allowed: the cursor says so, the message bar says why once
      if (!dragged.warned) { dragged.warned = true; refusedReadOnly(); }
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    canvasEl.classList.add("drop-here");
  });
  dropBox.addEventListener("dragleave", (e) => { if (!dropBox.contains(e.relatedTarget)) canvasEl.classList.remove("drop-here"); });
  dropBox.addEventListener("drop", (e) => {
    e.preventDefault();
    canvasEl.classList.remove("drop-here");
    if (!dragged || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
    const { kind, entry } = dragged, node = e.target.closest?.(".node");
    dragged = null;
    dropEntry(kind, entry, node && !node.dataset.slot && !node.dataset.block ? node.dataset.step : null, editor.toGraph(e.clientX, e.clientY));
  });
  $("add-menu").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-add]");
    if (!b || b.disabled) return;
    $("add-menu").hidePopover();
    openUpload(b.dataset.add);
  });
  $("add-tool-read").addEventListener("click", readImage);
  $("add-tool-copy").addEventListener("click", copyLabel);
  $("add-tool-use-label").addEventListener("click", useLabel);
  $("add-tool-form").addEventListener("keydown", (e) => {   // Enter in a port field would submit the dialog: publish
    if (e.key === "Enter" && e.target.tagName === "INPUT") e.preventDefault();
  });
  $("add-tool-contract").addEventListener("input", (e) => { toolWork.text = e.target.value; toolChecks(); });
  for (const button of document.querySelectorAll("[data-tool-tab]")) {
    button.addEventListener("click", async () => {
      if (button.dataset.toolTab === toolWork.tab) return;
      if (button.dataset.toolTab === "text") toolWork = { ...toolWork, tab: "text", text: null };
      else if (!(await readToolText(true))) return;
      drawTool();
    });
  }
  $("add-tool-image").addEventListener("input", () => {   // another image: Publish needs a fresh Read; the box stays
    readTurn++;                                           // and drops a Read still on its way ("reading…" too)
    $("add-tool-pinned").textContent = pinnedImage ? "changed: Read it again to pin it" : "";
    pinnedImage = null;
  });
  $("add-config-file").addEventListener("change", (e) => {
    configFile = e.target.files[0] ?? null;
    $("add-config-chosen").textContent = configFile ? `${configFile.name}, ${size(configFile.size)}` : "";
  });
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
  $("run-cancel").addEventListener("click", () => $("run-dialog").close());
  $("publish-cancel").addEventListener("click", () => $("publish-dialog").close());
  $("config-cancel").addEventListener("click", () => $("config-dialog").close());
  menu("delete-draft", () => deleteDraft(state.current));
  $("config-back").addEventListener("click", closeConfigView);
  $("config-view-text").addEventListener("input", () => { viewFooter(); band?.(null); });   // changed text: its lines no longer match
  const outlineHead = Object.assign(document.createElement("div"), { className: "outline-head" });
  crumbNav = Object.assign(document.createElement("nav"), { className: "crumbs" });
  crumbNav.setAttribute("aria-label", "Where you are in the settings");
  searchBox = Object.assign(document.createElement("input"), { type: "search", className: "outline-search",
    placeholder: "Find a key or value" });
  searchBox.setAttribute("aria-label", "Find a key or value in the settings");
  searchBox.addEventListener("input", () => {             // a cleared search shows the outline at the selection
    viewState().search = searchBox.value;
    if (searchBox.value.trim()) drawView(); else reveal();
  });
  searchBox.addEventListener("keydown", (e) => {          // Escape clears the search before it closes the view
    if (e.key !== "Escape" || !searchBox.value) return;
    e.preventDefault();
    e.stopPropagation();
    viewState().search = "";
    reveal();
  });
  outlineHead.append(searchBox, crumbNav);
  outlineTree = document.createElement("div");
  $("config-outline").append(outlineHead, outlineTree);
  crumbNav.addEventListener("click", (e) => {
    const crumb = e.target.closest("button[data-focus]");
    if (!crumb) return;
    viewState().focus = JSON.parse(crumb.dataset.focus);
    drawView();
    $("config-outline").scrollTop = 0;
  });
  $("config-outline").addEventListener("click", (e) => {
    const row = e.target.closest("[data-at]");          // an outline row, a search match, a table row or cell
    if (row) select(JSON.parse(row.dataset.at), "outline");
  });
  $("config-expand").addEventListener("click", () => { viewState().open = openTo(configEdits.get(viewing).value, EXPAND_DEPTH); drawView(); });
  $("config-collapse").addEventListener("click", () => { viewState().open = new Set(); drawView(); });
  $("config-layout").addEventListener("click", (e) => {
    const picked = e.target.closest("[data-layout]");
    if (!picked) return;
    layout = picked.dataset.layout;
    drawView();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && viewing && !document.querySelector("dialog[open], :popover-open")) { e.preventDefault(); return closeConfigView(); }
    if ((e.key === "Delete" || e.key === "Backspace") && state.selected && state.selected.kind !== "entry" && deleting() && !document.querySelector("dialog[open], :popover-open")) {
      e.preventDefault();
      const what = { step: `step ${state.selected.id}`, data: `data ${state.selected.id} (and what it fed)` }[state.selected.kind]
        ?? "a link";
      const before = draft();
      editor.deleteSelected();
      if (draft() !== before) sayUndo(`removed ${what}`);   // nothing removed: no Undo that would undo something else
      return;
    }
    // F2 renames the selected step or block on the canvas, wherever the focus is but in a field, a dialog or a menu
    if (e.key === "F2" && !e.target.closest?.("input, textarea, select, [contenteditable]")
        && !document.querySelector("dialog[open], :popover-open") && renameOnCanvas(state.selected)) {
      e.preventDefault();
      return;
    }
    // Ctrl+Z undoes, Ctrl+Shift+Z or Ctrl+Y redoes (⌘ on a Mac): on the Build view, not while typing in a field,
    // which has its own undo, nor under a dialog
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === "z" || key === "y") && $("studio").dataset.view === "build"
        && !viewing && !e.target.closest?.("input, textarea, select, [contenteditable]")
        && !document.querySelector("dialog[open], :popover-open")) {
      e.preventDefault();
      step(key === "y" || e.shiftKey ? "redo" : "undo");
    }
  });
}

wire();
if (state.drafts[PUBLISHED]) open(PUBLISHED);              // the published pipeline on show before the reload
else if (!Object.keys(state.drafts).length) newDraft(); else open(Object.keys(state.drafts)[0]);
refreshCatalogue();
document.fonts?.ready.then(() => { refit(); canvas(); });   // titles were trimmed with the fallback font
listJobs();
