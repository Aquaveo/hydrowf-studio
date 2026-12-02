import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_KEEP, keepChoices, publishBody, publishProblem, runBody } from "../src/outputs.js";

const TOOLS = {
  "hydrowf/ngiab-run@2.1.0": { id: "hydrowf/ngiab-run", version: "2.1.0",
                               outputs: [{ name: "ngen_run", type: "directory" }, { name: "summary", type: "string" }] },
  "hydrowf/ngiab-to-cng@0.3.0": { id: "hydrowf/ngiab-to-cng", version: "0.3.0",
                                  outputs: [{ name: "cng", type: "directory" }, { name: "report", type: "file" }] },
};
const DRAFT = { steps: [{ name: "run", tool: { id: "hydrowf/ngiab-run", version: "2.1.0" } },
                        { name: "to-cng", tool: { id: "hydrowf/ngiab-to-cng", version: "0.3.0" } },
                        { name: "gone", tool: { id: "hydrowf/removed", version: "1.0.0" } }] };
const OK = { id: "alice/my-run", version: "1.0.0", title: "My run", description: "", visibility: "owner", start: "", end: "" };

test("a run may keep every file and directory output of its steps, in step order", () => {
  assert.deepEqual(keepChoices(DRAFT, TOOLS).map((c) => c.ref), ["run/ngen_run", "to-cng/cng", "to-cng/report"]);
  assert.deepEqual(keepChoices(DRAFT, TOOLS)[0], { ref: "run/ngen_run", step: "run", output: "ngen_run", type: "directory" });
  assert.equal(MAX_KEEP, 64);
});

test("the execute body names what to keep only when anything is", () => {
  assert.deepEqual(runBody({ a: 1 }), { inputs: { a: 1 } });
  assert.deepEqual(runBody({ a: 1 }, ["to-cng/cng"]), { inputs: { a: 1 }, keep: ["to-cng/cng"] });
});

test("a publish form is checked as hydrowf-core and /ogc will", () => {
  assert.equal(publishProblem(OK), null);
  assert.equal(publishProblem({ ...OK, visibility: "public", start: "2020-06-01", end: "2020-06-30" }), null);
  assert.equal(publishProblem({ ...OK, visibility: "public" }), null);         // /ogc reads the period from the manifest
  const bad = [
    [{ id: "my-run" }, /the data needs an id <namespace>\/<name>/],
    [{ id: "users/x" }, /reserved/],
    [{ version: "1.0" }, /three numbers/],
    [{ title: "  " }, /needs a title/],
    [{ title: "t".repeat(201) }, /at most 200/],
    [{ visibility: "group" }, /owner or public/],
    [{ start: "2020-06-01" }, /both a start and an end/],
    [{ start: "2020-06-01", end: "2020-02-30" }, /YYYY-MM-DD/],
    [{ start: "06/01/2020", end: "2020-06-30" }, /YYYY-MM-DD/],
    [{ start: "2020-07-01", end: "2020-06-30" }, /starts after it ends/],
  ];
  for (const [change, problem] of bad) assert.match(publishProblem({ ...OK, ...change }), problem, JSON.stringify(change));
});

test("the publish body: trimmed fields, a description only when given, a period as whole UTC days", () => {
  assert.deepEqual(publishBody({ ...OK, id: " alice/my-run ", title: " My run " }),
                   { id: "alice/my-run", version: "1.0.0", title: "My run", visibility: "owner" });
  assert.deepEqual(publishBody({ ...OK, description: "June", visibility: "public", start: "2020-06-01", end: "2020-06-30" }),
                   { id: "alice/my-run", version: "1.0.0", title: "My run", visibility: "public", description: "June",
                     extent: { start_datetime: "2020-06-01T00:00:00Z", end_datetime: "2020-06-30T00:00:00Z" } });
});
