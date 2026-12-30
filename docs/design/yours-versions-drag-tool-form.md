# Yours, version table, drag onto the canvas, and a shorter tool form

Status: approved 2026-12-29, after UI feedback on the merged Build view (studio #93). "Yours" chosen by the user.

## 1. Summary

Four things from using the merged Build view:

1. **"Mine" reads oddly.** The group becomes **Yours** (Public stays).
2. **The version list is cramped.** Versions sit in a bulleted list with the browser's indent, rows touch, and every
   row of your own carries a red Remove. It becomes a **table**: version, who sees it, newest, and a quiet Remove.
3. **No drag and drop.** Rows can only be placed with their Add button. A row can now be **dragged onto the canvas**:
   it lands where it's dropped, and data dropped on a step feeds that step.
4. **The Add a tool form is long and unclear.** About fifteen fields are open at once, and "how it runs" comes
   before what the tool takes and gives. It becomes **image first, the rest from its label**: when the image carries
   an `org.hydrowf.tool` label, How it runs folds into a one-line summary, and the form asks for the About fields.

Reference: Docker Hub. It names your own repositories by place ("My Hub", your namespace, with "Explore" for public
ones); it shows versions (tags) as a table and deletes from there rather than with a red button per row; and its
create form asks for a name, a description and the visibility only, since the image carries the rest.

Generic: nothing here knows a model.

## 2. Yours

- `library.js` `groups()`: label "Mine" → "Yours". The key stays `mine`, so the groups people closed stay closed.
- Messages: "it is under Mine in the library's Configs/Tools" → "it is under Yours in the library's Configs/Tools".
- "Yours" holds what is in the user's namespaces, public or not, as "Mine" did. The group shows on hover the namespaces
  its entries are in (`title`: "in studio-a"; several: "in studio-a, team-x"), from `groups()`' `hint`.

## 3. The version table

Today (`versionList`, in the panel for tools, configs, data and pipelines):

```
Versions
        [0.1.2]  public · newest                    (Remove)
        [0.1.1]  public                             (Remove)
        [0.1.0]  public                             (Remove)
```

New:

```
Versions
 Version   Seen by          
 0.1.2     public   newest       Remove     <- the one on show: tinted row, bold version
 0.1.1     public                Remove
 0.1.0     only you              Remove
```

- A `<table class="versions">`, the panel's full width, no list indent. Columns: **Version** (mono, a button that
  shows that version; `aria-pressed` on the one on show), **Seen by** (public / only you), a **newest** badge on the
  first row, and **Remove** for the user's own.
- Rows at least 32px tall, 12px between columns; the version on show has the row tint `.entry.picked` uses.
- **Remove** is a plain text button in muted ink, turning danger red on hover and focus; the confirm is unchanged.
  No red outline per row. Data versions have no Remove column (data goes with Delete this data, as today).
- Not shown: the date published. Entries carry no date today; showing one needs the registry to add it (later, if
  wanted).

## 4. Drag onto the canvas

- Each list row (`.entry`) is `draggable`. The entry dragged is kept in the page (`dragged`: a drag's data can't be
  read until the drop); `dataTransfer` carries the type `application/x-hydrowf-entry`, which marks the studio's own
  drags (a file or text dragged in is ignored), and the `id@version` as text.
- The canvas box (`.canvas-box`: the svg, the "Start a pipeline" card and the toolbar) takes it: `dragover` allows
  the drop and marks the canvas; `drop` turns the pointer into graph units (`editor.toGraph`) and places there:
  - **On empty canvas:** a tool becomes a step, data or a config a block, at the drop point (`editor.place(want)` nudges
    it to the nearest clear spot, as for new nodes today).
  - **On a step:** a data source or config feeds that step's first open input it fits, as the row's Add does with
    that step selected (`dataFits`). If none fits, it lands as a block beside the step and the message bar says why.
  - A tool dropped on a step becomes a new step at that point (no link made: linking stays explicit).
- Pipelines are not draggable (Open, as today). Read-only (a published pipeline on show): no drop; the canvas shows
  the not-allowed cursor and the message bar says "Copy to edit to change it".
- One Undo step per drop, as for the Add button.
- The Add button stays: it is the keyboard and touch path (HTML drag and drop is pointer-first). Dragging a row
  doesn't select it, so the panel keeps what it showed.

## 5. The tool form

Today the dialog opens with Image, then How it runs (command, args, inputs, outputs, resources, flags, runs on), then
About it, all open. Read already pins the image, fills How it runs from the label and suggests the id and title.

New, still one dialog:

```
Add a tool
 Image
   image *  [ghcr.io/you/clip-basin:1.0.0        ] [Read]
   pinned: ghcr.io/you/clip-basin@sha256:3e0a…

 How it runs                                   from its label
   takes gpkg, basin_id → gives clipped · cpu 1 · 1024 MB    [Edit]

 About it
   id *     [studio-a ▾] / [clip-basin]
   version *  [1.0.0]
   title *    [Clip a basin                   ]
   description, tags  (Details ▸)
   visibility [only me ▾]
                                               [Cancel] [Publish tool]
```

- **How it runs is one disclosure** (`<details>`, step 5; it replaced step 4's Edit and "Describe how it runs myself"
  buttons, which left no way back). Folded, its line is the heading and what the tool does: "not described yet", the
  one-line summary (inputs → outputs, cpu, memory; `summaryLine` in `toolform.js`, node-tested), or "edited as
  JSON / YAML". Clicking it opens the form and folds it again.
- **Before Read:** folded, "not described yet", with a line under Image: "Read it first: … if it carries an
  org.hydrowf.tool label, how it runs comes from there."
- **After Read, with a label:** folded to the summary line. A label with problems, or one only the JSON / YAML view
  can show, opens it. **No label:** it opens.
- **Problems** are listed below the disclosure, so folding never hides one; a Publish they stop opens it.
- **The form**, reordered to what the tool takes before how it is called: **Inputs, Outputs, Command and args**,
  **Resources** (cpu, memory), and **Advanced** folded: reads the internet, same inputs give the same outputs, runs on.
  Form | JSON / YAML and Copy as label head it.
- **The chips under args** ("put in args:") each put a placeholder in args: `{name}` for each input, `{x_format}` for an
  output with formats, and the runtime's `{workdir}`, `{cpu}`, `{run}`. A line under them says what replaces them when
  it runs, and each chip's tooltip says it for that one.
- **About it:** id, version, title and visibility open; description and tags under **Details** (opened when the label
  filled them). The id placeholder is `my-tool`.
- **The button** says **Publish tool** (it says Publish today for configs and tools, Upload and publish for data).
- Nothing changes in what is published: the same contract and About fields, the same checks.

## 6. Steps (one PR each)

1. **Yours:** the label, the two messages, the namespace hint.
2. **Version table:** `versionList` as a table, its CSS; the four detail kinds use it.
3. **Drag onto the canvas:** draggable rows, the canvas drop, placing at the point; a pure helper for "what a drop on
   this target does" (kind, target step, fits) in `library.js`, node-tested.
4. **Tool form:** the summary line and Edit, the reorder, Advanced and Details folded, the before-Read note, the button
   word.
5. **How it runs folds back:** one disclosure in place of Edit and "Describe how it runs myself"; the chips explained.

## 7. Edge cases

- **Dropping outside the canvas or pressing Escape mid-drag:** nothing happens.
- **Dropping while the config full view is open:** the canvas is hidden then, so there's nowhere to drop.
- **A tool not usable on this platform, or data whose datatype no longer exists:** dropped as the Add button would,
  with the same messages.
- **Several namespaces:** "Yours" holds all of them; the hint lists them.
- **A label that fills the About fields:** Details opens so the user sees what was filled.
- **Reading a second image:** as today, a label replaces only what wasn't typed; the summary follows the new label.

## 8. Tests

- Node: the drop decision (empty canvas, a step it fits, a step it doesn't, a config), the How it runs summary line
  (inputs, outputs, resources, none), `groups()` label.
- Pytest: the page test still finds every id the script looks up.
- Live, per step: Yours in each kind's list; versions of a tool with three versions, Remove on a test version; drag a
  tool, data and a config onto empty canvas (the start card too) and onto a step, Undo each; a published pipeline refuses;
  add a tool from an image with a label and one
  without.
