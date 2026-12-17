# A config view: the settings as text beside their structure

Status: approved 2026-12-17.

## 1. Summary

A config's settings are nested JSON: a realization holds formulations, modules, their parameters and per-catchment
overrides. The inspector's Form tab shows only the top level (plain fields and tables of flat rows), and the JSON /
YAML tab is one long text box. A **config view** shows the whole value at once: the text on the left and the
structure on the right, as cards linked parent to child, each collapsible.

- Opened from a config block's inspector (**Open view**); **Back to the pipeline** returns to the canvas. The view
  takes the canvas's place, as the Runs and Data views do, so the pipeline's arrows (an output feeds an input) never
  mix with the structure's (a key holds an object).
- The text pane is the existing JSON / YAML editor; the cards are drawn from the value it reads, so they never
  disagree with what Save publishes.
- The cards are read-only: editing stays in the text (and in the Form tab for plain fields).
- Generic: it draws any JSON value, with no knowledge of NextGen or any other model.

## 2. What it looks like

```
┌ hydrowf studio ── Build ─ Runs ─ Data ──────────────────────────────────────────────────────────────┐
│ library │ ← Back to the pipeline   My LSTM setup  alice/my-lstm@0.2.0  · follows ngen-realization@2.0.0 │
│ (stays) ├───────────────────────────────┬─────────────────────────────────────────────────────────────┤
│         │ { "global": {                 │  ┌ settings ────────┐   ┌ global ──────────────┐            │
│         │     "formulations": [         │  │ global: {2 keys} ●──▶│ formulations: [1]    ●──▶ …        │
│         │       { "name": "bmi_multi",  │  │ time: {3 keys}   ●─┐ │ forcing: {2 keys}  ▸ │            │
│         │ …                             │  │ routing: {1 key} ▸│ │ └──────────────────────┘            │
│         │ (the JSON / YAML editor)      │  └──────────────────┘ │ ┌ time ────────────────┐            │
│         │                               │                       └▶│ start_time: 2017-10… │            │
│         │                               │                         │ output_interval: 3600│            │
│         │                               │  (pan: drag · zoom: wheel · ▾/▸ shows or hides children)    │
│         ├───────────────────────────────┴─────────────────────────────────────────────────────────────┤
│         │ ● reads as settings · 128 lines · JSON          [Read]          Expand all · Collapse all    │
└─────────┴─────────────────────────────────────────────────────────────────────────────────────────────┘
```

A card is one object or list:

```
┌ connections[0] ──────────────────── ▾ ┐   header: its key path's last part (root: "settings")
│ model: cfe                             │   a plain value: key: value, trimmed to fit (whole in a tooltip)
│ input: atmosphere_water__liquid_eq…    │
│ from: forcing                          │
│ output: APCP_surface                   │
└────────────────────────────────────────┘
┌ global ───────────────────────────── ▾ ┐
│ formulations: [1 item]               ●─┼──▶ a child card (an object or list) is a row with a link
│ forcing: {2 keys}                    ▸ │   ▸: its card is hidden; press to show it
└────────────────────────────────────────┘
```

## 3. Behaviour

### 3.1 Opening and closing

- The config panel (Build) gets **Open view** next to the Form / JSON-YAML tabs. It opens the view for that block's
  edit: the same edit the panel holds (unsaved text included), so going back loses nothing.
- **Back to the pipeline** (and Escape) returns to the canvas with the block still selected. Save and Discard stay in
  the inspector; the view only shows and edits the text.
- The view is a state of Build, not a fourth header tab: `#studio[data-config]` set while open hides the canvas and
  inspector and shows the view in their place. Switching to Runs or Data closes it.

### 3.2 The text pane

The existing `textEditor(work, schema)`: the text box and **Read**. Read sends the text to `api.configText` (as now);
on success the cards redraw from the new value; on failure the message bar says why, the footer says the text has changed, and the cards keep
the last value read. Closing the view with unread text leaves the panel on its JSON / YAML tab. The footer shows the state (`reads as settings`, or that the text has changed since the last Read), the line count and the format
(JSON when the text starts with `{` or `[`, else YAML).

### 3.3 The cards

- Built from the value by a pure function, `cardTree(value, open)` in `configs.js`: `{cards: [{path, title, x, y,
  rows: [{key, text, child?}]}], links: [{from: [path, row], to: path}]}`. `open` is the set of paths shown.
- A row is a plain value (`key: value`; strings as they are, numbers, `true`/`false`, `null`), or a child: an
  object (`{n keys}`) or a list (`[n items]`), with its link when its card is shown and ▸ when hidden.
- A list's items are keyed `[0]`, `[1]`, …; a list of plain values is one card of rows.
- Opening state: the root and its children start shown (depth ≤ 1); deeper cards start hidden. **Expand all** /
  **Collapse all** in the footer. The set is kept per block while the page is open. The cards open, and Expand all
  leaves them, scaled to the pane's width (no smaller than half); Collapse all returns them to full size.
- A card shows at most 50 rows, then `… 120 more (in the text)`: per-catchment maps can hold hundreds of keys.
- Pan by dragging the background, zoom with the wheel, as on the pipeline canvas (the same zoom code, §5).

### 3.4 Layout

A tidy tree, left to right: a card's x is its depth × (card width + gap); its y is where its subtree starts, each
subtree taking the height of its own card or of its shown children, whichever is taller, so no two cards overlap.
Links go from the row's right edge to the child card's header. No graph library.

### 3.5 Accessibility

The text pane is the full, accessible form of the settings; the cards are a picture of it. The SVG is
`role="group"` (not `img`, which would hide its buttons) with a label naming the config, and each ▸/▾ is a button in the tab order (Enter or Space toggles,
with `aria-expanded`), so the cards can be opened by keyboard. Trimmed values have their whole text in a `<title>`.

## 4. Edge cases

| Case | What happens |
|---|---|
| The root isn't an object (a list or a plain value) | A `settings` card holds its items or its one value |
| Empty object or list | The row reads `{}` / `[]`, with no child card |
| A key with spaces, dots or brackets | Shown as written; paths are kept as arrays, never joined into strings |
| Long strings | Trimmed with an ellipsis to the card width; whole in a tooltip |
| Text that doesn't read | The footer says why; the cards stay as last read |
| A config the user can't edit (Runs, a read-only pipeline) | Out of scope for now (§6) |
| Very large values (a realization with catchment overrides) | Hidden below depth 1 and capped at 50 rows per card. A config's text is at most 256 KB (hydrowf-core); at that size (400 catchments, 10,017 lines) Expand all draws 457 cards in about 0.1 s, plus about 0.5 s for the first layout. Card text is trimmed by measuring on a canvas: measuring in the page (editor.js `fit()`) took over 150 s for the same click |

## 5. Code

| Where | Change |
|---|---|
| `frontend/src/configs.js` | `cardTree(value, open)`: rows, the open set, the layout (pure, tested) |
| `frontend/src/configview.js` (new) | Draws the cards in an SVG, ▸/▾ buttons, pan and zoom |
| `frontend/src/editor.js` | Its wheel zoom becomes an exported function both canvases call (one copy) |
| `frontend/src/main.js` | **Open view** in the config panel; opening and closing; the text pane and footer |
| `templates/.../index.html`, `studio.css` | The view's box (text pane, cards, footer) in the canvas and inspector's columns |

## 6. Not in this change

- Editing on the cards (a second editor to keep in step with the text).
- Syntax colouring and line numbers in the text pane, and clicking a card to jump to its line.
- Opening the view from Runs (a config that fed a step) or for a schema: the same view, read-only, later.

## 7. Tests

- `cardTree`: rows for each kind of value; list keys; the open set (hidden children have no card or link); the 50-row
  cap; a non-object root; empty objects and lists; keys with dots and brackets; no two cards overlap (each card's
  y-range is clear of the others' in its column).
- Browser, against the stub server: open from a config block, Back and Escape return with the block selected, Read
  redraws, a bad text keeps the cards, ▸/▾ by mouse and keyboard, Expand / Collapse all, the largest realization
  config opens and pans without lag.

## 8. Phases

| # | Phase |
|---|---|
| 1 | `cardTree` in `configs.js`, with its tests |
| 2 | The view: open and close, text pane and footer, the cards drawn, ▸/▾, pan and zoom |
| 3 | Browser checks (§7), the largest config, then the PR |
