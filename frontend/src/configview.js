// The config view's cards (docs/design/config-view.md): cardTree's layout drawn in an SVG, read-only. A row holding
// an object or list has a toggle (a button in the tab order) that shows or hides its card; drag the background to
// pan, wheel to zoom. Pure drawing: main.js owns the value, the open set and the text pane.
import { CARD, cardTree } from "./configs.js";
import { curve, el, fit, zoomed } from "./editor.js";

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
      title.textContent = card.title;
      el("title", {}, g).textContent = card.path.length ? card.path.map(String).join(" › ") : "settings";
      fit(title, CARD.w - 20, `card:${card.key}`);
      card.rows.forEach((row, i) => {
        const y = CARD.head + i * CARD.row;
        if (i) el("line", { class: "card-rule", x1: 0, x2: CARD.w, y1: y, y2: y }, g);
        const text = el("text", { class: "card-row", x: 10, y: y + CARD.row / 2 + 4 }, g);
        const key = el("tspan", { class: "card-key" }, text);
        key.textContent = `${row.key}: `;
        const shown = el("tspan", {}, text);
        shown.textContent = row.text;
        el("title", {}, text).textContent = `${row.key}: ${row.text}`;
        // the key stays whole; the value is trimmed to what's left (keyed by its text: Read may change it)
        fit(shown, CARD.w - (row.child ? 40 : 20) - key.getComputedTextLength(), `row:${card.key}:${row.key}:${row.text}`);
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
}
