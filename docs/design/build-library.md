# Build and the Library in one screen

Status: approved 2026-12-29, after a mockup (Design canvas "Studio: Build and Library merged (mockup)").

## 1. Summary

The studio has two lists of the same entries. Build's list is for picking (search, tags, "fits the selected step",
Mine and Public groups). The Library view is for managing (Mine | Public, versions, withdraw, files). Each grew its
own filters and its own details. Users want an entry's details while they build, without switching views.

So:

1. **One Add menu.** One **Add ▾** button: Data… / Config… / Tool… (Tool for tool-authors only). It opens the Add
   dialog already on that kind; the dialog's kind switch goes.
2. **One search box with tags.** It matches names, descriptions and tags. Picked tags become chips inside the box
   (× drops one); typing offers matching tags; clicking a tag on a row picks it. The Tags dropdown goes.
3. **Plainer words.** Withdraw → **Remove**. Use in the pipeline → **Add to pipeline**. Only what fits → **Only what
   connects to <step>**.
4. **No separate Library view.** The header is **Build · Runs**. Clicking an entry in Build's list shows its details
   in the right panel; clicking a step on the canvas shows the step, as today. Storage use moves to the foot of the
   list.

Generic: nothing here knows a model; kinds, tags and datatypes come from the registry.

## 2. Today

| | Build's list (`palette()`) | Library view (`listLibrary()`) |
|---|---|---|
| Kinds | Tools, Data, Configs, Pipelines | Tools, Data, Configs |
| Source | the catalogue (`state.tools`, `state.dataSources`, `state.pipelines`), newest versions | `/api/data`, configs and tools per call, every version |
| Filters | search, Tags dropdown, Only what fits, Mine / Public groups | Mine \| Public toggle |
| Click a row | places it on the canvas (or feeds the selected step) | shows its details (`showTool`, `showConfig`, `showDatum`) |
| Add | one "+ Add …" button per tab | "+ Add…" for the tab on show |
| Details | none | versions with Withdraw, settings, files, download, delete, Use in the pipeline |

## 3. The design

### 3.1 The list

- **Kinds:** Tools · Data · Configs · Pipelines, as today.
- **Mine / Public:** Build's collapsible groups stay (Mine first). They show both at once, which building needs (your
  own config next to the public tool that reads it). This differs from the mockup's toggle on purpose; the groups
  already remember which is closed.
- **Add ▾** sits beside the search box. Its menu is a `popover` with buttons, like the pipeline menu. The menu offers
  every kind, whatever tab is on show; Tool shows only for tool-authors (a hint: the registry decides).
- **Search box:** `#tool-filter` becomes a box holding the picked tag chips and the text input. Typing offers up to 8
  matching tags of the kind on show (official ones first) under the box; Enter or a click picks one, Backspace in an
  empty input drops the last chip. A row's tags become small buttons that pick that tag.
- **Only what connects to <step>** replaces "Only what fits" (same behaviour).
- **A row:** clicking it shows its details in the right panel and marks it. Placing moves to an **Add** button at the
  end of the row (keyboard and pointer), so the fast path stays one click; it keeps today's rules (a data source feeds
  the selected step's first open input it fits, else goes on the canvas as a block). "on canvas ×N" stays. A
  pipeline isn't placed: its row's button is **Open** (as published), as a click on the row was before.
- **Storage use** shows at the foot of the list on the Data tab (from `api.usage()`, as the Library does now).

### 3.2 The right panel

The panel shows what was last clicked: a step, a data block or an input on the canvas (today), or an entry in the
list (new). `state.selected` gains `{ kind: "entry", entryKind, id, version, step }`; selecting on the canvas replaces it.
Picking an entry keeps the step selected before as `step`: it stays marked on the canvas and stays the one "Only what
connects" and the rows' Add work with, so looking at a candidate doesn't lose the filter. (The mockup cleared it.)
Delete never acts while an entry is on show.

An entry's details reuse the Library's code, drawn into `#panel` in place of `#datum`:

- **Tool:** about, tags, **Add to pipeline**, versions (Remove on the user's own), takes and gives, image.
- **Config:** about, versions (Remove), settings outline, **Add to pipeline**, Open full view (the config view in the
  centre, as today; it edits the block, so it shows for the version on the canvas).
- **Data:** about, versions (no Remove: data goes with Delete this data), files, download, Delete this data (own),
  **Add to pipeline**. Kept outputs that aren't
  published yet stay in Runs.
- **Pipeline:** about, versions, Open (as published: run it, or copy it to change).

A published pipeline on show (not editable) shows entry details too; Add to pipeline is then off, with the reason.

### 3.3 Words

| Today | New |
|---|---|
| Withdraw (button, confirm, messages) | Remove; confirm: "Remove id@version? It leaves every list and new pipelines can't use it (a tool: the registry refuses while a pipeline uses it; a config: pipelines and runs that name it keep it). Its version number can't be published again." |
| Use in the pipeline | Add to pipeline |
| Only what fits | Only what connects to <step> |
| "+ Add data…", "+ Add a config…", "+ Add a tool…", "+ Add…" | Add ▾ → Data… / Config… / Tool… |

The API stays `withdraw` (the registry's word); only what users read changes.

## 4. Steps (one PR each)

1. **Words and the Add menu:** §3.3 everywhere; Add ▾ in Build's list and the Library (until step 4); the dialog
   opened on a kind hides its switch.
2. **Search with tag chips:** the box, suggestions; the Tags dropdown removed. (Row tags become buttons in step 3,
   where rows stop being one button.) Pure parts
   (the suggestions, and the search left once one is picked) in `library.js`, node-tested; adding and dropping a
   chip is a Set's add and delete, in `main.js`.
3. **Entry details in the right panel:** row click shows details, row Add places, row tags pick a tag; `state.selected` entry kind;
   `showTool`, `showConfig`, `showDatum` and a pipeline's details drawn into the panel; storage use at the list foot.
4. **Remove the Library view:** header Build · Runs; `#view-data`, the data view, `listLibrary` and its shelf code
   go. Before removing it, check that Build's catalogue lists everything the Library's Mine lists (private data,
   configs, tools) and close any gap. (Checked 2026-12-29: tools and configs came from the same calls; data, /ogc's
   `data/` against the registry's `entries/?kind=data`, matched entry for entry, 13 and 13, the 6 of Mine among them.)

Later: "Save as config" on a run's output opens the same Add dialog (studio leftovers task).

## 5. Edge cases

- **The list redraws** (catalogue refresh, a publish, Undo): the entry on show stays if it still exists; if it was
  removed, the panel says so instead of going blank.
- **Removing the version on show:** the panel moves to the newest remaining version, or says nothing is left.
- **A picked tag no entry of this kind carries** is dropped, as today.
- **Runs view:** unchanged; its panel shows the run.
- **Narrow screens:** the list, canvas and panel wrap as they do today; the suggestions stay inside the list.
- **Keyboard:** the Add menu and suggestions close on Escape and return focus; rows keep `data-focus` across redraws.

## 6. Tests

- Node (pure): tag suggestions (match, order, limit, already-picked left out), the search left after a pick, the entry
  selection kept or dropped across a redraw.
- Pytest: unchanged (no server change). `api/entries` DELETE still answers 204 for Remove.
- Live, per step: add each kind from the menu; filter by typing, picking and clicking tags; open each kind's details
  while a draft is open, Add to pipeline from them, Remove a test version; then the header with Library gone.
