# The Library: adding and managing what you publish

Status: approved 2026-12-23 (Option 2, staged).

## 1. Summary

Users publish data today (the Data view's Upload), and soon configs and tools. Every registry entry shares the same
"about it" fields (`EntryBase`: id, version, title, description, tags, visibility); only where its content comes
from differs by kind. So the studio gets:

- **One "Add to the library" dialog.** A kind switch on top, the kind's **source** below it, then the shared
  **about it** fields. Only the kinds that work are offered.
- **A Library view** (the Data view, renamed) where you manage what you published: a tab per kind, a list and a
  detail pane, and **+ Add…** for the kind on show.
- **Build's library stays the palette** (pick things for the canvas), with a **+ Add…** shortcut for its tab.

Generic: the kinds are platform concepts; the schemas, datatypes and their versions come from the registry. No
model knowledge.

## 2. Stages

| Stage | What | Status |
|---|---|---|
| 1 | The shared dialog with **Data** (moved from Upload) and **Config** (a JSON/YAML file and the schema it follows). **+ Add…** in Build's library (Data and Configs tabs) and in the Data view | done |
| 2 | Data view → **Library**: tabs Data · Configs (later Tools, Pipelines); a config's detail pane (its versions, its settings, withdraw a version, use in the pipeline) | done (§3.1) |
| 3 | **Tool** as a source in the dialog and a tool detail pane. How a tool carries its image (a registry reference or a pushed image) is a platform decision first | later |

## 3. The dialog (stage 1)

```
┌ Add to the library ──────────────────────────────────┐
│ [ Data | Config ]                                    │
├ Source ─────────────────────── changes with the kind ┤
│ Data:   files · or a folder · type * · period        │
│ Config: file * (JSON or YAML) · follows * (a schema) │
├ About it ────────────────────── the same for each kind┤
│ id * · version * · title * · description · tags ·    │
│ visibility                                           │
├──────────────────────────────────────────────────────┤
│ the problem, or the registry's refusal               │
│                                 [Cancel] [Publish]   │
└──────────────────────────────────────────────────────┘
```

- The dialog is the old Upload dialog: its data source and the shared fields move into two fieldsets. The kind not
  chosen is a disabled fieldset, so its fields are neither shown nor sent.
- **Config:** the file is read as text and sent to `config-text/` (hydrowf-core reads JSON or YAML as a config
  upload), then published with `POST entries/` as `{kind: "config", type: {id, version}, value, …}`. The registry
  checks the value against the schema and its size (256 KB as JSON); its refusal shows in the dialog, which stays
  open. A file over 2 MB is refused before reading: no config that large fits.
- **follows:** every schema version the user can see, by id, newest version first.
- After a config is published the catalogue refreshes: it is under **Mine** in Build's Configs tab.
- Opening: **+ Add…** in the Data view opens it on Data; in Build's library it opens on the tab's kind and reads
  "+ Add data…" or "+ Add a config…" (hidden on Tools and Pipelines until they can be added).

### 3.1 The Library view (stage 2)

- The header's **Data** view is named **Library**: **Data | Configs** beside **Mine | Public**, **Refresh** and
  **+ Add…** (on the kind on show). The internal view name stays `data`.
- **Configs** lists one row per config id (`library.js` `shelf`): its newest version's title and id, the schema it
  follows, how many versions. Mine are the ones in the user's namespaces.
- A config's pane: about it; **Versions**, newest first, each pickable, the user's own with **Withdraw** (asked
  first: the version leaves listings and new references, pipelines and runs naming it keep it, its number is never
  reused); the picked version's **settings** as the config view's outline (read-only); **Use in the pipeline**
  (Build, the block placed as Build's library places it; a published pipeline refuses, saying why).
- Withdrawing is the registry's `DELETE /entries/{ns}/{name}/{version}`, through hydrowf-py's
  `RegistryClient.withdraw` and the studio's `DELETE api/entries/{namespace}/{name}/{version}`.

## 4. Edge cases

| Case | What happens |
|---|---|
| A file that isn't JSON or YAML | `config-text/` says why; the dialog stays open |
| A list or plain value, not an object | Refused before publishing: a config is an object |
| A value the schema refuses | The registry's problems show in the dialog |
| No schemas visible | Config can't be chosen: the dialog says there is no schema to follow |
| An id and version already taken | The registry's refusal says so |

## 5. Tests

- Pure (node): the schema choices (order, versions), the config entry body (type split from `id@version`, the
  shared fields as data's), the value check (an object).
- Browser: add a config from JSON and from YAML; a refused value; switching kinds keeps the shared fields; a data
  upload still works from the same dialog.
