// The config view's right pane (docs/design/config-view.md): the settings as an outline (nested <details>), or, when
// the schema carries x-hydrowf-graph, as a graph in an SVG (drag the background to pan, wheel to zoom). Pure drawing:
// main.js owns the value, the open set and the text pane.
import { BOX, graphLayout, outlineRows, picked } from "./configs.js";
import { curve, el, zoomed } from "./editor.js";

// The graph's text is trimmed by measuring on a canvas, not in the page: editor.js's fit() forces a page layout per
// measure, which took minutes for the hundreds of boxes a large config draws.
const measure = document.createElement("canvas").getContext("2d");

/** `text` cut to `room` pixels in `font`, with an ellipsis when cut. */
function trimmed(text, room, font) {
  measure.font = font;
  if (measure.measureText(text).width <= room) return text;
  let lo = 0, hi = text.length;                           // the longest prefix that fits with its ellipsis
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure.measureText(`${text.slice(0, mid).trimEnd()}…`).width <= room) lo = mid; else hi = mid - 1;
  }
  return `${text.slice(0, lo).trimEnd()}…`;
}
const fontOf = (name) => {                                // one style read per draw, from a probe of that class
  const probe = el("text", { class: name }, document.querySelector("#config-graph") ?? document.body);
  const font = getComputedStyle(probe).font || `${getComputedStyle(probe).fontSize} ${getComputedStyle(probe).fontFamily}`;
  probe.remove();
  return font;
};

/** The outline of `value` in `box`: a row per key, an object or list opening in place. `open` holds the open paths
 *  (as JSON) and is kept up to date; a branch's rows are made when it is first opened (a config may hold hundreds). */
export function drawOutline(box, value, open) {
  const span = (className, text) => Object.assign(document.createElement("span"), { className, textContent: text });
  const list = (node, path) => {
    const ul = document.createElement("ul");
    ul.className = path.length ? "outline-list" : "outline-list outline-root";
    for (const row of outlineRows(node, path)) {
      const li = document.createElement("li");
      const key = span("o-key", row.key), text = span(row.path ? "o-size" : "o-value", row.text);
      ul.append(li);
      if (!row.path) { li.append(key, text); continue; }
      const details = document.createElement("details"), summary = document.createElement("summary");
      summary.append(key, text);
      details.append(summary);
      li.append(details);
      const id = JSON.stringify(row.path);
      details.dataset.path = id;
      const fill = () => { if (details.childElementCount === 1) details.append(list(row.value, row.path)); };
      if (open.has(id)) { details.open = true; fill(); }
      details.addEventListener("toggle", () => {
        if (details.open) { open.add(id); fill(); } else open.delete(id);
      });
    }
    return ul;
  };
  box.replaceChildren(list(value, []));
}

export class GraphView {
  constructor(svg) {
    this.svg = svg;
    this.view = { x: 24, y: 24, k: 1 };
    this.layer = el("g", {}, svg);
    svg.addEventListener("wheel", (e) => { e.preventDefault(); this.view = zoomed(this.view, e, svg.getBoundingClientRect()); this.place(); },
                         { passive: false });
    svg.addEventListener("pointerdown", (e) => {
      this.moved = false;                                    // a past drag mustn't eat this press's click
      this.drag = { x: e.clientX - this.view.x, y: e.clientY - this.view.y, at: [e.clientX, e.clientY] };
    });
    svg.addEventListener("pointermove", (e) => {
      if (!this.drag) return;
      if (!this.moved && Math.hypot(e.clientX - this.drag.at[0], e.clientY - this.drag.at[1]) <= 3) return;
      // captured only once it's a drag: a captured press clicks the svg, not the arrow or box it was on
      if (!this.moved) { this.moved = true; svg.setPointerCapture(e.pointerId); }
      this.view = { ...this.view, x: e.clientX - this.drag.x, y: e.clientY - this.drag.y };
      this.place();
    });
    const stop = () => { this.drag = null; };
    svg.addEventListener("pointerup", stop);
    svg.addEventListener("pointercancel", stop);
    svg.addEventListener("keydown", (e) => {
      const pick = e.target.closest?.(".graph-pick");
      if (pick && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); this.pickOf(pick); }
      if (e.key === "Escape" && this.graph && this.pick) {   // clears the pick; the view stays open
        e.stopPropagation();
        this.select(null);
      }
    });
    svg.addEventListener("click", (e) => {
      if (this.moved) return;
      if (this.graph) this.pickOf(e.target.closest(".graph-pick"));   // the background: none
    });
  }

  place() { this.layer.setAttribute("transform", `translate(${this.view.x},${this.view.y}) scale(${this.view.k})`); }

  /** Draws `graph` (graphOf's), each arrow labelled with how many pairs it carries. Picking an arrow, or a box for all
   * its arrows, dims the rest and lists their pairs in `detail` (an element beside the drawing). */
  showGraph(graph, label, detail) {
    this.graph = graph;
    this.detail = detail;
    this.layer.replaceChildren();
    const fonts = { title: fontOf("graph-row-title"), box: fontOf("graph-box-text") };
    const layout = graphLayout(graph);
    layout.rows.forEach((row, r) => {
      const g = el("g", { class: "graph-row" }, this.layer);
      if (row.title !== null) {
        const t = el("text", { class: "graph-row-title", x: 0, y: row.top + 14 }, g);
        t.textContent = trimmed(row.title, Math.max(BOX.w, layout.width), fonts.title);
        el("title", {}, t).textContent = row.title;
      }
      for (const a of row.arrows) {
        const arrow = el("g", { class: `graph-arrow graph-pick ${a.set ? "set" : "default"}${a.clash ? " clash" : ""}`, "data-edge": a.edge,
                                tabindex: 0, role: "button", "aria-label": a.title }, g);
        el("path", { d: `M${a.x1},${a.y0} Q${a.cx},${a.cy} ${a.x2},${a.y0}` }, arrow);
        el("path", { class: "graph-hit", d: `M${a.x1},${a.y0} Q${a.cx},${a.cy} ${a.x2},${a.y0}` }, arrow);   // a wider target
        const tip = (d, turn) => `${a.x2 - d * Math.cos(a.tip + turn)},${a.y0 - d * Math.sin(a.tip + turn)}`;
        el("polygon", { points: `${a.x2},${a.y0} ${tip(9, 0.4)} ${tip(9, -0.4)}` }, arrow);
        const { x, y, w, h, text } = a.label;
        el("rect", { class: "graph-badge", x: x - w / 2, y: y - h / 2, width: w, height: h, rx: h / 2 }, arrow);
        el("text", { class: "graph-label", x, y: y + 4, "text-anchor": "middle" }, arrow).textContent = text;
        el("title", {}, arrow).textContent = a.title;
      }
      for (const b of row.boxes) {
        const box = el("g", { class: `graph-box graph-pick ${b.kind}`, transform: `translate(${b.x},${b.y})`,
                              "data-row": r, "data-box": b.name, tabindex: 0, role: "button",
                              "aria-label": `${b.name}: show its connections` }, g);
        el("rect", { width: BOX.w, height: BOX.h, rx: 4 }, box);
        const t = el("text", { class: "graph-box-text", x: BOX.w / 2, y: BOX.h / 2 + 4, "text-anchor": "middle" }, box);
        const note = { outside: "not in the graph", unknown: "not in the catalog" }[b.kind];
        t.textContent = trimmed(note ? `${b.name} (${note})` : b.name, BOX.w - 12, fonts.box);
        el("title", {}, box).textContent = note ? `${b.name}: ${note}` : b.name;
      }
    });
    const count = graph.edges.reduce((sum, e) => sum + e.ports.length, 0);
    this.svg.setAttribute("aria-label", `The connections of ${label}: ${count} connection${count === 1 ? "" : "s"} in ${graph.rows.length} row${graph.rows.length === 1 ? "" : "s"}`);
    this.select(null);
    this.place();
  }

  /** The pick an arrow or box element stands for; picking the one already picked, or the background, clears it. */
  pickOf(target) {
    const pick = !target ? null : target.dataset.edge !== undefined ? { edge: Number(target.dataset.edge) }
      : { row: Number(target.dataset.row), box: target.dataset.box };
    this.select(pick && JSON.stringify(pick) === JSON.stringify(this.pick) ? null : pick);
  }

  select(pick) {
    this.pick = pick;
    const on = new Set(picked(this.graph, pick));
    this.layer.classList.toggle("picking", on.size > 0 || !!pick);
    for (const a of this.layer.querySelectorAll(".graph-arrow")) a.classList.toggle("on", on.has(Number(a.dataset.edge)));
    for (const b of this.layer.querySelectorAll(".graph-box")) {
      b.classList.toggle("on", !!pick && [...on].some((i) => [this.graph.edges[i].from, this.graph.edges[i].to].includes(b.dataset.box)
        && this.graph.edges[i].row === Number(b.dataset.row)));
    }
    this.detail.replaceChildren();
    this.detail.hidden = !pick;
    if (!pick) return;
    const add = (tag, text, parent, cls) => { const n = document.createElement(tag); n.textContent = text; if (cls) n.className = cls; parent.append(n); return n; };
    if (!on.size) add("p", `${pick.box} has no connections here.`, this.detail, "muted");
    for (const i of on) {
      const e = this.graph.edges[i];
      add("h4", `${e.from} → ${e.to} · ${e.ports.length}`, this.detail);
      const list = add("ul", "", this.detail);
      for (const [out, put, set, clash] of e.ports) {
        const li = add("li", [out, put].filter((p) => p !== null && p !== undefined).join(" → "), list, "num");
        if (!set) add("span", ` ${this.graph.unset ?? "default"}`, li, "muted");
        if (clash) add("span", " clash: more than one gives this name", li, "clash");
      }
    }
  }

  /** Scales the drawing down to the pane's width (no smaller than half), at the top left: a graph opens whole. */
  fitWidth() {
    const room = this.svg.clientWidth - 48, wide = this.layer.getBBox().width;
    this.view = { x: 24, y: 24, k: wide > room ? Math.max(0.5, room / wide) : 1 };
    this.place();
  }
}
