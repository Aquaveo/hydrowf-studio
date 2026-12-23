// The config view's right pane (docs/design/config-view.md): the settings as an outline (nested <details>). Pure
// drawing: main.js owns the value, the open set and the text pane.
import { outlineRows } from "./configs.js";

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

