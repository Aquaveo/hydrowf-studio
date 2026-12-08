# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Hydrologists: CIROH researchers and agency hydrologists who know NextGen and NGIAB but not Argo, Kubernetes or
code. They assemble a pipeline from published tools and data in a browser, run it on the cluster, follow it, and
keep and publish what it produced.

## Product Purpose

hydrowf studio is the browser editor for hydrowf: build a pipeline from registry tools and data, publish it to the
registry, run it on /ogc as the logged-in user, watch each step, and turn kept outputs into data of one's own.
Success is a hydrologist going from an empty draft to a finished run, and to a published output, without leaving
the page or reading the services' docs.

## Positioning

The studio edits the same pipeline the registry stores and /ogc runs: what it allows the registry accepts (its
checks are hydrowf-core's, in JavaScript), and a run is the real cluster job, not a preview. Tools and data are
registry entries with owners and namespaces, so a pipeline built here is shareable and repeatable by id and version.

## Operating Context

- A Tethys app inside the CIROH portal; Keycloak login; the page talks to the registry and /ogc through its own
  api/ routes as the user.
- Drafts live in the browser (localStorage), with export and import as JSON.
- Registry entries are `<namespace>/<name>@<version>`: the user's namespace is their username; their top-level
  groups are theirs too; `hydrowf/` is the platform's.
- Runs are Argo workflows; a job's steps are polled; kept outputs outlive the job until published or deleted;
  storage has a per-user quota and a job pauses at it.

## Capabilities and Constraints

- Frontend: vanilla JavaScript ES modules bundled to one file, an SVG canvas, a Django template, one CSS file. No UI
  framework.
- Tools have typed ports (file, directory, dataset, scalars); only file and directory outputs link; data sources
  feed file, directory or dataset inputs by datatype.
- The catalogue can hold 100+ tools; the editor must stay usable at that size.
- Step logs are not served by /ogc yet (planned: live tail per step while its pod exists).

## Brand Commitments

Lives in the CIROH portal; it may have its own identity but must sit comfortably next to CIROH branding. No binding
palette or logo for the studio itself.

## Evidence on Hand

Real tools and data in the registry (`hydrowf/` namespace: hydrofabric subset, NGIAB run, conversion to
cloud-native files). No user research, testimonials or usage metrics exist; none may be invented.

## Product Principles

1. The hydrologist's words, not the platform's: steps, inputs, data, runs; no Argo, pods or bucket keys in the way.
2. One place for each job: building, watching runs and managing data never fight for the same panel.
3. What can't work says so before publishing or running, at the place it's wrong.
4. Scale by narrowing: search and "what fits here" beat long lists.

## Accessibility & Inclusion

WCAG 2.1 AA. Desktop and laptop are the target; tablets usable but secondary. Everything on the canvas also works
from the keyboard (select a step, link through the form). Light and dark themes.
