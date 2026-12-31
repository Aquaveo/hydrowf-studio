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

- **The column** shows while something with a panel is selected: a step, a data block, a slot or a library entry.
  A link has no panel, so selecting one leaves the column closed (Delete removes it). A step whose tool the registry
  doesn't give gets a small panel saying so, with Remove step: before, selecting it showed the pipeline's fields. With
  nothing selected, `.studio` drops the column (`var(--lib-w) 1fr`) and the canvas takes the width. Clicking empty
  canvas clears the selection, as today (`editor.js` `pointerDown`). Escape on the canvas clears it too, which is new:
  it is the keyboard's way to close the column. Both close a library entry's panel too.
- **The canvas view stays** when the column opens or closes: no refit, so nothing moves under the pointer. It only
  pans left to bring the selected step or block out from under the column (`editor.keepView`). A step being dragged
  follows the pointer's movement on screen, so a view change during a press can't make it jump.
- **A published pipeline:** no bar. The header already names it (title, `id@version · published`) and carries
  **Copy to edit** and **Run**, so its panel goes. The header picker's tooltip adds who published it, its description,
  and "run it as it is, or Copy to edit to change it".
- **The help** ("Select a step… Delete removes…") becomes the tooltip of the canvas toolbar's hint: "Drag to pan ·
  wheel to zoom · click a step to set it up". The hint hides while the column is open, so the toolbar keeps to one
  line on a narrow canvas.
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
                                    [Close] [Publish 0.1.0]
```

  - The fields write the draft as each one changes, one Undo each, as the column's did. Close keeps what was typed.
  - "Before publishing" lists every problem, and updates as fields change. A step's problem has **Show**, which
    closes the dialog and selects the step. Publish is disabled while any problem is listed.
  - The header's Publish always opens the dialog. Before, it refused with the first problem.
  - Publish in the dialog is a plain button, not the form's submit: Enter in a field never publishes.
  - Run's problem in the pipeline's fields (an empty id, say) opens the same dialog, headed "Pipeline details".
  - An empty id name is suggested from the title (`nameFrom` in `ids.js`, which the Add dialog's name from the image
    uses too). The title and the suggested id are one edit.

## 3. Short names in the library

- **A row** has two lines. Line 1: the name (the id after its namespace) in bold, the version muted, "on canvas ×N",
  and Add or Open. Line 2: the title, muted, cut to one line.
- **The full id**, version, description, type (a data source's datatype, a config's schema) and tags show in the
  tooltip and in the details panel. The type line under a data or config row goes too: the rows are two lines for
  every kind.
- **Order:** each group sorts by the name the rows show, then by namespace (`groups()`); before, by title, which
  read as no order once names lead.
- **A name clash:** when two entries of one kind share a name (different namespaces), their rows show
  `namespace/name`. Checked against every entry of the kind, not only those a search shows, so a name doesn't change
  as you type.
- **Tags** leave the rows. The details panel shows them as chips that filter the list, which is what the row tags
  did; a data source's panel shows them too (it showed none before). The search still matches ids, titles, descriptions and tags.
- **The header's pipeline picker** shows the draft's title (or its name) and its version ("· published" for a
  published one). The full `id@version` is in its tooltip and in the menu.
- **The canvas** is unchanged: steps are already named after their tool.
- **A pure helper** `rowName(entry, peers)` in `library.js` gives the name, or `namespace/name` on a clash. It is
  node-tested.

## 4. Renaming

### 4.1 Steps and blocks, on the canvas

- **Opening the box:** double-click a step's name (its head) or a data block, or press F2 while a step or block is
  selected. A text box opens over the name, holding it as drawn (a block's label, or its title when it has none),
  selected.
- **A config block's double-click** still opens its settings, as before; F2 renames it.
- **F2** works wherever the focus is, but not in a text field, a dialog or a menu: after the config view closes, for
  example, the focus is on the panel's "Open full view" button.
- **Enter, Tab, or leaving the box,** renames with the same `renameStep` or block label as the panel, and the same
  checks. A refused name says why and keeps the old one. Escape cancels. Each rename is one Undo. Enter, Tab and
  Escape put the keyboard back on the node, renamed. A press on the canvas while the box is open only saves it (what
  it pressed was drawn under the old name); a press elsewhere keeps its own focus. A zoom moves the box with its node;
  switching windows leaves it open.
- **A block's label emptied** goes back to the entry's title, as in the panel.
- **A published pipeline** refuses with "Copy to edit to change it". The Runs view ignores the gesture: a double-click
  there selects the step, as before.
- **The panel's ✎ field** stays.

### 4.2 The pipeline's name

- **The pipeline menu** (from the header picker) starts with "This pipeline's name": the draft's title as a name
  field, edited like a step's name. It writes `title`.
- **The id** is set in the Publish dialog. While the id has no name, a title (from the menu or the dialog) gives it
  one (`nameFrom`), in the id's namespace or the user's first; the same Undo takes both back.
- **Enter** keeps the focus in the field (on the page, Backspace would remove the selected step); Delete and
  Backspace never act on the canvas while a menu is open.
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
   "Before publishing"; the published pipeline's panel gone (the header has it); the help moved into the toolbar.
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
