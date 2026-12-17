// The config view's cards (docs/design/config-view.md): cardTree's layout drawn in an SVG, read-only. A row holding
// an object or list has a toggle (a button in the tab order) that shows or hides its card; drag the background to
// pan, wheel to zoom. Pure drawing: main.js owns the value, the open set and the text pane.
import { CARD, cardTree } from "./configs.js";
import { curve, el, zoomed } from "./editor.js";

// Text is trimmed by measuring on a canvas, not in the page: editor.js's fit() forces a page layout per measure,
// which took minutes for the hundreds of cards a large config expands to.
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
  const probe = el("text", { class: name }, document.querySelector("#config-cards") ?? document.body);
  const font = getComputedStyle(probe).font || `${getComputedStyle(probe).fontSize} ${getComputedStyle(probe).fontFamily}`;
  probe.remove();
  return font;
};

// The graph tab (docs/design/graph-tab.md): graphOf's rows drawn as a line of boxes each (the sources used, the nodes
// in order, then names not in the graph), with arrows arcing above (forward) or below (backward), higher the farther.
const BOX = { w: 150, h: 36, gap: 110, title: 22, arc: 26, step: 18 };
const lift = (steps) => BOX.arc + BOX.step * Math.abs(steps);

export class CardView {
  /** `onToggle(cardKey)`: a toggle was pressed; the caller changes its open set and calls show() again. */
  constructor(svg, onToggle) {
    this.svg = svg;
    this.onToggle = onToggle;
    this.view = { x: 24, y: 24, k: 1 };
    this.layer = el("g", {}, svg);
    svg.addEventListener("wheel", (e) => { e.preventDefault(); this.view = zoomed(this.view, e, svg.getBoundingClientRect()); this.place(); },
                         { passive: false });
    svg.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".card-toggle")) return;
      this.drag = { x: e.clientX - this.view.x, y: e.clientY - this.view.y };
      svg.setPointerCapture(e.pointerId);
    });
    svg.addEventListener("pointermove", (e) => {
      if (!this.drag) return;
      this.view = { ...this.view, x: e.clientX - this.drag.x, y: e.clientY - this.drag.y };
      this.place();
    });
    const stop = () => { this.drag = null; };
    svg.addEventListener("pointerup", stop);
    svg.addEventListener("pointercancel", stop);
    svg.addEventListener("keydown", (e) => {
      const toggle = e.target.closest?.(".card-toggle");
      if (toggle && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); this.onToggle(toggle.dataset.card); }
    });
    svg.addEventListener("click", (e) => {
      const toggle = e.target.closest(".card-toggle");
      if (toggle) this.onToggle(toggle.dataset.card);
    });
  }

  place() { this.layer.setAttribute("transform", `translate(${this.view.x},${this.view.y}) scale(${this.view.k})`); }

  /** Draws `value` with the cards in `open` shown; the toggle that was focused keeps the focus. */
  show(value, open, label) {
    const focused = document.activeElement?.closest?.(".card-toggle")?.dataset.card;
    const { cards, links } = cardTree(value, open);
    const at = Object.fromEntries(cards.map((c) => [c.key, c]));
    this.svg.setAttribute("aria-label", `The structure of ${label}: ${cards.length} card${cards.length === 1 ? "" : "s"} shown`);
    this.layer.replaceChildren();
    const fonts = { title: fontOf("card-title"), row: fontOf("card-row") };
    const lines = el("g", { class: "card-links" }, this.layer);
    for (const link of links) {
      const from = at[link.from], to = at[link.to];
      const y = from.y + CARD.head + link.row * CARD.row + CARD.row / 2;
      el("path", { class: "card-link", d: curve(from.x + CARD.w, y, to.x, to.y + CARD.head / 2) }, lines);
    }
    for (const card of cards) {
      const g = el("g", { class: `card depth-${Math.min(card.depth, 3)}`, transform: `translate(${card.x},${card.y})` }, this.layer);
      el("rect", { class: "card-box", width: CARD.w, height: card.h, rx: 4 }, g);
      el("rect", { class: "card-head", width: CARD.w, height: CARD.head, rx: 4 }, g);
      const title = el("text", { class: "card-title", x: 10, y: CARD.head / 2 + 4 }, g);
      title.textContent = trimmed(card.title, CARD.w - 20, fonts.title);
      el("title", {}, g).textContent = card.path.length ? card.path.map(String).join(" › ") : "settings";
      card.rows.forEach((row, i) => {
        const y = CARD.head + i * CARD.row;
        if (i) el("line", { class: "card-rule", x1: 0, x2: CARD.w, y1: y, y2: y }, g);
        const text = el("text", { class: "card-row", x: 10, y: y + CARD.row / 2 + 4 }, g);
        const key = el("tspan", { class: "card-key" }, text);
        const room = CARD.w - (row.child ? 40 : 20);       // the key stays whole; the value gets what's left
        key.textContent = trimmed(`${row.key}: `, room, fonts.row);
        measure.font = fonts.row;
        el("tspan", {}, text).textContent = trimmed(row.text, room - measure.measureText(key.textContent).width, fonts.row);
        el("title", {}, text).textContent = `${row.key}: ${row.text}`;
        if (!row.child) return;
        const toggle = el("g", { class: "card-toggle", "data-card": row.child.key, tabindex: 0, role: "button",
                                 "aria-expanded": String(row.child.shown), "aria-label": `${row.child.shown ? "Hide" : "Show"} ${row.key}`,
                                 transform: `translate(${CARD.w - 24},${y + 3})` }, g);
        el("rect", { width: 18, height: CARD.row - 6, rx: 3 }, toggle);
        el("text", { x: 9, y: CARD.row / 2 + 1, "text-anchor": "middle" }, toggle).textContent = row.child.shown ? "▾" : "▸";
      });
    }
    this.place();
    if (focused) this.svg.querySelector(`.card-toggle[data-card="${CSS.escape(focused)}"]`)?.focus();
  }

  /** graphOf's graph, in place of the cards. */
  showGraph(graph, label) {
    this.layer.replaceChildren();
    const fonts = { label: fontOf("graph-label"), title: fontOf("graph-row-title"), box: fontOf("graph-box-text") };
    let top = 0;
    graph.rows.forEach((row, r) => {
      const names = [...new Set([...row.sources, ...row.nodes, ...row.others])];
      const col = new Map(names.map((n, i) => [n, i]));
      const arrows = graph.edges.filter((e) => e.row === r);
      const up = Math.max(0, ...arrows.filter((e) => col.get(e.to) > col.get(e.from)).map((e) => lift(col.get(e.to) - col.get(e.from))));
      const down = Math.max(0, ...arrows.filter((e) => col.get(e.to) <= col.get(e.from)).map((e) => lift(col.get(e.to) - col.get(e.from))));
      const g = el("g", { class: "graph-row", transform: `translate(0,${top})` }, this.layer);
      const heading = row.label ?? (graph.rows.length > 1 ? "top level" : null);
      if (heading !== null) {
        const t = el("text", { class: "graph-row-title", x: 0, y: 14 }, g);
        t.textContent = trimmed(heading, names.length * (BOX.w + BOX.gap), fonts.title);
        el("title", {}, t).textContent = heading;
      }
      const y = (heading === null ? 0 : BOX.title) + up + 18;  // room for the arcs and their labels above
      const x = (n) => col.get(n) * (BOX.w + BOX.gap);
      for (const e of arrows) {
        const forward = col.get(e.to) > col.get(e.from), steps = col.get(e.to) - col.get(e.from);
        const x1 = x(e.from) + BOX.w * (forward ? 0.6 : 0.4), x2 = x(e.to) + BOX.w * (forward ? 0.4 : 0.6);
        const y0 = forward ? y : y + BOX.h, h = (forward ? -1 : 1) * lift(steps) * 2;   // a quadratic peaks at half
        const cx = (x1 + x2) / 2 + (steps ? 0 : BOX.w / 3), cy = y0 + h;
        const a = el("g", { class: `graph-arrow ${e.set ? "set" : "default"}` }, g);
        el("path", { d: `M${x1},${y0} Q${cx},${cy} ${x2},${y0}` }, a);
        const angle = Math.atan2(y0 - cy, x2 - cx);              // the arc's direction where it meets the box
        const tip = (d, turn) => `${x2 - d * Math.cos(angle + turn)},${y0 - d * Math.sin(angle + turn)}`;
        el("polygon", { points: `${x2},${y0} ${tip(9, 0.4)} ${tip(9, -0.4)}` }, a);
        const ports = e.ports.map(([out, put, set]) => [out, put].filter((p) => p !== null && p !== undefined).join(" → ")
          + (e.set && !set ? " (default)" : ""));
        const text = (ports[0] || "") + (ports.length > 1 ? ` (+${ports.length - 1})` : "");
        if (text) {
          const t = el("text", { class: "graph-label", x: (x1 + x2) / 2 + (steps ? 0 : BOX.w / 4),
                                 y: (y0 + cy) / 2 + (forward ? -4 : 12), "text-anchor": "middle" }, a);
          t.textContent = trimmed(text, BOX.w + BOX.gap - 30, fonts.label);   // a column wide: arcs of one span don't meet
        }
        el("title", {}, a).textContent = `${e.from} → ${e.to}${e.set ? "" : " (default)"}\n${ports.join("\n")}`;
      }
      for (const n of names) {
        const outside = !row.nodes.includes(n) && !row.sources.includes(n);
        const b = el("g", { class: `graph-box${row.sources.includes(n) ? " source" : ""}${outside ? " outside" : ""}`,
                            transform: `translate(${x(n)},${y})` }, g);
        el("rect", { width: BOX.w, height: BOX.h, rx: 4 }, b);
        const t = el("text", { class: "graph-box-text", x: BOX.w / 2, y: BOX.h / 2 + 4, "text-anchor": "middle" }, b);
        t.textContent = trimmed(outside ? `${n} (not in the graph)` : n, BOX.w - 12, fonts.box);
        el("title", {}, b).textContent = outside ? `${n}: not in the graph` : n;
      }
      top += y + BOX.h + down + 40;
    });
    const count = graph.edges.reduce((sum, e) => sum + e.ports.length, 0);
    this.svg.setAttribute("aria-label", `The connections of ${label}: ${count} connection${count === 1 ? "" : "s"} in ${graph.rows.length} row${graph.rows.length === 1 ? "" : "s"}`);
    this.place();
  }

  /** Scales the drawing down to the pane's width (no smaller than half), at the top left: a graph opens whole. */
  fitWidth() {
    const room = this.svg.clientWidth - 48, wide = this.layer.getBBox().width;
    this.view = { x: 24, y: 24, k: wide > room ? Math.max(0.5, room / wide) : 1 };
    this.place();
  }

  /** Back to full size at the top left, as the cards start. */
  resetView() { this.view = { x: 24, y: 24, k: 1 }; this.place(); }
}
