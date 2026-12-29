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
| 3 | **Tool**: the author pushes an image that carries its contract in a label; the dialog reads it, pins the digest and publishes; a Library Tools tab and pane (§6) | proposed 2026-12-28 |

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
  follows, how many versions. Mine are the ones in the user's namespaces; Public is the rest, and always the
  platform's (`hydrowf`) entries, so a tool-author finds them in both.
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

## 6. Tools (stage 3)

Status: proposed 2026-12-28. Chosen over a studio-side image build (needs a build service, an image registry and
sandboxing) and over scripts on a stock image (limited to the base image's packages; scripts live in images).

### 6.1 The idea

A tool's **contract** (command, args, inputs, outputs, resources) is what the runtime and the studio use; the image
itself never describes itself to the platform. So the author puts the contract **in the image**, as a label, and
the studio reads it when the tool is added. The contract and the code are built, pushed and versioned together.
The label is optional: for an image without one, the author fills in the same contract in a form (§6.5).

Who: publishing a tool needs the `tool-authors` group (registry `publish_problem`): a tool runs code on the cluster
with the cluster's credentials. The studio offers **Tool** only when the login's namespaces hint includes the
platform's (`tokens.namespaces` adds `hydrowf` exactly for tool-authors); the registry still decides.

### 6.2 The label

`org.hydrowf.tool` on the image config: a JSON object holding the `Tool` entry's fields **except** `kind`, `id`,
`version`, `image` and `visibility`. Those come from the studio:

| Field | From | Why |
|---|---|---|
| `image` | the studio: `<repo>@sha256:<digest>` it resolved | an image can't hold its own digest (the digest hashes the image, label included) |
| namespace | the dialog (the user's namespaces) | who publishes, not what the code is |
| name | the dialog, default the repository's last part | a default, not authority |
| version | the dialog, default `org.opencontainers.image.version` when it is a version | the same |
| `title`, `description` | the label, editable in the dialog | |
| the rest | the label | how this code runs |

JSON, not YAML: a label is one string, and JSON survives build-arg quoting (checked: a contract with quotes and
backslashes round-trips through `docker build --build-arg` and `LABEL`). The author's build:

```dockerfile
ARG HYDROWF_TOOL
LABEL org.hydrowf.tool=$HYDROWF_TOOL
```
```sh
docker build --build-arg HYDROWF_TOOL="$(cat tool.json)" -t ghcr.io/alice/clip-basin:1.0.0 .
```

Generic: the label names datatypes and schemas by registry id; no model knowledge anywhere.

### 6.3 Reading an image (hydrowf-py)

`hydrowf.images.read(ref) -> (image, config)` in hydrowf-py, on the standard library's `http.client` over a socket
it connects itself (to the address it checked; TLS verified against `requests`' CA bundle; a watchdog bounds each
request), so the studio's server and later the CLI share it. The OCI distribution API, as the prototype ran it from the portal container
against ghcr.io and Docker Hub (2026-12-28):

1. Split `ref`: a first part with `.` or `:` is the host, else Docker Hub (`registry-1.docker.io`, `library/` for
   one-part names); then `@digest`, `:tag` or `latest`.
2. `GET /v2/<repo>/manifests/<ref>` with the four manifest media types in `Accept`. A 401 names a token service in
   `WWW-Authenticate: Bearer realm=…,service=…,scope=…`; get an anonymous pull token there and retry. Public
   images on ghcr and Docker Hub need no credentials.
3. A multi-arch **index**: take its `linux/amd64` manifest (what the cluster runs) and fetch it.
4. The digest to pin is `sha256` of that platform manifest's bytes. Given an index digest, the pin is its amd64
   child (seen with `awiciroh/ciroh-ngen-image`): the entry names the image that runs, and the dialog shows it.
5. `GET /v2/<repo>/blobs/<config digest>`; it returns `config.Labels`, `Entrypoint`, `Cmd` and `WorkingDir`. The token goes
   as an unredirected header: blob redirects go to CDNs.

The studio's route `GET api/images/?ref=<ref>` calls it and answers `{image, contract, version, title, entrypoint,
cmd, workdir}`. `contract` is null when the image has no label: the form then starts empty, and the last three are
hints.

### 6.4 Guarding the reader

The portal fetches URLs from a host the user typed (and a token realm that host names), so:

- `https` only, every hop: the manifest, the token realm, blob redirects.
- Every hostname resolves to public addresses only: loopback, private, link-local and reserved addresses are refused
  (no reaching the registry on `127.0.0.1:8002`, Keycloak or a cloud metadata address).
- Caps: manifest and config 4 MB each, 20 s per request, at most 5 redirects.
- Only tool-authors may call the route (the token's groups; the same hint, enforced here because the route makes
  outbound requests on the user's behalf).
- Nothing is pulled or run: only JSON is read.
- Dev only: the studio's `images_dev_registry` app setting (`<host:port>`, passed as `dev_registry=`) names one registry exempt from the https and public-address
  rules (kind's local registry, `localhost:5001`). Unset by default and in every deployed portal; it widens the
  guard for that one host:port only.

### 6.5 The dialog

The contract is always entered in a **form**. The label only fills it in. An image without a label gets the same
form, empty, so the author fills it in field by field. The JSON / YAML text is the form's second view (as a config's
form and text are): paste a contract there, or copy one out.

```
┌ Add to the library ───────────────────────────────────────────┐
│ [ Data | Config | Tool ]                                      │
├ Image ────────────────────────────────────────────────────────┤
│ image * [ghcr.io/alice/clip-basin:1.0.0]   [Read]             │
│ pinned: ghcr.io/alice/clip-basin@sha256:ab12…                 │
│ ⓘ No org.hydrowf.tool label: describe how the tool runs below │
├ How it runs ─────────────────────────── [Form | JSON / YAML] ─┤
│ command  [            ]  empty: the image's (["/app/run"])    │
│ args     [--in {gpkg} --basin {basin_id} --out out.gpkg]      │
│          insert: {gpkg} {basin_id} {workdir} {cpu} {run}      │
├ Inputs ───────────────────────────────────────────────────────┤
│ name      type        carries / takes                optional │
│ gpkg      file      ▾ [hydrowf/hydrofabric-gpkg ▾]   ☐    ✕   │
│ basin_id  string    ▾ default [      ]  ☐ list       ☐    ✕   │
│ [+ input]                                                     │
├ Outputs ──────────────────────────────────────────────────────┤
│ clipped   file      ▾ [hydrowf/hydrofabric-gpkg ▾] path *[out.gpkg] ✕ │
│ [+ output]                                                    │
├ Resources ────────────────────────────────────────────────────┤
│ cpu [1]  ram MB [1024]  ☐ reads the internet  ☐ same inputs → │
│ same outputs   runs on ☑ argo ☑ hpc                           │
├ About it ─────────────────────────────────────────────────────┤
│ id * · version * · title * · description · tags · visibility  │
└──────────────────────────────── [Copy as label] [Cancel] [Publish] ┘
```

- **Read** pins the image. With a label, it fills the form and the about fields' defaults. Without one, the form
  starts empty and a note says so. Either way the image's `Entrypoint` / `Cmd` show as the hint for an empty
  `command`, because an empty command runs the image's own.
- **A port row**: name and type, then the fields that type takes. File, directory and dataset ports take a datatype
  picked from the registry's datatypes (or several output formats). Config ports take schema versions picked from
  the registry, plus a file format. Enum ports take symbols. Scalars take a default and *list*. File and directory
  outputs also need a path (inputs default to `inputs/<name>`). Changing the type drops the fields the new type
  doesn't take. Each row's description sits behind a disclosure (a port has no title).
- **args**: words split at spaces and line breaks, `"a word with spaces"` in quotes; the insert chips add `{name}` for
  each input and the runtime names. An output is never a placeholder: the tool writes it to its `path`.
- **What the form doesn't show** (`env`, `files`, `workdir`, a port's `pattern`, args that depend on an input
  (`{when, args}`)): edited in the JSON / YAML view. The form says "*n* more settings in the JSON / YAML view" when
  any are set, as a config's form does for the properties it can't draw.
- **Problems as you type** (shown at the field; the registry still decides): a name that isn't `a-z0-9_` or is used
  twice, a reserved input name, a file or directory output without a path, a file or directory port without a
  datatype, `{x}` in args naming no input. A label holding something the form can't take (a non-object, an unknown
  key) opens the JSON / YAML view with the problem shown.
- **Copy as label** copies the contract as the one-line JSON for `LABEL org.hydrowf.tool`. The author who filled the
  form for an unlabelled image can stamp the next build with it, and that build's Read then fills the form.
- **Publish** sends `{kind: "tool", image: <pinned>, ...contract, id, version, title, …}` to `POST entries/`. The
  registry validates it with hydrowf-core's `Tool` (reserved input names, output paths, datatypes, schemas: checked
  in the prototype) and checks tool-authors and the namespace; its refusal shows in the dialog.
- Changing the image after **Read** clears the pin, not the form: Publish needs a fresh Read, and the contract typed
  so far stays.

### 6.6 The Library: Tools

- **Data | Configs | Tools**. One row per tool id: newest version's title, id, its inputs → outputs, how many versions.
- A tool's pane: about it; **Versions** (the user's own with **Withdraw**, as configs: refused while a pipeline that
  nobody withdrew uses it); the picked version's **image** (digest), **inputs** and **outputs** (name, type,
  datatype or schemas, optional/default), resources (cpu, ram, network, runs on); **Use in the pipeline** (Build,
  placed as Build's library places a tool).
- **+ Add a tool…** on the Tools tab and in Build's Tools tab, for tool-authors only.

### 6.7 Edge cases

| Case | What happens |
|---|---|
| A private image (401 even with an anonymous token) | "The image is private or doesn't exist": private images are deferred |
| No `linux/amd64` in an index | Refused: the cluster can't run it |
| The label isn't JSON, or not an object | The JSON / YAML view opens with the problem; the author fixes it there or clears it and uses the form |
| No label | The form starts empty, with the image's entrypoint as the hint for `command` |
| The label names `id`, `image`, `kind`, `version` or `visibility` | Ignored, with a note: the studio sets them |
| A host that resolves to a private address, or plain http | Refused before any request is sent |
| Docker Hub's anonymous rate limit (manifest GETs count) | Its refusal shows; one Read is one or two manifest GETs |
| An id and version already taken | The registry's refusal says so |
| A tag moved after Read | The entry keeps the digest Read pinned |
| An image only loaded into a node (`kind load`, `localhost/...`), in no registry | Nothing to read: push it to a registry (in dev, the local one) |
| The tool's model fails but the container exits 0 | The platform can't tell: the step shows green with empty outputs (seen 2026-12-28: Noah-OWP's Fortran `stop` after a fatal error). The author guide asks images to exit non-zero when they wrote nothing |
| An older version of a tool is flawed | Withdraw it; versions never change, so the fix is a new version |

### 6.8 Steps

1. hydrowf-py `images.read` with the guard (§6.3, §6.4), its unit tests on a fake HTTP layer.
2. Studio route `api/images/`; the dialog's Tool source: Read, the JSON / YAML view and Publish (§6.5).
3. The contract form: port rows with the registry pickers, args chips, resources, problems as you type, Copy as
   label. Pure (node-tested): contract ↔ form rows, type changes, the typed problems.
4. Library Tools tab and pane (§6.6).
5. Later: `hydrowf tool check tool.yaml` (validate a contract and print the label JSON before building); private
   images (pull credentials for the portal and the cluster, per namespace); the tools repo stamping the label on
   its own images from `entries.yaml`; an image-author guide (exit non-zero when no outputs were written; record
   what the image was built from, e.g. a versions file and `org.opencontainers.image.description`, since a
   contract can't say which model versions its inputs need).

### 6.9 Tests

- hydrowf-py (pytest, fake transport): a tag on a single manifest; an index picking amd64; the 401 → token → retry
  dance; no amd64; a private image; http and private addresses refused (including a realm or redirect pointing at
  one); size caps; labels missing or not JSON.
- Studio: the route refuses non-tool-authors; pure (node) the tool entry body (pin, contract, about fields; the
  ignored keys); contract → form rows → contract round-trips (keeping what the form doesn't show); a type change
  drops the old type's fields; each typed problem; Copy as label gives JSON that reads back as the same contract.
- Browser: add a tool from a labelled image; from an unlabelled image through the form; from a pasted contract; a
  refused contract.
- Live check, no outward step: a local registry (`registry:2` joined to kind's network, kind's local-registry
  setup, so the portal and the cluster pull the same `localhost:5001/...@sha256:` reference) with
  `images_dev_registry` set. Core's `Tool.image` pattern refuses a `host:port` image today: widen it, or serve
  the registry on port 80, before this check. Test image: `ngen-owp-only` (NOAA-OWP ngen, no routing), which already carries
  the label and ran in a pipeline on 2026-12-28 as `hydrowf/ngen-run-owp` (published then by hand, from its label).
