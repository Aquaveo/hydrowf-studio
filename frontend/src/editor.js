// The SVG canvas: a draft's steps, with the tool's linkable inputs on the left (file, directory, dataset ports)
// and its linkable outputs on the right (file and directory), the links between them, and data blocks (pills with
// one output) wired into inputs by dashed links. It holds a draft,
// redraws it on every change, and reports changes through onChange; pipeline.js makes the edits.
import * as P from "./pipeline.js";
import { cutMiddle } from "./ids.js";

const NS = "http://www.w3.org/2000/svg";
export const WIDTH = 240;
const DOUBLE_MS = 400;                                      // two presses on a block this close are a double-click

const fitted = new Map();                                     // the caller's key and the whole text -> as shown
const FITTED_MAX = 1000;                                      // then forgotten: a title is only measured again

/** Forgets the trimmed titles, once the measuring font has changed. */
export const refit = () => fitted.clear();

/** Shortens an SVG text to `room` pixels (or `room()`, asked only when measuring) with an ellipsis (its node's <title>
 *  keeps the whole name), remembered per `key` and text so drags and zooms don't measure again. Measures the rendered
 *  text, so it trims nothing (and remembers nothing) while the canvas is hidden; the page redraws when it is shown. */
export function fit(text, room, key, middle = false) {
  const whole = `${key}\u0000${text.textContent}`;          // a changed text is measured again, whatever the key
  if (fitted.has(whole)) { text.textContent = fitted.get(whole); return; }
  if (!text.getComputedTextLength()) return;
  const width = typeof room === "function" ? room() : room;
  const original = text.textContent;
  let shown = original, cut = 0;
  while (shown.length > 1 && text.getComputedTextLength() > width) {
    if (middle) text.textContent = cutMiddle(original, ++cut);   // an id keeps its namespace and @version
    else { shown = shown.slice(0, -1); text.textContent = `${shown.trimEnd()}…`; }
    if (middle && cut >= original.length) break;
  }
  if (fitted.size >= FITTED_MAX) fitted.clear();
  fitted.set(whole, text.textContent);
}
const HEAD = 34;
const ROW = 22;
const DATA_W = WIDTH;                                         // as wide as a step: a name has room
const DATA_H = P.BLOCK_H;
const SLOT_W = 120;
const SLOT_H = 26;
const SLOT_GAP = 30;                                          // between a step's output and its slot
const MIN_FIT = 0.85;                                         // smaller, the port labels and statuses can't be read

/** The ports a step draws, from its tool: inputs and outputs that can take or give a link. */
export function portsOf(step, tools) {
  const tool = tools[P.key(step.tool)];
  return {
    inputs: (tool?.inputs ?? []).filter((p) => P.BLOCK_PORT.includes(p.type)).map((p) => p.name),
    outputs: (tool?.outputs ?? []).filter((p) => P.LINKABLE_OUTPUT.includes(p.type)).map((p) => p.name),
  };
}

export function heightOf(step, tools) {
  const { inputs, outputs } = portsOf(step, tools);
  return HEAD + Math.max(1, inputs.length, outputs.length) * ROW + 8;
}

const linkKey = (l) => `${l.from.step}.${l.from.output}->${l.to.step}.${l.to.port}`;
const dataLinkKey = (l) => `${P.blockId(l.from)}->${l.to.step}.${l.to.port}`;
const portY = (at, index) => at.y + HEAD + index * ROW + ROW / 2;

/** What names a drawn node across a redraw: "step:<name>", "block:<id@version>" or "slot:<step.output>". */
const focusKey = (node) => (node.dataset.block ? `block:${node.dataset.block}`
  : node.dataset.slot ? `slot:${node.dataset.slot}` : `step:${node.dataset.step}`);
const selectionOf = (node) => (node.dataset.block ? { kind: "data", id: node.dataset.block }
  : node.dataset.slot ? { kind: "slot", id: node.dataset.slot } : { kind: "step", id: node.dataset.step });

function el(name, attrs = {}, parent = null) {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.append(node);
  return node;
}

/** A link that runs back to a lower band: out of the output, down into the gap above the target, left along it,
 *  and down into the input, with round corners that stay within RETURN of the blocks. */
const RETURN = 28;
function returnPath(x1, y1, x2, y2, gap) {
  const r = 12;
  const out = x1 + RETURN, back = x2 - RETURN;
  return `M${x1},${y1} H${out - r} Q${out},${y1} ${out},${y1 + r} V${gap - r} Q${out},${gap} ${out - r},${gap} `
       + `H${back + r} Q${back},${gap} ${back},${gap + r} V${y2 - r} Q${back},${y2} ${back + r},${y2} H${x2}`;
}

/** A link from an output at (x1, y1) to an input at (x2, y2): an S-curve, or a return path when the target starts
 *  below the source's bottom and isn't to its right (a wrapped band). */
function route(x1, y1, x2, y2, sourceBottom, targetTop) {
  if (x2 < x1 + RETURN && targetTop > sourceBottom + 2 * 12) return returnPath(x1, y1, x2, y2, Math.max(sourceBottom + 12, targetTop - 30));   // mid band gap
  return curve(x1, y1, x2, y2);
}

function curve(x1, y1, x2, y2) {
  const dx = Math.max(40, Math.abs(x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}

export class Editor {
  constructor(svg, { onChange = () => {}, onSelect = () => {}, onProblem = () => {}, onOpen = () => false,
                     onRename = () => false } = {}) {
    Object.assign(this, { svg, onChange, onSelect, onProblem, onOpen, onRename });
    this.draft = P.emptyDraft();
    this.tools = {};
    this.dataSources = [];
    this.statuses = {};                        // step -> a job's step status, while one is shown
    this.copies = {};                          // step -> how many copies the job ran (once per config)
    this.problems = [];                        // the draft's problems(), counted on each step
    this.readOnly = false;
    this.selected = null;                      // {kind: "step"|"data"|"link", id}
    this.view = { x: 0, y: 0, k: 1 };
    this.drag = null;
    this.viewport = el("g", { class: "viewport" }, svg);
    this.linkLayer = el("g", { class: "links" }, this.viewport);
    this.stepLayer = el("g", { class: "steps" }, this.viewport);
    this.overlay = el("g", { class: "overlay" }, this.viewport);
    svg.addEventListener("pointerdown", (e) => this.pointerDown(e));
    svg.addEventListener("pointermove", (e) => this.pointerMove(e));
    svg.addEventListener("pointerup", (e) => this.pointerUp(e));
    svg.addEventListener("pointercancel", () => this.cancelDrag());
    svg.addEventListener("lostpointercapture", () => this.cancelDrag());
    svg.addEventListener("wheel", (e) => this.zoom(e), { passive: false });
    // a canvas that changes size (a step's wider inspector, a narrow window) fits again, until the reader moves it
    new ResizeObserver(() => {
      const { width, height } = svg.getBoundingClientRect();
      const held = this.kept;
      this.kept = null;                                         // once: a later resize to the same size still refits
      if (width === held?.width && height === held?.height) return;   // the inspector's: keepView() held the view
      if (!this.moved) this.fitView();
    }).observe(svg);
    svg.addEventListener("keydown", (e) => {                    // a step or block is a button: Enter or Space selects it
      const hit = e.target.closest?.(".node");
      if (hit && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        this.focusAfter = focusKey(hit);
        this.select(selectionOf(hit));
      } else if (e.key === "Escape") {                         // closes the inspector from the keyboard, an entry's too
        e.preventDefault();
        this.select(null);
      }
    });
  }

  show(draft, tools, { dataSources = this.dataSources, statuses = {}, copies = {}, problems = [], readOnly = false,
                       viewKey = `${draft.id}@${draft.version}` } = {}) {
    // a read-only graph's steps can still be moved to read it better: kept here per view (a run, a published
    // version), over its layout, never saved; a redraw of the same view (a run's status poll) keeps them
    if (!readOnly || viewKey !== this.viewKey) this.viewLayout = {};
    this.viewKey = viewKey;
    if (readOnly) draft = { ...draft, layout: { ...draft.layout, ...this.viewLayout } };
    Object.assign(this, { draft, tools, dataSources, statuses, copies, problems, readOnly });
    if (this.selected && !this.exists(this.selected)) this.select(null);
    this.render();
  }

  /** A read-only graph laid out anew (Left to right, Top to bottom): its view's own layout, as a drag is, never saved. */
  arrangeView(layout) {
    this.viewLayout = { ...layout };
    this.draft = { ...this.draft, layout: { ...this.draft.layout, ...layout } };
    this.render();
  }

  exists({ kind, id }) {
    if (kind === "step") return this.draft.steps.some((s) => s.name === id);
    if (kind === "data") return P.dataBlocks(this.draft).includes(id);
    if (kind === "slot") return P.slots(this.draft, this.tools).some((s) => s.id === id);
    return P.links(this.draft).some((l) => linkKey(l) === id) || P.dataLinks(this.draft).some((l) => dataLinkKey(l) === id);
  }

  /** Selects `selection` (or nothing); `focus` puts the keyboard on its node once drawn. */
  select(selection, { focus = false } = {}) {
    if (focus && selection) this.focusAfter = `${selection.kind === "data" ? "block" : selection.kind}:${selection.id}`;   // focusKey's form
    this.selected = selection;
    this.onSelect(selection);
    this.render();
  }

  /** A text box over a step's name or a block's label (`selection`), showing it as drawn: Enter, Tab or leaving the
   *  box calls `commit` with the trimmed text when it shows something else (`commit` gives back the step's name
   *  after it: renamed, or refused), Escape cancels. Enter, Tab and Escape put the keyboard back on the node. A zoom
   *  moves the box with its node; a press on the canvas only saves it. */
  editName(selection, commit) {
    const step = selection.kind === "step", k = selection.id, key = `${step ? "step" : "block"}:${k}`;
    const nodeOf = () => [...this.stepLayer.querySelectorAll(".node")].find((n) => focusKey(n) === key);
    if (!nodeOf()) return;
    this.closeName?.(true);                                  // one at a time
    const title = step ? "" : this.blockTitle(k);
    const from = step ? k : this.draft.labels?.[k] || title;
    const input = Object.assign(document.createElement("input"), { className: "canvas-name", value: from, spellcheck: false,
                                                                   maxLength: step ? 40 : 64, placeholder: title });
    input.setAttribute("aria-label", step ? `rename step ${k}` : `label for ${title} in this pipeline (empty: its title)`);
    const place = () => {                                    // over the drawn name, kept inside the canvas
      const node = nodeOf();
      if (!node) return;
      const frame = this.svg.parentNode.getBoundingClientRect(), box = node.querySelector(".node-box, .data-box").getBoundingClientRect();
      const text = node.querySelector(".node-title, .data-title"), at = text.getBoundingClientRect();
      const width = Math.max(140, box.width - 8);
      Object.assign(input.style, {
        left: `${Math.min(Math.max(box.left - frame.left + 4, 0), frame.width - width)}px`, width: `${width}px`,
        top: `${Math.min(Math.max(at.top - frame.top + at.height / 2, 14), frame.height - 14)}px`,
        fontSize: `${Math.max(12, parseFloat(getComputedStyle(text).fontSize) * this.view.k)}px` });
    };
    let finished = false;
    const finish = (save) => {
      if (finished) return;
      finished = true;
      const back = document.activeElement === input;          // the keyboard's, not a click elsewhere
      const to = input.value.trim();
      input.remove();
      this.closeName = this.placeName = null;
      const named = save && (step ? to : to || title) !== from ? commit(to) ?? k : k;   // an empty label shows the title
      if (!back) return;
      this.focusAfter = `${step ? "step" : "block"}:${named}`;
      this.render();
    };
    input.addEventListener("keydown", (e) => {
      if (!["Enter", "Tab", "Escape"].includes(e.key)) return;
      e.preventDefault();                                     // Tab too: the panel it would go to is redrawn by the commit
      finish(e.key !== "Escape");
    });
    input.addEventListener("blur", () => { if (document.hasFocus()) finish(true); });   // another window: still editing
    this.svg.parentNode.append(input);
    place();
    Object.assign(this, { closeName: finish, placeName: place });
    setTimeout(() => { input.focus(); input.select(); });   // after the press that opened it has moved the focus
  }

  /** A block's title on the canvas when this pipeline gives it no label: its entry's, else its id's name. */
  blockTitle(k) {
    return this.dataSources.find((d) => (d.kind === "data" || d.kind === "config") && P.key(d) === k)?.title || k.split("@")[0];
  }

  change(draft) {
    this.draft = draft;
    this.render();
    this.onChange(draft);
  }

  /** The canvas changed width because the inspector opened or closed: the view stays where the user is looking, and
   *  that resize doesn't refit. It only pans left, to bring the selected step or block out from under the inspector. */
  keepView() {
    const { width, height } = this.svg.getBoundingClientRect();
    this.kept = { width, height };
    const box = width && this.boxOf(this.selected);
    if (!box) return;
    const right = this.view.x + (box.x + box.w) * this.view.k, pad = 32;
    if (right > width - pad) { this.view = { ...this.view, x: this.view.x - (right - (width - pad)) }; this.render(); }
  }

  /** Where a selected step, block or slot is drawn, in canvas units; null for anything else. */
  boxOf(selection) {
    if (selection?.kind === "step") {
      const step = this.draft.steps.find((s) => s.name === selection.id);
      return step ? { ...this.at(step.name), w: WIDTH, h: heightOf(step, this.tools) } : null;
    }
    if (selection?.kind === "data") return { ...this.at(P.blockId(selection.id)), w: DATA_W, h: DATA_H };
    const slot = selection?.kind === "slot" && P.slots(this.draft, this.tools).find((s) => s.id === selection.id);
    const at = slot && this.slotAt(slot);
    return at ? { ...at, w: SLOT_W, h: SLOT_H } : null;
  }

  /** Shows the whole pipeline at the next render the canvas has a size for (hidden, it can't be measured). */
  fitView() {
    this.fitPending = true;
    this.moved = false;
    this.render();
  }

  /** The view that shows every step and block, centred across and from the top: never zoomed in, and never under
   *  MIN_FIT, where the canvas text stops being readable; a pipeline wider than that shows from its start. */
  fitted(width, height) {
    const boxes = [...this.draft.steps.map((s) => ({ ...this.at(s.name), w: WIDTH, h: heightOf(s, this.tools) })),
                   ...P.dataBlocks(this.draft).map((k) => ({ ...this.at(P.blockId(k)), w: DATA_W, h: DATA_H })),
                   ...P.slots(this.draft, this.tools).map((s) => this.slotAt(s)).filter(Boolean).map((a) => ({ ...a, w: SLOT_W, h: SLOT_H }))];
    if (!boxes.length) return { x: 0, y: 0, k: 1 };
    const pad = 32, padTop = 56;                              // the canvas toolbar sits in the top 50px
    // across, a return path's loops reach RETURN past the blocks: the fit keeps them on the canvas too
    const left = Math.min(...boxes.map((b) => b.x)) - RETURN, top = Math.min(...boxes.map((b) => b.y));
    const across = Math.max(...boxes.map((b) => b.x + b.w)) + RETURN - left, down = Math.max(...boxes.map((b) => b.y + b.h)) - top;
    const k = Math.max(MIN_FIT, Math.min(1, (width - 2 * pad) / across, (height - pad - padTop) / down));
    return { k, x: Math.max(pad, (width - across * k) / 2) - left * k, y: padTop - top * k };
  }

  /** How much room a pipeline may be laid out in, in canvas units, to fit the canvas at MIN_FIT. */
  room() {
    const { width, height } = this.svg.getBoundingClientRect();
    return { width: width / MIN_FIT - 64 - 2 * RETURN, tall: height / MIN_FIT - 64 };
  }

  /** Where a new step goes: the middle of what's on screen. */
  centre() {
    const r = this.svg.getBoundingClientRect();
    return this.toGraph(r.left + r.width / 2 - WIDTH / 2, r.top + r.height / 3);
  }

  /** The canvas on screen in graph units, less a margin and the toolbar strip along its top. */
  visible() {
    const r = this.svg.getBoundingClientRect();
    const a = this.toGraph(r.left + 16, r.top + 56), b = this.toGraph(r.right - 16, r.bottom - 16);
    return { left: a.x, top: a.y, right: b.x, bottom: b.y };
  }

  /** Where a new node `h` tall goes (`step`: a step, with room for its slots): `want`, else the nearest clear place on
   *  screen (P.freeSpot). A step counts with its slots, which sit to its right. */
  place(want, h, step = false) {
    const sizeOf = (name) => {
      const found = this.draft.steps.find((s) => s.name === name);
      return found ? { w: P.WIDEST, h: heightOf(found, this.tools) } : { w: WIDTH, h: P.BLOCK_H };
    };
    const names = [...this.draft.steps.map((s) => s.name), ...P.dataBlocks(this.draft).map(P.blockId)];
    const drawn = { layout: Object.fromEntries(names.map((name) => [name, this.at(name)])) };   // as drawn: unplaced at 40,40
    return P.freeSpot(drawn, want, step ? P.WIDEST : WIDTH, h, sizeOf, this.visible());
  }

  toGraph(clientX, clientY) {
    const r = this.svg.getBoundingClientRect();
    return { x: (clientX - r.left - this.view.x) / this.view.k, y: (clientY - r.top - this.view.y) / this.view.k };
  }

  deleteSelected() {
    if (this.readOnly || !this.selected || this.selected.kind === "slot") return;   // a slot goes with its links and keep
    const { kind, id } = this.selected;
    this.selected = null;
    this.onSelect(null);
    if (kind === "step") {
      this.change(P.removeStep(this.draft, id));
    } else if (kind === "data") {
      this.change(P.removeData(this.draft, id));
    } else {
      const found = [...P.links(this.draft).filter((l) => linkKey(l) === id), ...P.dataLinks(this.draft).filter((l) => dataLinkKey(l) === id)][0];
      if (found) this.change(P.setSource(this.draft, found.to.step, found.to.port, null));
    }
  }

  // ---- drawing

  render() {
    const focused = document.activeElement?.closest?.(".node");
    if (focused && this.stepLayer.contains(focused)) this.focusAfter ??= focusKey(focused);
    const { width, height } = this.svg.getBoundingClientRect();
    if (this.fitPending && width && height) {
      this.view = this.fitted(width, height);
      this.fitPending = false;
    }
    const { x, y, k } = this.view;
    this.viewport.setAttribute("transform", `translate(${x},${y}) scale(${k})`);
    this.linkLayer.replaceChildren();
    this.stepLayer.replaceChildren();
    const slots = P.slots(this.draft, this.tools);
    for (const l of P.links(this.draft)) this.drawLink(l);
    for (const l of P.dataLinks(this.draft)) this.drawDataLink(l);
    for (const k of P.dataBlocks(this.draft)) this.drawBlock(k);
    for (const slot of slots) this.drawSlot(slot);
    for (const step of this.draft.steps) this.drawStep(step);
    if (this.focusAfter) {                                     // a redraw replaces the focused element
      [...this.stepLayer.querySelectorAll(".node")].find((n) => focusKey(n) === this.focusAfter)?.focus();
      this.focusAfter = null;
    }
  }

  at(name) {
    return this.draft.layout[name] ?? { x: 40, y: 40 };
  }

  /** Where a slot sits: just right of its step's output, never stored. null when that output isn't drawn. */
  slotAt({ step, output }) {
    const source = this.draft.steps.find((s) => s.name === step);
    const out = source ? portsOf(source, this.tools).outputs.indexOf(output) : -1;
    if (out < 0) return null;
    const a = this.at(step);
    return { x: a.x + WIDTH + SLOT_GAP, y: portY(a, out) - SLOT_H / 2 };
  }

  /** A link runs from its output's slot to the input. */
  drawLink(l) {
    const target = this.draft.steps.find((s) => s.name === l.to.step);
    const a = this.slotAt(l.from);
    const inp = target ? portsOf(target, this.tools).inputs.indexOf(l.to.port) : -1;
    if (!a || inp < 0) return;
    const b = this.at(target.name);
    const id = linkKey(l);
    const d = route(a.x + SLOT_W, a.y + SLOT_H / 2, b.x, portY(b, inp), a.y + SLOT_H, b.y);
    const selected = this.selected?.kind === "link" && this.selected.id === id;
    el("path", { d, class: "edge-hit", "data-link": id }, this.linkLayer);
    el("path", { d, class: `edge${selected ? " selected" : ""}` }, this.linkLayer);
  }

  drawDataLink(l) {
    const target = this.draft.steps.find((s) => s.name === l.to.step);
    const inp = target ? portsOf(target, this.tools).inputs.indexOf(l.to.port) : -1;
    if (inp < 0) return;
    const a = this.at(P.blockId(l.from));
    const b = this.at(target.name);
    const id = dataLinkKey(l);
    const d = route(a.x + DATA_W, a.y + DATA_H / 2, b.x, portY(b, inp), a.y + DATA_H, b.y);
    const selected = this.selected?.kind === "link" && this.selected.id === id;
    el("path", { d, class: "edge-hit", "data-link": id }, this.linkLayer);
    el("path", { d, class: `edge data-edge${selected ? " selected" : ""}` }, this.linkLayer);
  }

  /** A data source or config as a pill: its title over its id@version, one output on the right. */
  drawBlock(k) {
    const at = this.at(P.blockId(k));
    const data = this.dataSources.find((d) => (d.kind === "data" || d.kind === "config") && P.key(d) === k);
    const config = data?.kind === "config" || P.dataLinks(this.draft).some((l) => l.from === k &&
      "config" in (this.draft.steps.find((s) => s.name === l.to.step)?.inputs[l.to.port] ?? {}));   // known by what it feeds
    const selected = this.selected?.kind === "data" && this.selected.id === k;
    const label = this.draft.labels?.[k];                    // this pipeline's name for it, over the entry's title
    const g = el("g", {
      class: `node data-node${config ? " config-node" : ""}${selected ? " selected" : ""}${data ? "" : " unknown"}`,
      transform: `translate(${at.x},${at.y})`, "data-block": k, tabindex: 0, role: "button", "aria-pressed": String(selected),
      "aria-label": `${config ? "config" : "data"} ${label || data?.title || k}${data ? "" : ", not in the registry"}`,
    }, this.stepLayer);
    if (config) {                                            // a sheet with its corner folded: settings, not water
      const f = 12, W = DATA_W, H = DATA_H;
      el("path", { class: "data-box", d: `M0,4 Q0,0 4,0 H${W - f} L${W},${f} V${H - 4} Q${W},${H} ${W - 4},${H} H4 Q0,${H} 0,${H - 4} Z` }, g);
      el("path", { class: "data-fold", d: `M${W - f},0 V${f} H${W}` }, g);
    } else el("rect", { class: "data-box", width: DATA_W, height: DATA_H, rx: 22 }, g);   // round-ended, lighter than a full half-circle at this height
    el("title", {}, g).textContent = [label, data?.title, k].filter(Boolean).join("\n");
    // the title takes two lines, broken between words, before anything is cut; the id is cut in its middle
    const room = DATA_W - 44, whole = label || this.blockTitle(k), words = whole.split(" ");
    const title = el("text", { class: "data-title", x: 22 }, g);
    title.textContent = whole;
    let second = null;
    if (words.length > 1 && title.getComputedTextLength() > room) {   // 0 while hidden: one line, redrawn when shown
      let n = words.length - 1;
      title.textContent = words.slice(0, n).join(" ");
      while (n > 1 && title.getComputedTextLength() > room) title.textContent = words.slice(0, --n).join(" ");
      second = el("text", { class: "data-title", x: 22 }, g);
      second.textContent = words.slice(n).join(" ");
      fit(second, room, "block-2");
    }
    fit(title, room, "block");                                // the text is part of the key: the title arrives later
    title.setAttribute("y", second ? 20 : 25);
    second?.setAttribute("y", 34);
    const id = el("text", { class: "data-id", x: 22, y: second ? 48 : 41 }, g);
    id.textContent = k;
    fit(id, room, `block-id|${k}`, true);
    const port = el("circle", { class: "port port-out data-port", cx: DATA_W, cy: DATA_H / 2, r: 6, "data-side": "out", "data-block": k }, g);
    el("title", {}, port).textContent = `${k}: drag to an input`;
  }

  /** A data slot: the datatype an output carries, empty (dashed) until a run fills it, a dot when it is kept; the
   *  short line in from its output, and one output on the right that wires like the step's. */
  drawSlot(slot) {
    const at = this.slotAt(slot);
    if (!at) return;
    el("path", { d: `M${at.x - SLOT_GAP},${at.y + SLOT_H / 2} H${at.x}`, class: "edge" }, this.linkLayer);
    const datatype = this.dataSources.filter((d) => d.kind === "datatype" && d.id === slot.data).sort(P.byVersion).at(-1);
    const name = datatype?.title || slot.data?.split("/").pop() || slot.output;
    const where = P.holdsLabel(datatype);
    const selected = this.selected?.kind === "slot" && this.selected.id === slot.id;
    const filled = this.statuses[slot.step] === "successful";
    const g = el("g", {
      class: `node slot-node${filled ? " filled" : ""}${slot.kept ? " kept" : ""}${selected ? " selected" : ""}`,
      transform: `translate(${at.x},${at.y})`, "data-slot": slot.id, tabindex: 0, role: "button", "aria-pressed": String(selected),
      "aria-label": `slot ${name}${where ? ` in ${where}` : ""} from ${slot.id}${filled ? ", filled" : ", empty"}${slot.kept ? ", kept" : ""}`,
    }, this.stepLayer);
    el("rect", { class: "slot-box", width: SLOT_W, height: SLOT_H, rx: 4 }, g);
    el("title", {}, g).textContent = [name, slot.data, where && `in ${where}`, `from ${slot.id}`, slot.kept && "kept as a result"].filter(Boolean).join("\n");
    if (slot.kept) el("circle", { class: "slot-kept", cx: 11, cy: SLOT_H / 2, r: 3.5 }, g);
    const text = el("text", { class: "slot-title", x: 20, y: SLOT_H / 2 + 4 }, g);
    text.textContent = name;
    fit(text, SLOT_W - 30, `slot|${name}`);
    const port = el("circle", { class: "port port-out", cx: SLOT_W, cy: SLOT_H / 2, r: 5, "data-side": "out",
                                "data-step": slot.step, "data-port": slot.output, "data-slot": slot.id }, g);
    el("title", {}, port).textContent = `${slot.id}: drag to an input`;
  }

  drawStep(step) {
    const { inputs, outputs } = portsOf(step, this.tools);
    const at = this.at(step.name);
    const status = this.statuses[step.name];
    const selected = this.selected?.kind === "step" && this.selected.id === step.name;
    const known = P.key(step.tool) in this.tools;
    const count = P.stepProblems(this.problems, step.name).length;
    const flag = count ? `${count} problem${count === 1 ? "" : "s"}` : "";
    const g = el("g", {
      class: `node status-${status ?? "none"}${selected ? " selected" : ""}${known ? "" : " unknown"}`,
      transform: `translate(${at.x},${at.y})`, "data-step": step.name,
      tabindex: 0, role: "button", "aria-pressed": String(selected),
      "aria-label": `step ${step.name}${this.copies[step.name] ? `, run ${this.copies[step.name]} times` : ""}${status ? `, ${status}` : ""}${flag ? `, ${flag}` : ""}`,
    }, this.stepLayer);
    el("rect", { class: "node-box", width: WIDTH, height: heightOf(step, this.tools), rx: 6 }, g);
    el("rect", { class: "node-head", width: WIDTH, height: HEAD - 6, rx: 6 }, g);
    el("rect", { class: "node-ring", x: 4, y: 4, width: WIDTH - 8, height: heightOf(step, this.tools) - 8, rx: 3 }, g);   // running: the doubled line
    const fans = step.for_each && Object.values(step.inputs).some((src) => src?.input === step.for_each);   // a block: runs once
    const each = fans ? ` × ${step.for_each}` : "";               // runs once per config of that input
    el("title", {}, g).textContent = fans ? `${step.name}: runs once per ${step.for_each} chosen` : step.name;
    const title = el("text", { class: "node-title", x: 10, y: 17 }, g);
    title.textContent = `${step.name}${each}`;
    let corner = null;
    if (status) {
      corner = el("text", { class: "node-status", x: WIDTH - 10, y: 17, "text-anchor": "end" }, g);
      corner.textContent = this.copies[step.name] ? `${status} ×${this.copies[step.name]}` : status;
    } else if (flag) {                                         // the count, unless a job's status has the corner
      corner = el("text", { class: "node-problems", x: WIDTH - 10, y: 17, "text-anchor": "end" }, g);
      corner.textContent = flag;
    }
    const key = `${step.name}|${corner?.textContent ?? ""}`;
    fit(title, () => WIDTH - 20 - (corner ? corner.getComputedTextLength() + 8 : 0), key);   // the corner measured once
    inputs.forEach((name, i) => this.drawPort(g, step, name, "in", i));
    outputs.forEach((name, i) => this.drawPort(g, step, name, "out", i));
  }

  drawPort(g, step, name, side, index) {
    const cx = side === "in" ? 0 : WIDTH;
    const cy = HEAD + index * ROW + ROW / 2;
    let fit = "";
    if (this.drag?.kind === "wire" && side === "in") {
      const to = { step: step.name, port: name };
      fit = (this.drag.from.data ? P.feedProblem(this.draft, this.tools, this.drag.from.data, to, this.dataSources)
        : P.linkProblem(this.draft, this.tools, this.drag.from, to, this.dataSources)) ? " refuses" : " accepts";
    }
    const port = el("circle", { class: `port port-${side}${fit}`, cx, cy, r: 6,
                                "data-port": name, "data-side": side, "data-step": step.name }, g);
    el("title", {}, port).textContent = `${step.name}.${name}`;
    el("text", { class: "port-label", x: side === "in" ? 12 : WIDTH - 12, y: cy + 4,
                 "text-anchor": side === "in" ? "start" : "end" }, g).textContent = name;
  }

  // ---- pointer: drag a step, wire an output to an input, pan the canvas

  cancelDrag() {
    if (!this.drag) return;
    this.drag = null;
    this.wire?.remove();
    this.wire = null;
    this.render();
  }

  pointerDown(e) {
    if (e.button !== 0 || this.drag) return;                    // one gesture at a time
    if (this.closeName) {                                       // a name being edited: the press only saves it, as
      e.preventDefault();                                       // what it pressed was drawn under the old name
      this.closeName(true);
      return;
    }
    const port = e.target.closest?.("[data-side]");
    const linkHit = e.target.closest?.("[data-link]");
    const stepHit = e.target.closest?.(".node");
    const pressed = stepHit && !stepHit.dataset.slot && !port && !linkHit ? focusKey(stepHit) : null;
    const again = pressed && this.lastPress?.key === pressed && e.timeStamp - this.lastPress.at < DOUBLE_MS;
    this.lastPress = pressed && !again ? { key: pressed, at: e.timeStamp } : null;   // any other press starts over
    // a second press opens a block (a config's settings) or renames it, and renames a step pressed on its name:
    // pressing captures the pointer and redraws the node, so the browser's dblclick never reaches it. Otherwise (a
    // step's body, nothing to open or rename) it is pressed as usual.
    const block = stepHit?.dataset.block;
    if (again && (block ? this.onOpen(block) || this.onRename({ kind: "data", id: block })
      : e.target.closest(".node-head, .node-title") && this.onRename({ kind: "step", id: stepHit.dataset.step }))) {
      e.preventDefault();
      return;
    }
    if (port && port.dataset.side === "out" && !this.readOnly) {
      const from = port.dataset.block ? { data: port.dataset.block } : { step: port.dataset.step, output: port.dataset.port };
      const slot = port.dataset.slot && this.slotAt(from);
      this.drag = { kind: "wire", from, start: slot && { x: slot.x + SLOT_W, y: slot.y + SLOT_H / 2 } };
      this.wire = el("path", { class: `edge wiring${from.data ? " data-edge" : ""}` }, this.overlay);
    } else if (linkHit) {
      this.select({ kind: "link", id: linkHit.dataset.link });
      return;
    } else if (stepHit?.dataset.slot) {                       // a slot sits where its step puts it: select only
      this.focusAfter = focusKey(stepHit);
      this.select(selectionOf(stepHit));
      return;
    } else if (stepHit) {
      const block = stepHit.dataset.block;
      const name = block ? P.blockId(block) : stepHit.dataset.step;   // its name in the layout
      const p = this.at(name);
      // by how far the pointer goes on screen: a view that moves under the press (keepView) doesn't move the step
      this.drag = { kind: "move", name, cx: e.clientX, cy: e.clientY, from: p, moved: false, origin: p };
      this.select(block ? { kind: "data", id: block } : { kind: "step", id: name });
    } else {
      this.drag = { kind: "pan", x: e.clientX - this.view.x, y: e.clientY - this.view.y };
      this.select(null);                                        // a library entry's panel closes too: main knows it
    }
    this.svg.setPointerCapture(e.pointerId);
    this.render();
    e.preventDefault();
  }

  pointerMove(e) {
    const drag = this.drag;
    if (!drag) return;
    if (drag.kind === "pan") {
      this.view = { ...this.view, x: e.clientX - drag.x, y: e.clientY - drag.y };
      this.moved = true;
      this.viewport.setAttribute("transform", `translate(${this.view.x},${this.view.y}) scale(${this.view.k})`);
    } else if (drag.kind === "move") {                          // read-only too: a view's own layout
      const { k } = this.view;
      this.draft = P.moveStep(this.draft, drag.name, drag.from.x + (e.clientX - drag.cx) / k, drag.from.y + (e.clientY - drag.cy) / k);
      drag.moved = true;
      this.render();
    } else if (drag.kind === "wire") {
      const at = this.toGraph(e.clientX, e.clientY);
      if (drag.start) {
        this.wire.setAttribute("d", curve(drag.start.x, drag.start.y, at.x, at.y));
        return;
      }
      if (drag.from.data) {
        const a = this.at(P.blockId(drag.from.data));
        this.wire.setAttribute("d", curve(a.x + DATA_W, a.y + DATA_H / 2, at.x, at.y));
        return;
      }
      const source = this.draft.steps.find((s) => s.name === drag.from.step);
      const index = portsOf(source, this.tools).outputs.indexOf(drag.from.output);
      const a = this.at(source.name);
      this.wire.setAttribute("d", curve(a.x + WIDTH, portY(a, index), at.x, at.y));
    }
  }

  pointerUp(e) {
    const drag = this.drag;
    this.drag = null;                                           // first: releasing capture fires lostpointercapture
    if (this.svg.hasPointerCapture?.(e.pointerId)) this.svg.releasePointerCapture(e.pointerId);
    if (!drag) return;
    if (drag.moved) this.lastPress = null;                      // a drag, not the first half of a double-click
    if (drag.kind === "move" && drag.moved && this.readOnly) {
      this.viewLayout[drag.name] = this.at(drag.name);           // for this view only: nothing changed, nothing saved
      return;
    }
    if (drag.kind === "move" && drag.moved) {
      // a block dropped on a slot fills it: the slot's readers read the block, which goes back where it was picked
      // up (the gap between columns is narrower than a block: in the slot's place it would sit under a step)
      const slot = drag.name.startsWith("data:") && document.elementsFromPoint?.(e.clientX, e.clientY)
        .map((n) => n.closest?.("[data-slot]")).find(Boolean);
      if (slot && !this.readOnly) {
        const k = drag.name.slice("data:".length);
        const found = P.slots(this.draft, this.tools).find((s) => s.id === slot.dataset.slot);
        try {
          return this.change(P.fillSlot(this.draft, this.tools, found.id, k, this.dataSources, drag.origin));
        } catch (err) {
          this.onProblem(err.message);
          return this.change(P.moveStep(this.draft, drag.name, drag.origin.x, drag.origin.y));   // not left on the slot
        }
      }
      this.change(this.draft);
    }
    if (drag.kind === "wire") {
      this.wire?.remove();
      this.wire = null;
      const port = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-side="in"]');
      if (port) {
        const to = { step: port.dataset.step, port: port.dataset.port };
        try {
          this.change(drag.from.data ? P.feedData(this.draft, this.tools, drag.from.data, to, this.dataSources)
            : P.link(this.draft, this.tools, drag.from, to, this.dataSources));
        } catch (err) {
          this.onProblem(err.message);
        }
      }
      this.render();
    }
  }

  zoom(e) {
    e.preventDefault();
    this.view = zoomed(this.view, e, this.svg.getBoundingClientRect());
    this.moved = true;
    // a step being dragged: from where it is now, so it stays under the pointer (origin stays the press's, for pointerUp)
    if (this.drag?.kind === "move") Object.assign(this.drag, { from: this.at(this.drag.name), cx: e.clientX, cy: e.clientY });
    this.render();
    this.placeName?.();                                       // a name being edited follows its node
  }
}

/** `view` ({x, y, k}) zoomed by a wheel event over a canvas at `rect`, keeping the point under the pointer still. */
function zoomed(view, e, rect) {
  const k = Math.min(2.5, Math.max(0.3, view.k * Math.exp(-e.deltaY * 0.0015)));
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  return { k, x: px - ((px - view.x) * k) / view.k, y: py - ((py - view.y) * k) / view.k };
}
