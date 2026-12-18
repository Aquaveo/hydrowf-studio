# The Graph tab: a config's wiring as boxes and arrows

Status: approved 2026-12-17.

## 1. Summary

When a config's schema carries `x-hydrowf-graph` (hydrowf-core `docs/design/graph-hint.md`), the config view
(config-view.md) shows its wiring: a box per node, an arrow per edge, labelled with what leaves the source and what
it feeds. The studio reads only the hint and the value, so any schema that writes the hint gets the tab; the studio
holds no model knowledge.

## 2. What it looks like

The right pane gets a switch when the hint is there, the graph first:

```
│ {                             │  [ Connections | Outline ]                                  │
│   "models": [                 │                                                             │
│     "sloth", "nom", "cfe"     │  ┌─────────┐  precip_rate → PRCPNONC (+7)  ┌─────┐          │
│   ],                          │  │ forcing │ ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌▶│ nom │          │
│   "connections": [            │  │         │  APCP_surface → atmos…        └──┬──┘          │
│     { "model": "cfe",         │  │         │ ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓   ┆ EVAPOTRANS   │
│       "input": "atmos…",      │  └─────────┘                              ▼   ▼ → water_p…   │
│       "from": "forcing",      │  ┌───────┐  sloth_ice_fraction… (+2)    ┌─────┐            │
│       "output": "APCP_…" }    │  │ sloth │ ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌▶│ cfe │            │
│   ]                           │  └───────┘                              └─────┘            │
│ }                             │  ━━ set in this config   ╌╌ default                         │
```

- The tab's name is the edges property's `title` in the schema ("Connections" for a model chain), else "Graph".
- Boxes: the sources used (left column), then the nodes in order, left to right.
- Arrows: source to target, one between two boxes, labelled with how many port pairs it carries (a small badge).
  Names stay off the drawing: whole CSDMS names don't fit a column and, trimmed, said nothing (a chain of four
  modules drew ten cut-off labels across each other). Arrows that leave or reach one side of a box spread along it,
  the longer outside, so they nest rather than cross at the box.
- Clicking (or Enter on) an arrow picks it; a box picks every arrow touching it in its row. The rest dims and a
  panel over the drawing's lower right lists each picked arrow's pairs, `from_port → to_port`, defaults marked.
  Clicking it again, the background or Escape clears it; a drag is not a click.
- Edges set in the config are solid, defaults dashed; a replaced default isn't drawn. An arrow carrying both is
  solid, its tooltip marking the defaults. An edge to or from a name
  that's neither a node nor a source goes to a box marked "not in the graph".
- Groups are a row each, below the main one (titled "top level"), titled with their `group_label` field
  (shortened, whole in a tooltip; "group n" without one).
- It opens scaled to the pane's width (no smaller than half), as does switching to it; pan and zoom by drag and wheel.
- Read redraws it, as it does the outline. The footer shows the key (solid / dashed; "defaults not shown" when the
  defaults config can't be read) instead of Expand / Collapse all.
- Accessibility: the SVG is a labelled group; each arrow and box is a button in the tab
  order, its count in its label, its pairs in the panel (a polite live region); the text pane stays the full, accessible form.

### 2.1 Realizations: the inputs shape

A realization's schema (hydrowf/ngen-realization 2.0.1) uses the hint's inputs shape (hydrowf-core graph-hint.md
§2.1): its modules are the boxes, named by the catalog config's `label` (`CFE` shows as `cfe`), and the catalog
(`hydrowf/ngiab-ciroh-models-catalog`, newest version, looked up as `defaults` is) says what each takes and gives. An
input's arrow comes from the one other module, or the forcing, giving the name it reads: its `variables_names_map`
entry, else its own name. Solid: the realization names it; dashed: read by its own name. Nothing giving it: from a
`not given` box; two giving it: an arrow from each. Each catchment with its own modules is a row titled by its id. The
tab is called Connections; without the catalog the boxes show without arrows, and the key says why.

## 3. Code

| Where | Change |
|---|---|
| `frontend/src/configs.js` | `graphOf(value, hint, defaults)`: the rule of graph-hint.md §3, the list, map and inputs shapes, groups (pure, tested) |
| `frontend/src/configs.js` | `graphLayout(graph)`: rows, boxes, arcs, spread ends and badge places (pure, tested: no two badges overlap, ends nest); `picked(graph, pick)`: the arrows a pick selects |
| `frontend/src/configview.js` | Draws graphLayout's rows, boxes and arrows; trims text by measuring on a canvas |
| `frontend/src/main.js` | The switch and its name; the defaults config found among the loaded configs (newest version of the id); the footer's key |
| `studio.css` | Boxes, solid and dashed arrows; red clash arrows and dashed red boxes not in the graph or catalog |

`graphOf` returns `{rows: [{label, sources, nodes, others}], edges: [{row, from, to, ports: [[out, in, set]], set}]}`. The inputs
shape adds a row's `unknown` (modules the catalog lacks), an arrow's `clash` (a fourth `true` on its clashing ports) and
`unset: "by its own name"`, which the tooltip and panel say for a dashed port in place of "default". The layout is
columns by order and a row per group, no graph library.

## 4. Edge cases

| Case | What happens |
|---|---|
| No hint | No switch: the outline (config-view.md §3.3) |
| A pointer the value lacks (no `connections`) | No set edges: defaults only |
| The defaults config isn't loaded or readable | Set edges only; the key says defaults aren't shown |
| An edge naming an unknown node | Drawn to "not in the graph" |
| Text that doesn't read | The graph stays as last read |
| Many edges between two boxes | One arrow with a count badge; its pairs in the panel when picked |
| Inputs shape: the catalog isn't loaded | The modules as boxes, no arrows; the key says why |
| Inputs shape: a module the catalog lacks | Its box dashed red, "(not in the catalog)"; arrows only for the names it maps |
| Inputs shape: a name nothing gives | From a `not given` box |
| Inputs shape: a name two or more give | An arrow from each, red, its ports said to clash (prepare refuses the run) |
| Inputs shape: two modules of one kind | One box: their arrows share it |
| Inputs shape: a catchment without modules (forcing only) | No row |

## 5. Tests

- `graphOf`: list and map shapes; defaults only; a set edge replacing a default; `ordered` dropping a default whose
  source comes later; sources only when used; groups; unknown nodes; a missing pointer. The NextGen fixture from
  hydrowf-tools (default-connections.md §6) as one case: the studio's rule against the builder's answers.
- `graphOf`, inputs shape: the tools seed's catalog and SLoTH/NOAH-OWP/CFE starter against the tools' reference
  arrows; mapped and own names; a clash; an unknown module; a catalog model without inputs; inherited names
  (`toString`); catchment rows; no catalog; values of any shape.
- Browser: a chain config opens on its graph, titled "Connections"; Read redraws; a config without the hint has no
  switch.

## 6. Phases

| # | Phase |
|---|---|
| 1 | `graphOf`, with tests |
| 2 | The tab: switch, drawing, footer key; browser check |
