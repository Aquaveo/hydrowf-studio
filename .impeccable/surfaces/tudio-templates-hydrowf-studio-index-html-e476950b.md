---
version: 1
slug: "tudio-templates-hydrowf-studio-index-html-e476950b"
primary_target: "tethysapp/hydrowf_studio/templates/hydrowf_studio/index.html"
related_targets: ["frontend/src/main.js","tethysapp/hydrowf_studio/public/css/studio.css"]
---

## Direction contract

THESIS: Tools and data live in coded basins, and data runs downstream into the steps as blue water. Refuses the category default of a flat node palette beside side tabs that switch on their own.

OWN-WORLD: USGS HUC map. Slate header #22323a on paper #f3f5f2. Each namespace is a bordered basin with its own tint (#d7e6e1, #e4e0ee, #e8e2d2), and the name always leads the tint. Tool blocks are white boxes with 1.5px slate ink and a tinted title strip. Data blocks are hydrography-blue (#1f6fb2) pills. Data links are dashed blue and step links solid blue. Status reads by line form: solid done, dashed waiting, doubled running. Every id@version uses one tabular monospace voice.

STORY: A hydrologist finds a tool or dataset by name in a basin, drops it on the canvas, wires data into a tool input, fixes the problems shown on the block, then runs it and follows each step's log live in Runs.

FIRST VIEWPORT: 52px header: the pipeline menu (name plus id@version), Build/Runs/Data, the storage quota bar, Publish, and Run… as the primary action at top right. Below it a 300px library (Tools|Data segment, search, "fits" filter, basins with "on canvas ×N"), the grid canvas, and a 380px inspector with source chips (Linked/Data/Ask at run) and the id shown as a namespace prefix plus a name.

FORM: Watershed Atlas, position 1 (assigned); seed:3f0a5000b894789d

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
