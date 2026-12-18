# A config view: the settings as text beside their structure

Status: approved 2026-12-17. Revised 2026-12-18 after use: the cards (a tree of boxes in an SVG, linked parent to
child) became an **outline**, and the view got a **Text · Both · Outline** switch. The cards were hard to read (small,
mostly empty space, cut text) and fought the text for room.

## 1. Summary

A config's settings are nested JSON: a realization holds formulations, modules, their parameters and per-catchment
overrides. The inspector's Form tab shows only the top level (plain fields and tables of flat rows), and the JSON /
YAML tab is one long text box. A **config view** shows the whole value at once: the text, and the structure as an
outline (indented rows, each object or list opening in place), side by side or one at a time.

- Opened from a config block's inspector (**Open full view**) or by double-clicking the block; **Back to the
  pipeline** returns to the canvas. The view takes the canvas's place, as the Runs and Data views do.
- The text pane is the existing JSON / YAML editor; the outline is drawn from the value it reads, so they never
  disagree with what Save publishes.
- The outline is read-only: editing stays in the text (and in the Form tab for plain fields).
- Generic: it draws any JSON value, with no knowledge of NextGen or any other model. A schema with `x-hydrowf-graph`
  adds a graph (graph-tab.md), picked in the pane's corner.

## 2. What it looks like

```
┌ hydrowf studio ── Build ─ Runs ─ Data ──────────────────────────────────────────────────────────────┐
│ library │ ← Back   My LSTM setup  alice/my-lstm@0.2.0 · follows ngen-realization@2.0.0  [Text|Both|Outline] │
│ (stays) ├───────────────────────────────┬─────────────────────────────────────────────────────────────┤
│         │ { "global": {                 │ ⌄ global  {1 key}                       [Connections|Outline] │
│         │     "formulations": [         │   ⌄ formulations  [1 item]       (the corner switch: only     │
│         │       { "name": "bmi_multi",  │     ⌄ [0]  {2 keys}               when the schema has a graph) │
│         │ …                             │         name  bmi_multi                                     │
│         │ (the JSON / YAML editor)      │       › params  {8 keys}                                    │
│         ├───────────────────────────────┴─────────────────────────────────────────────────────────────┤
│         │ reads as settings · 128 lines · JSON                          Expand all · Collapse all       │
└─────────┴─────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 3.1 Opening and closing

- The config panel (Build) has a full-width **Open full view** button under Settings, with a line saying what it
  shows; double-clicking the block on the canvas opens it too. It opens the view for that block's edit: the same
  edit the panel holds (unsaved text included), so going back loses nothing.
- **Back to the pipeline** (and Escape) returns to the canvas with the block still selected. Save and Discard stay in
  the inspector; the view only shows and edits the text.
- The view is a state of Build, not a fourth header tab: `#studio[data-config]` set while open hides the canvas and
  inspector and shows the view in their place. Switching to Runs or Data closes it.

### 3.2 The text pane

The existing `textEditor(work, schema)`: the text box and **Read**. Read sends the text to `api.configText` (as now);
on success the outline redraws from the new value; on failure the message bar says why, the footer says the text has
changed, and the outline keeps the last value read. Closing the view with unread text leaves the panel on its JSON /
YAML tab. The footer shows the state (`reads as settings`, or that the text has changed since the last Read), the
line count and the format (JSON when the text starts with `{` or `[`, else YAML).

### 3.3 The outline

- Rows come from a pure function, `outlineRows(node, path)` in `configs.js`: `[{key, text, value, path}]`. A row is a
  plain value (`key  value`; strings as they are, numbers, `true`/`false`, `null`), or an object (`{n keys}`) or list
  (`[n items]`) with the path that opens it (null for `{}` / `[]`). A list's items are keyed `[0]`, `[1]`, …
- `drawOutline(box, value, open)` in `configview.js` renders them as nested `<details>`: an object or list opens in
  place, indented under a rule. A branch's rows are made when it is first opened. `open` is the set of open paths (as
  JSON; paths stay arrays), kept per block while the page is open.
- Opening state: three levels open (`openTo(value, 3)`), enough to see a config's shape. **Expand all** /
  **Collapse all** in the footer.
- At most 200 rows under one key, then `… 120 more (in the text)`.
- Keys in the sans at 600, values in the mono, sizes muted; long values wrap, never cut.

### 3.4 Layout: Text · Both · Outline

A segmented switch in the view's header: **Text** (the editor alone, full width), **Both** (text on the left, the
outline or graph on the right; the default) or the right pane alone, named after what it shows (**Outline**, or the
graph's name). The choice holds while the page is open. When the schema has a graph, a small **graph · Outline**
switch sits in the right pane's top-right corner: it picks what that pane shows, and the header's third button takes
its name.

### 3.5 Accessibility

The text pane is the full, accessible form of the settings. The outline is native `<details>`/`<summary>`: each
object or list is a button in the tab order with its open state announced, so it reads and opens by keyboard with no
extra code. The layout switch is buttons with `aria-pressed`.

## 4. Edge cases

| Case | What happens |
|---|---|
| The root isn't an object (a list or a plain value) | Its items, or one `value` row |
| Empty object or list | The row reads `{}` / `[]`, with nothing to open |
| A key with spaces, dots or brackets | Shown as written; paths are kept as arrays, never joined into strings |
| Long strings | Wrapped in the row, whole |
| Text that doesn't read | The footer says why; the outline stays as last read |
| A config the user can't edit (Runs, a read-only pipeline) | Out of scope for now (§6) |
| Very large values (a realization with catchment overrides) | Three levels open, 200 rows per key, and a branch's rows made only when opened. A config's text is at most 256 KB (hydrowf-core) |

## 5. Code

| Where | Change |
|---|---|
| `frontend/src/configs.js` | `outlineRows(node, path)` and `openTo(value, depth)` (pure, tested) |
| `frontend/src/configview.js` | `drawOutline` (nested `<details>`); `GraphView`, the graph's SVG with pan and zoom |
| `frontend/src/editor.js` | Its wheel zoom is an exported function the graph calls too; a second press on a block calls `onOpen` |
| `frontend/src/main.js` | **Open full view** and the double-click; opening and closing; the text pane, layout switch and footer |
| `templates/.../index.html`, `studio.css` | The view's box (text pane, outline, graph, footer) and its three layouts |

## 6. Not in this change

- Editing in the outline (a second editor to keep in step with the text).
- Syntax colouring and line numbers in the text pane, and clicking a row to jump to its line.
- Opening the view from Runs (a config that fed a step) or for a schema: the same view, read-only, later.

## 7. Tests

- `outlineRows` and `openTo`: rows for each kind of value; list keys; paths for objects and lists, none for empty
  ones; keys with dots and brackets; the 200-row cap; a plain root; the depth `openTo` opens.
- Browser, against the stub server: open by the button and by double-clicking the block, Back and Escape return with
  the block selected, Read redraws, a bad text keeps the outline, Text · Both · Outline, the graph's corner switch,
  Expand / Collapse all, the largest realization config opens without lag.
