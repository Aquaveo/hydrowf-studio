# A roomier Build view, short names, and renaming

Status: proposed (2026-12-29)

## 1. Why

Feedback on the Build view after #99, at about 1300px wide: it feels crowded.

- **The right column** (380px) holds the pipeline's publishing form (id, version, title, description, tags, problems,
  help) whenever nothing is selected, so the canvas gets about 480px.
- **Names are long.** Library rows lead with the publisher's title ("Build a NextGen model setup from a model chain,
  to save as a config"), then `namespace/name@version` and tags. The short name is buried in the second line.
- **Names can't be changed** where people look for it. A step or block is renamed only from the panel's ✎ field. The
  pipeline's name lives in the column above. A published entry can't be renamed at all, because the registry only
  publishes and withdraws, and a version never changes.

Decided on 2026-12-29:
- the column shows for a selection only, and the pipeline's fields go into the Publish dialog;
- rows lead with the short name;
- all three renames: on the canvas, the pipeline's name, and published entries.

## 2. The right column: for a selection only

- **The column** shows while something is selected: a step, a data block, a slot, a link or a library entry. With
  nothing selected, `.studio` drops the column (`var(--lib-w) 1fr`) and the canvas takes the width. Clicking empty
  canvas clears the selection, as today (`editor.js` `pointerDown`). Escape on the canvas clears it too, which is new:
  it is the keyboard's way to close the column.
- **A published pipeline:** its panel becomes a one-line bar above the canvas. The bar names it (title, version and
  who published it, with the description as the tooltip) and carries **Copy to edit**. Run is already in the header.
- **The help** ("Select a step… Delete removes…") joins the canvas toolbar's hint: "Drag to pan · wheel to zoom ·
  click a step to set its inputs".
- **The pipeline's fields** move into the **Publish dialog**, which today only confirms:

```
Publish a pipeline
 id *       [studio-a ▾] / [ngen-run-compare-test]
 version *  [0.1.0]
 title *    [Compare NGIAB and OWP runs           ]
 ▸ Details (description, tags)
 Before publishing
   • prepare-model-data: basin isn't set            [Show]
 steps (5) subset, prepare-model-data, …
 run inputs  basin (asked)
 who can see it  only you
                                   [Cancel] [Publish 0.1.0]
```

  - The fields write the draft as they're typed, one Undo each, as the column's do today. Cancel keeps what was
    typed.
  - "Before publishing" lists every problem, and updates as fields change. A step's problem has **Show**, which
    closes the dialog and selects the step. Publish is disabled while any problem is listed.
  - The header's Publish always opens the dialog. Today it refuses with the first problem.
  - An empty id name is suggested from the title (lower-case, dashes), as the Add dialog suggests one from the image.

## 3. Short names in the library

- **A row** has two lines. Line 1: the name (the id after its namespace) in bold, the version muted, "on canvas ×N",
  and Add or Open. Line 2: the title, muted, cut to one line.
- **The full id**, version, description and tags show in the tooltip and in the details panel.
- **A name clash:** when two rows in one list share a name (different namespaces), those rows show
  `namespace/name`.
- **Tags** leave the rows. The details panel shows them as buttons that filter the list, which is what the row tags
  did. The search still matches ids, titles, descriptions and tags.
- **The header's pipeline picker** shows the draft's title (or its name) and its version. The full id is in its
  tooltip and in the menu.
- **The canvas** is unchanged: steps are already named after their tool.
- **A pure helper** `rowName(entry, entries)` in `library.js` gives the name, or `namespace/name` on a clash. It is
  node-tested.

## 4. Renaming

### 4.1 Steps and blocks, on the canvas

- **Opening the box:** double-click a step's name or a data block's label on the canvas, or press F2 while it's
  selected. A text box opens over the name.
- **Enter, or leaving the box,** renames with the same `renameStep` or block label as the panel, and the same checks.
  A refused name says why and keeps the old one. Escape cancels. Each rename is one Undo.
- **A published pipeline** refuses with "Copy to edit to change it".
- **The panel's ✎ field** stays.

### 4.2 The pipeline's name

- **The pipeline menu** (from the header picker) starts with the draft's title as a name field, edited like a step's
  name. It writes `title`.
- **The id** is set in the Publish dialog, which suggests it from the title while it's empty.
- **A published pipeline:** the name is shown, not editable.

### 4.3 Your published entries

- **No version is edited.** The registry never changes a published version, so a rename publishes the next version
  with new About fields.
- **Edit details:** the details panel of one of your entries gets **Edit details**. It opens the title, description
  and tags of the version on show, and a **Publish \<next patch\>** button. The studio republishes that version with
  those fields changed and everything else kept:
  - a tool keeps its contract and image pin;
  - a config keeps its value and schema;
  - a pipeline keeps its steps;
  - data keeps its files. The new version points at the same objects, as data sharing files does today.

  Visibility stays the same.
- **The id never changes:** it is the entry's address. A different id means copying the entry into a new one, which
  is out of scope here.
- **What uses the old version** keeps it: pipelines pin versions. The library shows the newest version's title.
- **The next version** is the patch after the newest one listed. If the registry answers that it exists (a withdrawn
  version is never reused), the message says so, and the version field can be edited.

## 5. Steps (one PR each)

1. **Selection-only column:** the column only for a selection; the Publish dialog with the pipeline's fields and
   "Before publishing"; the published pipeline's bar; the help moved into the toolbar.
2. **Short names:** `rowName`, the two-line rows, tags in the details panel, the header picker.
3. **Rename in place:** on the canvas (double-click, F2) and the pipeline's name in the menu.
4. **Edit details** of a published entry, which publishes the next patch version.

## 6. Edge cases

- **Narrow screens** (900px and below) already stack the columns. Without the column, that band just isn't there.
- **The keyboard:** a selection made from the keyboard (Tab to a step, then Enter) opens the column as a click does.
  F2 renames only while a step or block is selected and no text field has focus.
- **An untitled draft:** the header shows "untitled", as today. The Publish dialog asks for a title.
- **Renaming a step** that other steps link to carries its links, place and kept results (`renameStep` already
  does).
- **A data version** pointing at objects another data version holds: check in step 4 that the registry accepts it.
  Deleting data already says "the files stay because other data still uses them".

## 7. Tests

- **Node:**
  - `rowName` (a clash, no clash);
  - the id suggested from a title;
  - the next version for an Edit details;
  - the republished body for each kind: About fields replaced, the rest equal.
- **Page test:** every id `main.js` looks up exists once.
- **Live:** each step on the dev portal. Step 4's check publishes a new version, which is permanent, so it is done
  only with the user's yes, on a test entry.
