---
name: hydrowf studio
description: A browser pipeline editor drawn like a USGS watershed map, slate title block on map paper, data as blue water.
colors:
  hydrography-blue: "#1f6fb2"
  hydrography-deep: "#174f80"
  slate: "#22323a"
  slate-ink: "#eef3f1"
  slate-muted: "#b9cbd0"
  slate-line: "#6d8791"
  current-tab: "#6fb3e6"
  map-paper: "#f3f5f2"
  panel: "#fbfcfb"
  sheet: "#ffffff"
  field: "#eef2ef"
  grid: "#dfe6e2"
  ink: "#1c2a31"
  muted: "#4f6168"
  line: "#cfd8d4"
  control-line: "#b9c6c1"
  rule: "#3d5059"
  basin-sage: "#d7e6e1"
  basin-heather: "#e4e0ee"
  basin-sand: "#e8e2d2"
  ok: "#2f7a4f"
  run: "#8a5a00"
  danger: "#a3261c"
  skip: "#5f6f75"
typography:
  headline:
    fontFamily: "Public Sans, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 700
    lineHeight: 1.45
  title:
    fontFamily: "Public Sans, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.45
  body:
    fontFamily: "Public Sans, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Public Sans, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.45
  canvas-label:
    fontFamily: "Public Sans, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 400
  id:
    fontFamily: "IBM Plex Mono, ui-monospace, Menlo, monospace"
    fontSize: "12px"
    fontWeight: 400
    fontFeature: "tnum"
rounded:
  hairline: "2px"
  sm: "4px"
  field: "5px"
  md: "6px"
  dialog: "8px"
  pill: "999px"
spacing:
  xxs: "4px"
  xs: "6px"
  sm: "8px"
  md: "10px"
  lg: "14px"
  xl: "16px"
  xxl: "24px"
  grid: "32px"
components:
  header:
    backgroundColor: "{colors.slate}"
    textColor: "{colors.slate-ink}"
    height: "52px"
    padding: "0 16px"
  button:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "5px 12px"
  button-primary:
    backgroundColor: "{colors.hydrography-blue}"
    textColor: "{colors.sheet}"
    rounded: "{rounded.md}"
    padding: "5px 12px"
  button-header:
    backgroundColor: "{colors.slate}"
    textColor: "{colors.slate-ink}"
    rounded: "{rounded.md}"
  button-danger:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.danger}"
    rounded: "{rounded.md}"
  button-small:
    padding: "1px 8px"
    typography: "{typography.label}"
  input:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "5px 8px"
  segment-on:
    backgroundColor: "{colors.slate}"
    textColor: "{colors.sheet}"
    padding: "6px"
  basin:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
  basin-summary:
    typography: "{typography.title}"
    padding: "7px 10px"
  source-chip:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "2px 10px"
    typography: "{typography.label}"
  source-chip-checked:
    backgroundColor: "{colors.slate}"
    textColor: "{colors.sheet}"
    rounded: "{rounded.pill}"
  tool-block:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    width: "240px"
  tool-block-strip:
    backgroundColor: "{colors.basin-sage}"
    height: "28px"
  data-pill:
    backgroundColor: "{colors.hydrography-blue}"
    textColor: "{colors.sheet}"
    rounded: "22px"
    width: "240px"
    height: "58px"
  config-sheet:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    width: "240px"
    height: "58px"
  run-log:
    backgroundColor: "{colors.slate}"
    textColor: "{colors.slate-ink}"
    rounded: "{rounded.md}"
    padding: "8px 10px"
    typography: "{typography.id}"
  dialog:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.dialog}"
---

# Design System: hydrowf studio

## Overview

**Creative North Star: "The Watershed Atlas"**

The studio is drawn like a USGS hydrologic unit map. A slate title block runs across the top, the working surface is pale map paper ruled with a 32px survey grid, and everything that is data is hydrography blue, the colour maps reserve for water. The library is two basins, bordered regions: Yours (your namespaces) and Public (everything else you can see), narrowed by search and tag chips. Steps are white survey boxes inked in slate; data runs into them as blue water along dashed lines, and one step hands its output to the next along solid ones.

It is an operating tool, dense and calm. Panels are flat, ink lines carry structure, and colour is spent on meaning: blue for water and the one primary action, three muted survey tints for depth and sources, four status colours for runs. Every id@version, count and number speaks in one tabular monospace voice, so a hydrologist reading `hydrowf/ngiab-run@1.0.0` sees an address, not prose.

**Key Characteristics:**
- Slate header (52px) over map paper; three columns below (library, canvas, inspector).
- Hydrography blue means water: data blocks, links, ports, the selection ring and the single primary action.
- Ownership reads as two basins, Yours and Public; tags (official ones from the platform's namespace first) narrow either.
- Run status reads by line form as well as colour: solid done, dashed waiting, doubled running.
- One monospace voice (IBM Plex Mono, tabular) for every id, version, count and log line.
- Light theme only in the shipped build.

## Colors

A map palette: slate boundary ink on cool paper, one saturated blue for water, three muted survey tints, and status colours dark enough to read as text.

### Primary
- **Hydrography Blue** (hydrography-blue): data pills, every link and port ring, the focus outline of fields and chips, the selected step's stroke, links in text, and the one filled button per surface (Run…, Start, Publish in its dialog, Upload…).
- **Deep Channel** (hydrography-deep): the stroke around data pills and their ports, so the pill holds its edge on the grid.
- **Lit Channel** (current-tab): the 3px underline under the current view in the header; lighter than Hydrography Blue so it reads on slate.

### Secondary
- **Title-Block Slate** (slate): the header, the pressed segment (Tools|Data), the checked source chip, the Runs log panel. Slate is the system's "on" state for controls that are not actions.
- **Slate Ink / Slate Muted / Slate Line** (slate-ink, slate-muted, slate-line): text, secondary text (ids, quota figures, inactive views) and outlined-button borders on the slate header.

### Tertiary
- **Basin Sage** (basin-sage): the basin summaries and every step's title strip; also the current draft in the pipeline menu, and the pressed step in the Runs list.
- **Basin Heather** (basin-heather): kept in the palette; the config outline no longer uses it (it was the second-level card).
- **Basin Sand** (basin-sand): kept in the palette; nothing uses it since the Connections graph was removed.

No tint stands for a namespace: who owns an entry is the basin it sits in (Yours or Public) and its id.

### Neutral
- **Map Paper** (map-paper): page ground.
- **Panel** (panel): library and inspector columns.
- **Sheet** (sheet): buttons, inputs, basins, tool blocks, dialogs.
- **Field** (field): the canvas ground under its grid, and hover fill on list rows and menu items.
- **Survey Grid** (grid): the 32px canvas grid lines.
- **Ink / Muted** (ink, muted): body text; secondary text, port labels and hints.
- **Line / Control Line / Rule** (line, control-line, rule): panel dividers and quiet borders; button and input borders; the 1.5px boundary ink on basins and tool blocks, and hover borders.

### Status
- **Done** (ok): successful runs and steps; a port that accepts the wire being dragged.
- **Running** (run): running, accepted and waiting steps and runs; the paused-at-quota notice.
- **Problem** (danger): failures, field problems, a block whose tool or data is missing, destructive buttons.
- **Skipped** (skip): skipped and pending text in the Runs list.

### Named Rules
**The Water Rule.** Hydrography Blue is water and the one action. It never decorates; a blue thing either carries data or is the primary button. A config is settings, not water: it is a sheet with its top-right corner folded, in survey ink (Sheet fill, Rule stroke, Ink title), so its shape alone tells it from a data pill; the dashed link it feeds an input along stays blue like every link. Each kind of block has its own outline: a tool is a squared box, data a round pill, a config a folded sheet, a slot a dashed box.

**The Name Leads Rule.** A tint is a cue, never the only signal. A basin prints its name (Yours, Public); a step prints its tool's id; an official tag chip is bold and outlined, and its tooltip says so.

## Typography

**Body Font:** Public Sans (self-hosted variable 100–900, with system-ui, sans-serif)
**Mono Font:** IBM Plex Mono 400 (self-hosted, with ui-monospace, Menlo, monospace)

**Character:** Public Sans is the plain, civic sans of government maps; Plex Mono is the survey annotation, used for addresses and figures only.

### Hierarchy
- **Headline** (700, 15px, 1.45): panel headings (Pipeline, Runs, Data, dialog titles).
- **Title** (600, 13px): basin names, step titles on the canvas, h4 sub-heads (Before publishing, Log · step).
- **Body** (400, 14px, 1.45): everything else on the page, including form fields.
- **Label** (400, 12px): hints, quota, chips, small buttons, "on canvas ×N" (11px, 600, blue).
- **Canvas label** (11px): port labels and the step's corner status or problem count; data pill titles are 12px 600 white.
- **Id** (Plex Mono 400, 12px, tabular): every id@version, count, size, timestamp and log line. Smaller steps exist only where space forces them (11px for result keys, 10px for the id under a data pill title).

### Named Rules
**The Address Rule.** Every `namespace/name@version`, count and number is set in IBM Plex Mono with tabular figures. Prose never is.

## Layout

A fixed application frame: the 52px slate header, then one grid whose columns swap per view. Build and Runs use 300px library | flexible canvas | 380px inspector; the inspector widens to 460px while a step is open in Build. Data is a single column holding a 320–440px list beside a detail pane capped at 960px. Panels pad 14px 16px with 72px at the bottom to clear the message bar, which floats centred 16px from the bottom at up to 720px wide.

Spacing runs on small steps (4, 6, 8, 10, 14, 16, 24px); 10px separates library blocks and fields. The canvas grid is 32px. Below 900px the columns stack into one (rows at least 300px tall) and the header wraps with 8px 12px padding.

The canvas fits the whole pipeline (every step and data block, 32px padding) when a draft opens, after Arrange, when a run opens, and whenever the canvas resizes, until the reader pans or zooms. The fitted view is centred across and starts from the top; its zoom is never above 1 and never below 0.85, where port labels and statuses stop being readable, so a pipeline wider than that is shown from its start rather than shrunk. Arrange lays steps in depth columns 300px apart (40px between steps in a column, 40px from the top left) and wraps the columns that do not fit the canvas width at 0.85 onto bands below, left to right again, with 60px between bands.

## Elevation & Depth

Flat at rest. Structure comes from 1px dividers and 1.5px slate boundary ink, not from shadows. Soft slate-tinted shadows appear only on things that float over the page: the pipeline menu popover, the message bar and dialogs (with a slate scrim).

### Shadow Vocabulary
- **Message** (`box-shadow: 0 4px 12px rgb(34 50 58 / .12)`): the floating message bar.
- **Popover** (`box-shadow: 0 8px 24px rgb(34 50 58 / .18)`): the pipeline menu.
- **Dialog** (`box-shadow: 0 16px 40px rgb(34 50 58 / .25)`, backdrop `rgb(34 50 58 / .35)`): modal dialogs.

### Named Rules
**The Floating-Only Rule.** Only surfaces that float above the frame cast a shadow. Panels, basins, blocks and buttons stay flat.

## Shapes

Gently squared map geometry. Buttons and tool blocks take a 6px radius, inputs 5px, basins, menu items and the message bar 4px, dialogs 8px. Source chips are fully round; data pills (water) are round-ended at a 22px radius, the softest corner on the canvas. Boundaries are drawn, not filled: basins and tool blocks carry 1.5px slate ink; entries inside a basin are divided by a faint dashed rule. The basin disclosure marker is a drawn chevron (a rotated 1.5px corner), and the header chevron is an inline SVG stroke.

## Components

### Header
Slate title block, 52px, 14px gaps. Left to right: the brand, the pipeline menu button (draft name in 600 plus its id@version in Slate Muted mono, chevron), the Build / Runs / Data views, a spacer, the storage quota bar, Publish (outlined in Slate Line) and Run… (Hydrography Blue fill).
- **Views:** text tabs flush to the header's height; inactive Slate Muted, hover Slate Ink, current white 600 with a 3px Lit Channel underline. Runs carries a mono count.
- **Quota bar:** 110×8px, 2px radius, Slate Line border on a darker slate track; fill sage green, turning coral at the quota. Label and figures 12px Slate Muted, figures mono.

### Buttons
- **Default:** Sheet fill, 1px Control Line border, 6px radius, 5px 12px; hover darkens the border to Rule. Disabled at 50% opacity.
- **Primary:** Hydrography Blue fill and border, white 600 text. One per surface.
- **Danger:** Problem-red text and border on Sheet.
- **Small:** 1px 8px, 12px text, for Refresh, Arrange and in-heading toggles.

### Segment (Tools | Data | Configs)
Equal parts in a 1px Control Line frame, 6px radius (the library's three tabs; a config panel's Form | JSON / YAML). Off: Sheet with Muted 600 text; on: Slate fill, white text. Each carries a mono count at 80% opacity.

### Library Basins
A namespace is a bordered basin: 1.5px Rule border, 4px radius, Sheet body. Its summary row (13px 600, 7px 10px) is filled with the namespace's basin tint and holds a drawn chevron, the name, and a mono count at the right. Entries below are separated by a dashed rule: the title in 500, the id@version beneath in 12px Muted mono, truncated. A tool already on the canvas shows "on canvas ×N" in 11px blue 600 at the right; it selects those steps. A "Only what fits" checkbox narrows the list to entries that fit the selected step.

### Inspector Source Chips
Each input chooses its source with a row of pill chips, lowercase as the code labels them, in one fixed order in every row so a choice sits in the same place each time: default (or "not set" when the input is required), value, data, linked, ask when running. A port shows only the chips it can take, keeping that order: 999px radius, 1px Line border, 2px 10px, 12px. Checked: Slate fill, white 600. A visually hidden radio sits underneath, so the row is one tab stop with arrow keys; focus draws the blue 2px outline around the chip.

### Id Field
An id is shown and edited as a namespace picker (mono) and a typed name joined by a Muted slash. When the namespace is fixed, the picker drops its chrome and reads as plain mono text.

### Inputs / Fields
Sheet fill, 1px Control Line border, 5px radius, 5px 8px. Focus is the global 2px Hydrography Blue outline at 2px offset. Field titles are 600; a field's problem is Problem-red text right under it, and "required" marks an unset required input.

### Canvas: Tool Blocks
White 240px boxes with 1.5px Rule ink and a 6px radius. A 28px title strip wears the namespace's basin tint; the step's short name (the tool's name after the namespace slash, up to 36 characters) sits in it at 13px 600, trimmed to fit, with the status word (Muted 11px) or the problem count (Problem-red 11px 600) in the right corner. Input ports sit on the left edge, output ports on the right: small Panel circles with a 1.5px blue ring and 11px Muted labels. While wiring, a port that fits turns green and one that does not fades to 35%.
- **Selected:** blue stroke, 2.5px. **Keyboard focus:** Slate 3.5px solid stroke (dashed already means pending).
- **Missing tool:** dashed Problem-red stroke.

### Canvas: Run Status by Line Form
- **Done:** solid green stroke, 2.5px.
- **Waiting (pending):** dashed amber stroke, 2.5px (6 4).
- **Running:** amber 1.5px stroke doubled by an inner ring inset 4px (3px radius).
- **Failed:** solid red, 2.5px. **Skipped:** dashed grey (4 3).

### Canvas: Data Pills and Links
Data blocks are 240×58px Hydrography Blue pills (22px radius) with a Deep Channel stroke: the title in white 12px 600 on up to two lines, the id@version beneath in 10px pale-blue mono, an output port in white. Selected or focused: a 3px solid Slate stroke (dashed means missing). Missing data greys the pill with a dashed red stroke. A config block is the same 240×58px as a Sheet-filled sheet with a 4px corner radius and its top-right 12px folded (the fold filled Field, stroked Rule).
- **Step links:** solid blue 2px curves, output right to input left.
- **Data links:** the same curve dashed (7 5): water flowing in.
- **Return paths:** a link whose target starts below its source's bottom and isn't to its right (a band wrapped by Arrange) is drawn orthogonal instead. It leaves the output 28px to the right (RETURN), drops to the middle of the band gap (30px above the target's top, and at least 12px below the source), runs left along the gap, then drops 28px left of the input and enters it, with 12px rounded corners. Data links follow the same rule, still dashed; every other link is an S-curve. The canvas fit includes RETURN on both sides, so the loops stay on the canvas.
- **Selected link:** Rule, 3.5px. A 12px transparent hit path makes links easy to click.

### Runs Log Panel
The Runs view keeps the canvas and swaps the side columns: the left lists runs (id@version in mono 600, coloured by status, with status and time beneath); the right shows the open run's steps as a list coloured by status. A step toggles its log; the pressed step takes a Basin Sage fill. The log is a Slate block, 6px radius, 8px 10px, Slate Ink 12px/1.45 mono, wrapping, max 320px tall and following new lines while the reader is at the bottom.

### Navigation Menu (pipeline menu)
A 320px popover under the header: Sheet, 1px Rule border, 6px radius, the popover shadow. Rows are borderless buttons, 7px 10px, Field on hover; the current draft takes Basin Sage and 600. Drafts list name over mono id; groups split by 1px Line rules; the delete row is danger-red.

### Dialogs and Messages
Dialogs: Sheet, 1px Rule border, 8px radius, at least 380px, actions right-aligned (Cancel, then the primary). The message bar floats at the bottom centre, click to dismiss; errors take a Problem-red border and text. A paused-at-quota notice is an amber-bordered pale-amber box.

## Do's and Don'ts

### Do:
- **Do** keep Hydrography Blue for water (data pills, links, ports) and the single primary action per surface.
- **Do** let ownership read from the basin an entry sits in (Yours or Public) and its id, never from a colour.
- **Do** show run status by line form as well as colour: solid done, dashed waiting, doubled running.
- **Do** set every id@version, count, size and log line in IBM Plex Mono with tabular figures.
- **Do** draw data links dashed and step links solid, in the same blue.
- **Do** use Slate as the "on" state for segments and source chips, keeping blue for actions.
- **Do** say what is wrong at the place it is wrong: the problem count on the block, the problem text under the field.
- **Do** act at once on a canvas edit or a draft delete and offer Undo in the message bar (Ctrl+Z on the Build view, Undo / Redo beside Fit); keep confirm() for deletes the server can't take back (jobs, outputs, data).

### Don't:
- **Don't** cast shadows from panels, basins, blocks or buttons; only floating surfaces get one.
- **Don't** colour entries or steps by namespace.
- **Don't** add a second filled blue button to a surface.
- **Don't** signal status by colour alone on the canvas.
- **Don't** set prose, headings or labels in the monospace face.
