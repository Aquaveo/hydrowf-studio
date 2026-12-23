// The config view's right pane (docs/design/config-view.md): the settings as an outline (nested <details>). Pure
// drawing: main.js owns the value, the open set and the text pane.
import { OUTLINE_ROWS, label, outlineRows, pathLabel, siblingTable, tableable } from "./configs.js";

const watchers = new WeakMap();                      // an outline's box -> what presses its "show more" buttons

/** The outline of `value` in `box`: a row per key, an object or list opening in place. `value` is the setting at
 *  `view.root` (a path), so the outline may start from any branch. A branch's rows are made when it is first opened
 *  (a config may hold hundreds). Every row, table row and cell carries its path (data-at, as JSON); the one at
 *  `view.selected` is marked (aria-current). The rest of `view` is kept up to date as it is used:
 *  - open: the open paths (as JSON);
 *  - shown: a list's path (as JSON) -> how many of its rows to draw; its "Show more" raises it, and is pressed for
 *    you once it scrolls into view;
 *  - tables: the lists (paths as JSON) shown as a table of what differs between their children (configs.js). */
export function drawOutline(box, value, { open, selected = null, root = [], shown = new Map(), tables = new Set() }) {
  const el = (tag, className, text) => Object.assign(document.createElement(tag), { className, ...(text === undefined ? {} : { textContent: text }) });
  watchers.get(box)?.disconnect();
  const watcher = new IntersectionObserver((seen) => { for (const s of seen) if (s.isIntersecting) s.target.click(); });
  watchers.set(box, watcher);
  const at = (node, path) => {                         // a row's path on an element, and the mark when it is selected
    node.dataset.at = JSON.stringify(path);
    if (node.dataset.at === selected) node.setAttribute("aria-current", "true");
    return node;
  };
  const list = (node, path) => {
    const ul = el("ul", path.length === root.length ? "outline-list outline-root" : "outline-list");
    const listAt = JSON.stringify(path), limit = shown.get(listAt) ?? OUTLINE_ROWS;
    const redraw = (focus) => { const next = list(node, path); ul.replaceWith(next); focus?.(next); };
    const moreButton = (left, into) => {               // the last row: the next rows of this list (or table) alone
      const more = el("button", "outline-more", `Show ${Math.min(left, OUTLINE_ROWS)} more · ${left} left`);
      more.type = "button";
      more.addEventListener("click", (e) => {
        e.stopPropagation();                            // not a click on the branch's row: it selects nothing
        watcher.unobserve(more);
        shown.set(listAt, limit + OUTLINE_ROWS);
        const keyboard = document.activeElement === more;
        redraw((next) => { if (keyboard) into(next)?.querySelector("summary, button")?.focus(); });   // on to the first new row
      }, { once: true });
      watcher.observe(more);
      return more;
    };
    if (tableable(node)) {                              // List | Table, as the first line inside the branch
      const li = el("li", "outline-mode"), seg = el("span", "seg inline");
      seg.setAttribute("role", "group");
      seg.setAttribute("aria-label", "Show these as");
      for (const [mode, name] of [["list", "List"], ["table", "Table"]]) {
        const b = el("button", "", name);
        b.type = "button";
        b.setAttribute("aria-pressed", String(tables.has(listAt) === (mode === "table")));
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          if (mode === "table") tables.add(listAt); else tables.delete(listAt);
          redraw((next) => next.querySelector(`.outline-mode button:nth-child(${mode === "table" ? 2 : 1})`)?.focus());
        });
        seg.append(b);
      }
      li.append(seg);
      ul.append(li);
      if (tables.has(listAt)) {
        const li = el("li", "outline-table-row"), t = siblingTable(node);
        const n = t.columns.length + t.more, under = t.prefix.length ? ` Columns are under ${pathLabel(t.prefix)}.` : "";
        li.append(el("p", "muted small table-note", `${n} ${n === 1 ? "setting differs" : "settings differ"} between these; `
          + `${t.same} ${t.same === 1 ? "is" : "are"} the same in every row.${under}` + (t.more ? ` The first ${t.columns.length} are shown.` : "")));
        const table = el("table", "outline-table"), head = el("tr", ""), body = el("tbody", "");
        head.append(el("th", "", ""), ...t.labels.map((name) => Object.assign(el("th", "", name), { scope: "col" })));
        const thead = el("thead", "");
        thead.append(head);
        table.append(thead, body);
        for (const row of t.rows.slice(0, limit)) {
          const tr = at(el("tr", ""), [...path, row.k]);
          const name = Object.assign(el("th", ""), { scope: "row" });   // a button: the row is reached and chosen by keyboard
          name.append(Object.assign(el("button", "row-name", row.key), { type: "button" }));
          tr.append(name);
          row.cells.forEach((cell, i) => tr.append(cell === null ? el("td", "none", "none") : at(el("td", "", cell), [...path, row.k, ...t.columns[i]])));
          body.append(tr);
        }
        const scroll = el("div", "table-scroll");
        scroll.append(table);
        li.append(scroll);
        if (t.rows.length > limit) li.append(moreButton(t.rows.length - limit, (next) => next.querySelectorAll("tbody tr")[limit]));
        ul.append(li);
        return ul;
      }
    }
    for (const row of outlineRows(node, path, limit)) {
      const li = el("li", "");
      if (row.more) {
        li.className = "outline-more-row";
        li.append(moreButton(row.more, (next) => next.querySelectorAll(":scope > li[data-at]")[limit]));
        ul.append(li);
        continue;
      }
      const key = el("span", "o-key", row.key), text = el("span", row.path ? "o-size" : "o-value", row.text);
      ul.append(li);
      if (row.at) at(li, row.at);
      if (!row.path) { li.append(key, text); continue; }
      const details = el("details", ""), summary = el("summary", "");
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

/** What shows the setting at `key` (a path as JSON) in a drawn outline: its row or cell, else the nearest drawn
 *  setting holding it (a table shows only what differs), or null. */
export function drawnAt(box, key) {
  for (let path = JSON.parse(key); ; path = path.slice(0, -1)) {
    const found = box.querySelector(`[data-at="${CSS.escape(JSON.stringify(path))}"]`);
    if (found || !path.length) return found;
  }
}

/** Marks what shows the setting at `selected` in a drawn outline, in place: a redraw would lose a toggle in flight. */
export function markRow(box, selected) {
  box.querySelector("[aria-current='true']")?.removeAttribute("aria-current");
  if (selected) drawnAt(box, selected)?.setAttribute("aria-current", "true");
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
