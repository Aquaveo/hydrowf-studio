# Draft runs: running a pipeline before publishing it

Status: approved 2026-12-29 (decisions in §10). Repos: hydrowf-core, hydrowf-ogc, hydrowf-py, studio. hydrowf-registry: no change.

## 1. Problem

Run… on a draft is refused until it is published (studio `main.js:1285` on main: "give the pipeline an id and
publish it before running it"), and Publish stores a registry version at once (`main.js:1236`). Registry versions
are permanent: `id@version` is immutable (core `EntryBase.version`, `entries.py:116`; registry `store.py:19`), a
withdrawn version is never reused, and a shape change after publishing needs a new version (`main.js:1288-1291`).
So every experiment burns an `id@version` for good, and after a publish the user waits up to a minute or more for
/ogc to offer it (`untilRunnable`, `main.js:1260`). Two UX reviews named this the top issue.

## 2. Goals and non-goals

Goals:

- Run the pipeline on the canvas as it is, from the studio, without a registry version.
- The same checks as a published pipeline: hydrowf-core's model and `check_pipeline` against what the user may use.
- The same identity, quota, retention and visibility as any run: the user's own job.
- A finished draft run says exactly what ran, and can become a published version unchanged ("publish what ran").

Non-goals:

- Sharing a draft or a draft run with a group, or making it public.
- Drafts stored on the server (the studio keeps drafts in the browser, as today).
- New tools or images in a draft: a draft only wires published tools.
- OGC API Processes Part 2 (deploy) or Part 3 (ad-hoc workflows): their bodies don't fit ours; a plain route does.
- The Publish confirm dialog (separate work).

## 3. What exists today

- A run is `POST /ogc/processes/{id}/execution` (`hydrowf-ogc app.py:625`). The manager finds the process in the
  caller's registry snapshot (`manager.py:410`): public entries plus the caller's own, never someone else's private
  one (`registry.py:99-121`). A pipeline is offered only when `check_pipeline` passes on that snapshot
  (`registry.py:124`, core `validate.py:178`). Execute checks quota, renders, submits (`manager.py:420-452`).
- `render()` labels the workflow with the pipeline's id and version (`argo.py:1148-1149`, reserved at
  `argo.py:199`), records inputs, configs, formats and memo keys in annotations (`argo.py:1150-1158`; Argo allows
  256 KiB for all annotations, `argo.py:92`), and sets the retention TTL (`argo.py:1171`).
- After the run, /ogc looks the pipeline up again by those labels (`pipeline_entries`, `manager.py:1424`) for: the
  step list (`get_job_steps`, `manager.py:705`), STAC Items of outputs (`output_data`, `manager.py:1447`), and
  whether a published output may carry its memo key (`_memo_key`, `manager.py:1011`).
- A published kept output records `produced_by.pipeline` as an `EntryRef` (core `entries.py:403-416`, filled by
  `_producer`, `manager.py:989`).
- Memo keys hash tools, inputs and formats, not the pipeline id (`step_keys`, `argo.py:865`).
- Core's `SemVer` is `^\d+\.\d+\.\d+$` (`entries.py:84`): no pre-release suffix.

## 4. Options

### (a) /ogc runs an inline pipeline body (recommended)

The studio sends the pipeline JSON (what Publish would send) to a new /ogc route. /ogc validates it as a core
`Pipeline`, runs `check_pipeline` on the caller's snapshot, renders and submits it as the caller. Nothing is stored
in the registry. The workflow carries the body and a content hash in annotations; the run's record is that body.

- For: no registry change; no wait for the registry snapshot; checks are the very ones /ogc already runs before
  offering a pipeline; the body lives and dies with the job, so retention, quota and deletion need nothing new.
- Against: a draft run's record lives only as long as the job (30 days by default), unless its pipeline is
  published; the annotation budget caps the body size; publishing an output of a draft run needs a rule (§5.5).

### (b) A "draft" version kind in the registry

A registry row with an expiry, owner-only, left out of listings, numbered apart from releases (`draft.N`).

- For: a run still records `id@<something>`; `pipeline_entries` keeps working by lookup.
- Against: `EntryRef` and `SemVer` can't name `draft.N`, so core's refs, process ids, labels and the registry's
  version column all change; the registry gets an expiry job it has no place for; drafts must be kept out of
  every listing, reference check and the `<ns>:<name>` latest alias; the snapshot TTL delay stays; the expiry must
  outlast every job that ran the draft, a cross-service coupling; it stores every experiment the user makes.

### (c) Owner-only pre-release versions (`0.1.0-draft.N`)

- Against: core's `SemVer` refuses them (`entries.py:84`), as does `CONFIG_REF` (`entries.py:101`); `semver()`
  would raise on them (`entries.py:1384`); they are still permanent registry rows that crowd the Library's
  versions and the latest alias. It moves the problem; it doesn't remove it.

## 5. The design (option a)

### 5.1 What a draft run records

- **Run hash**: sha256 of the canonical JSON (sorted keys, no spaces) of the pipeline's `inputs`, `outputs` and
  `steps` as core dumps them. Left out: id, version, title, description, tags, owner, visibility, and `labels`
  (display only: "no run or memo key reads it", `entries.py:1400-1403`). Equal hashes mean the same run, whatever
  the pipeline is called. Computed only in Python (core); the studio never computes it.
- Annotations: `hydrowf/draft` (the hash) and `hydrowf/draft-body` (the pipeline as checked, canonical JSON), next
  to the existing inputs, configs, formats and memo keys. Tools are pinned by `id@version` in the body, so what
  ran is as exact as a published run's.
- Labels: `hydrowf/namespace` and `hydrowf/pipeline` from the body's id (the job list needs them, `argo_runtime.py
  :117-128`), `hydrowf/draft` = the hash's first 12 characters, and **no** `hydrowf/version`. No version means no
  registry lookup ever resolves a draft run to a published pipeline that happens to share its id.
- Body cap: 64 KiB of canonical JSON (the inputs record has 64 KiB, `argo.py:93`, of the 256 KiB budget). Larger:
  refused, "publish it to run it". Pipelines are a few KB.

### 5.2 hydrowf-core

- `run_hash(pipeline) -> str` beside `Pipeline`.
- `render(..., draft: bool = False)`: with `draft`, the labels and annotations of 5.1 instead of `hydrowf/version`;
  `hydrowf/draft` joins `RESERVED_LABELS`; the body cap is a `BadInputs`.
- `RunStatus.draft: Pipeline | None` and `RunStatus.draft_hash: str` read from the annotations
  (`argo_runtime.py`); a body that no longer validates reads as None, logged, as other odd annotations are.
- No change to `Pipeline`, `EntryRef`, `SemVer`, `Visibility`, `ProducedBy` or the registry checks.

### 5.3 hydrowf-ogc

Two routes beside `/jobs/{id}/publish` (not pygeoapi's), a bearer token required, the body under `MAX_BODY`:

```
POST /drafts            {"pipeline": {...}}                     -> 200 the process description
POST /drafts/execution  {"pipeline": {...}, "inputs": {...},     -> 201 statusInfo, Location /jobs/{id}
                         "keep": [...], "memo": true}
```

Both: validate the body as a `Pipeline` (422 with the first problem's path, as `_checked` does); set `owner` to the
caller and `visibility` to owner (a client's values are ignored); take `registry.snapshot(caller.identity())`; 422
listing every `check_pipeline` problem; 422 for `UnsupportedForOgc`. A tool, data source or config the caller
can't see, or one withdrawn, is "not a registered tool", exactly as for a pipeline published owner-only. Then
`PipelineProcessor.from_entries(f"{ogc_id(id)}@draft", ...)`: `/drafts` answers its description (the studio's
Run dialog needs it, as for a published process), `/drafts/execution` goes through `_execute_handler_async` with
`render(draft=True)`: quota (`usage.room`), data-source and input checks, `keep`, memo reuse, the owner label and
retention, unchanged. Without a registry (resources mode) both answer 404, "draft runs need the registry".

Reading a draft run:

- `pipeline_entries(run)`: for a draft run, `(run.draft, snapshot.entries)` instead of a lookup. This one change
  serves the step list, output Items and `_memo_key`.
- `get_job_steps`: `"draft": {"hash", "pipeline"}` in place of `"pipeline": {id, version}`.
- `job_dict`: `process_id` is `<ns>:<name>@draft`, so a job list says which runs were drafts.

### 5.4 hydrowf-py and the studio

- hydrowf-py `OgcClient.describe_draft(pipeline)` and `execute_draft(pipeline, inputs, keep=())`: plain requests,
  no framework.
- Studio backend (`api.py`): `POST api/drafts` and `api/drafts/execution`, proxied as the user, as `run` is.
- Studio Run (`openRun`): a published version opened read-only, or a draft unchanged since it was published
  (`d.published` matches id, version and shape), runs by `id@version` as today. Anything else runs as a draft:
  the Run dialog is built from `/drafts`' description and submits to `/drafts/execution`. The "publish it before
  running it" refusal and the "publish a new version to run it" shape check go.
- A draft with no id: Run asks for an id first (decision 1); nothing is published.

### 5.5 Publish what ran

- Runs offers **Publish what ran** on a draft run: it opens the run's body as a new draft (named after it) and
  the usual Publish follows. The published version's run hash equals the run's.
- **Outputs of a draft run.** Publishing a kept output (or saving it as a config) needs `produced_by.pipeline`, an
  `EntryRef`. The publish body names `pipeline: {id, version}`, a pipeline the caller can see whose `run_hash`
  equals the run's; /ogc checks it and fills `produced_by` with it. Without one, 409: "publish the pipeline that
  made it first". So published data always names a permanent pipeline version, and a version is spent only when
  something worth keeping came out. The studio chains it: Publish… on such an output offers Publish what ran first.

### 5.6 What Runs shows for a draft run

- In the list: `alice/flow@draft` and a "draft" mark.
- The canvas: the run's own body (`answer.draft.pipeline`), not the registry's and not the current draft; statuses
  as today. `runDraft` (`main.js:172`) reads the body instead of `state.pipelineVersions`.
- The head: "draft run · hash 3f9a12c0b4e1" and the actions **Run again…**, **Open as a draft**, **Publish what
  ran**. Run again (`main.js:1635`) sends the stored body to `/drafts/execution` with this run's inputs.

## 6. Security

- A draft can't add code: tools are published by tool-authors only (registry `publish_problem`) and pin their
  image; a draft only wires tools the caller can already see. Anyone may already publish a pipeline owner-only
  and run it, so draft runs widen nothing; they skip the stored row.
- The checks are core's: the `Pipeline` model (values through `published_value_problem`, patterns through
  `pattern_problem`, linear-time regexes) and `check_pipeline` on the caller's own snapshot, which never holds
  someone else's private entry (`registry.py:115-118`) or a withdrawn one. `render` and `check_inputs` still check
  every input, s3:// keys included.
- Who sees a draft run: its owner only (the owner label), as any job. Nobody else can run it: it has no process id.
- The body's id is display only; it claims no namespace and only labels the owner's own job.
- The annotations can be edited by whoever may edit workflows, as `hydrowf/reads` and `hydrowf/step-keys` can
  (`manager.py:1013-1015`); the draft body gets the same trust, no more.
- Cost: the same quota check before every run; the body cap; validation is bounded by core's step budget
  (`MAX_STEPS`). There is no per-user run-count limit today; this work adds one for every run, draft or
  published: at most 5 running jobs per user (/ogc config), a sixth refused with 429 and a plain message.

## 7. Edge cases

| Case | What happens |
|---|---|
| Draft edited while it runs | The run holds its own body; Runs draws that, not the edited draft |
| Run again a week later | The body is checked again against today's registry: a tool withdrawn since is refused, saying so |
| Same draft run twice | Same hash, same memo keys: memoizable steps are reused, as for published runs |
| Draft equal to a published version | Run by id@version when the studio's own record says so; otherwise a draft run (no server lookup) |
| A tool withdrawn while a draft runs | The run continues, as a published pipeline's does; a draft run never blocks a withdrawal (`store.py:263`) |
| Job dismissed or past its TTL | Body, record and outputs go with it, except outputs published as data (those name a published pipeline) |
| Kept output published from a draft run | Only through a published pipeline with the same hash (5.5) |
| Body over 64 KiB | 422: publish it to run it |
| A sixth run while 5 are running | 429 for any run, draft or published: "you have 5 runs going; wait for one to finish" |
| Someone else's private tool in the body | 422 "not a registered tool", the same answer as a missing one: nothing to probe |
| Garbage collection | None needed: nothing is stored outside the job |

## 8. Tests

- core: `run_hash` ignores id, version, title, labels and owner, changes with a step's source or a tool version;
  `render(draft=True)` sets the labels and annotations, never `hydrowf/version`, refuses the body over the cap;
  `hydrowf/draft` is reserved; `RunStatus` reads the body back, and None for a broken one.
- ogc: 401 without a token; 422 for a model problem, for every `check_pipeline` problem, for another user's
  private tool and for a withdrawn one; over quota refused; a draft run's steps, Items and job id come from its
  body even when the registry holds a pipeline with its id at some version; Run again re-checks; memo reuse across
  a draft run and a published run of the same tools; publish of a draft output: 409 without a pipeline, 409 with a
  pipeline of another hash, 201 with a matching one, `produced_by.pipeline` naming it; 404 in resources mode;
  the sixth running job of a user refused (draft and published), a finished job not counted.
- py: request shapes and error mapping of the two calls.
- studio, node: which path Run takes (read-only, published and unchanged, edited, never published, no id).
  Browser: run a never-published draft; edit it while it runs; Run again; Open as a draft; Publish what ran, then
  publish a kept output.

## 9. Steps

1. **hydrowf-core**: `run_hash`, `render(draft=True)`, `RunStatus.draft`/`draft_hash`, tests.
2. **hydrowf-ogc**: pin core; `POST /drafts` and `/drafts/execution`; `pipeline_entries`, `get_job_steps` and
   `job_dict` for draft runs; the per-user running-job limit (5, config) on every execution; publishing a draft
   run's output answers 409 for now; docs/ogc.md. Usable with curl.
3. **hydrowf-ogc**: publish and save-as-config of a draft run's output through a matching published pipeline.
4. **hydrowf-py**: `OgcClient.describe_draft`, `execute_draft`.
5. **studio**: the two proxies; Run on a draft through `/drafts`; Runs shows draft runs (mark, body canvas, Run
   again). The refusal at `main.js:1285` goes.
6. **studio**: Open as a draft, Publish what ran, and the kept-output chain of 5.5.
7. **hydrowf-deploy**: live check on the cluster (a never-published draft runs, its output published after
   Publish what ran).

## 10. Decisions (user, 2026-12-29)

1. A draft with no id: **Run asks for an id first** (nothing is published). No `untitled@0.0.0`.
2. Outputs of a draft run: **publish only through a matching published pipeline** (`produced_by.pipeline` stays an
   `EntryRef`; no core model change). "Publish what ran" does it in one step.
3. Body cap: **64 KiB** of canonical JSON; over it, 422 "publish it to run it".
4. **Add a per-user limit on running jobs: 5**, across draft and published runs, set in /ogc config (per deployment).
   A new run while 5 are running is refused with a plain message.
5. Runs view: **no hash-match lookup**; "Publish what ran" is enough.
