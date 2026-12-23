// The config view's right pane (docs/design/config-view.md): the settings as an outline (nested <details>). Pure
// drawing: main.js owns the value, the open set and the text pane.
import { OUTLINE_ROWS, outlineRows } from "./configs.js";

const watchers = new WeakMap();                      // an outline's box -> what presses its "show more" buttons

/** The outline of `value` in `box`: a row per key, an object or list opening in place. `open` holds the open paths
 *  (as JSON) and is kept up to date; a branch's rows are made when it is first opened (a config may hold hundreds).
 *  Each row carries its path (data-at, as JSON); the one at `selected` is marked (aria-current). `value` is the
 *  setting at `root` (a path): the outline may start from any branch. `shown` (a list's path as JSON -> how many of
 *  its rows to draw) grows when a list's "Show more" is pressed, which it is too once it scrolls into view. */
export function drawOutline(box, value, open, selected = null, root = [], shown = new Map()) {
  const span = (className, text) => Object.assign(document.createElement("span"), { className, textContent: text });
  watchers.get(box)?.disconnect();
  const watcher = new IntersectionObserver((seen) => { for (const s of seen) if (s.isIntersecting) s.target.click(); });
  watchers.set(box, watcher);
  const list = (node, path) => {
    const ul = document.createElement("ul"), listAt = JSON.stringify(path), limit = shown.get(listAt) ?? OUTLINE_ROWS;
    ul.className = path.length === root.length ? "outline-list outline-root" : "outline-list";
    for (const row of outlineRows(node, path, limit)) {
      const li = document.createElement("li");
      if (row.more) {                                     // the list's last row: draw the next rows in this list alone
        const more = Object.assign(document.createElement("button"), { type: "button", className: "outline-more" });
        more.textContent = `Show ${Math.min(row.more, OUTLINE_ROWS)} more · ${row.more} left`;
        more.addEventListener("click", (e) => {
          e.stopPropagation();                            // not a click on the branch's row: it selects nothing
          watcher.unobserve(more);
          shown.set(listAt, limit + OUTLINE_ROWS);
          const keyboard = document.activeElement === more, next = list(node, path);
          ul.replaceWith(next);
          if (keyboard) next.children[limit]?.querySelector("summary, button")?.focus();   // on to the first new row
        }, { once: true });
        watcher.observe(more);
        li.className = "outline-more-row";
        li.append(more);
        ul.append(li);
        continue;
      }
      const key = span("o-key", row.key), text = span(row.path ? "o-size" : "o-value", row.text);
      ul.append(li);
      if (row.at) li.dataset.at = JSON.stringify(row.at);
      if (li.dataset.at === selected) li.setAttribute("aria-current", "true");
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
  box.replaceChildren(list(value, root));
}


/** Marks the row at `selected` (a path as JSON) in a drawn outline, in place: a redraw would lose a toggle in flight. */
export function markRow(box, selected) {
  box.querySelector("li[aria-current]")?.removeAttribute("aria-current");
  if (selected) box.querySelector(`li[data-at="${CSS.escape(selected)}"]`)?.setAttribute("aria-current", "true");
}

/** Line numbers beside `textarea` (which stops wrapping, so they stay level with its lines), and a band behind the
 *  lines of the selected setting: returns band([first, last]) to place it, or band(null) to hide it. */
export function lineNumbers(textarea) {
  const box = Object.assign(document.createElement("div"), { className: "config-lines" });
  const gutter = Object.assign(document.createElement("pre"), { className: "config-gutter num" });
  const strip = Object.assign(document.createElement("div"), { className: "config-band", hidden: true });
  gutter.setAttribute("aria-hidden", "true");
  textarea.replaceWith(box);
  box.append(gutter, strip, textarea);
  textarea.wrap = "off";
  let count = 0, span = null;
  const place = () => {
    strip.hidden = !span;
    if (!span) return;
    const style = getComputedStyle(textarea), height = parseFloat(style.lineHeight);
    const top = parseFloat(style.paddingTop) + (span[0] - 1) * height - textarea.scrollTop;
    strip.style.top = `${top}px`;
    strip.style.height = `${(span[1] - span[0] + 1) * height}px`;
  };
  const numbers = () => {
    const n = textarea.value.split("\n").length;
    if (n !== count) gutter.textContent = Array.from({ length: (count = n) }, (_, i) => i + 1).join("\n");
  };
  textarea.addEventListener("input", numbers);
  textarea.addEventListener("scroll", () => { gutter.scrollTop = textarea.scrollTop; place(); });
  numbers();
  return (lines) => { span = lines; place(); };
}

/** Scrolls `textarea` so line `line` (from 1) sits a third of the way down. */
export function scrollToLine(textarea, line) {
  const height = parseFloat(getComputedStyle(textarea).lineHeight);
  textarea.scrollTop = Math.max(0, (line - 1) * height - textarea.clientHeight / 3);
}

/** The line (from 1) the caret is on. */
export function caretLine(textarea) {
  let line = 1;
  for (let i = textarea.value.indexOf("\n"); i !== -1 && i < textarea.selectionStart; i = textarea.value.indexOf("\n", i + 1)) line++;
  return line;
}

/** The breadcrumb (configs.js crumbs) in `nav`: a level that can be the outline's root is a button (data-focus, its
 *  path as JSON); the current root is marked; a plain value at the end is text. */
export function drawCrumbs(nav, items) {
  nav.replaceChildren(...items.map((c) => {
    const button = c.focusable && !c.current;
    const crumb = document.createElement(button ? "button" : "span");
    crumb.className = "crumb";
    crumb.textContent = c.label;
    if (button) {
      crumb.type = "button";
      crumb.dataset.focus = JSON.stringify(c.path);
      crumb.title = c.path.length ? "Show only this in the outline" : "Show the whole config";
    }
    if (c.current) crumb.setAttribute("aria-current", "location");
    return crumb;
  }));
}

/** The search's matches (configs.js searchRows) in `box`, in place of the outline: each a button with its path, key
 *  and value, the first match in each marked; the one at `selected` is marked like an outline row. */
export function drawResults(box, { rows, total }, query, selected) {
  const q = query.trim().toLowerCase();
  const label = (k) => (typeof k === "number" ? `[${k}]` : k);
  const marked = (className, text) => {
    const span = Object.assign(document.createElement("span"), { className });
    const i = text.toLowerCase().indexOf(q);
    if (i < 0) span.textContent = text;
    else span.append(text.slice(0, i), Object.assign(document.createElement("mark"), { textContent: text.slice(i, i + q.length) }), text.slice(i + q.length));
    return span;
  };
  const list = Object.assign(document.createElement("ul"), { className: "search-results" });
  for (const r of rows) {
    const li = document.createElement("li"), hit = Object.assign(document.createElement("button"), { type: "button", className: "search-hit" });
    li.dataset.at = JSON.stringify(r.at);
    if (li.dataset.at === selected) li.setAttribute("aria-current", "true");
    const line = Object.assign(document.createElement("span"), { className: "search-line" });
    line.append(marked("o-key", r.key), marked(r.size ? "o-size" : "o-value", r.text));
    hit.append(Object.assign(document.createElement("span"), { className: "o-where", textContent: r.at.slice(0, -1).map(label).join(" › ") || "top level" }), line);
    li.append(hit);
    list.append(li);
  }
  const shown = rows.length === 1 ? "1 match" : `${rows.length} matches`;
  const note = Object.assign(document.createElement("p"), { className: "muted small search-note" });
  note.setAttribute("aria-live", "polite");
  note.textContent = !total ? `Nothing in the settings matches “${query.trim()}”.`
    : total > rows.length ? `The first ${rows.length} of ${total} matches: add to the search to narrow it.` : shown;
  box.replaceChildren(note, list);
}
