import { test } from "node:test";
import assert from "node:assert/strict";
import { composeId, cutMiddle, splitId } from "../src/ids.js";

const MINE = ["alice", "studio-a"];

test("a stored id splits into its namespace and name, the user's namespaces as the choices", () => {
  assert.deepEqual(splitId("studio-a/sixmile", MINE), { ns: "studio-a", name: "sixmile", choices: MINE });
  assert.deepEqual(splitId("", MINE), { ns: "alice", name: "", choices: MINE });          // a new id: their own first
  assert.deepEqual(splitId(undefined, []), { ns: "", name: "", choices: [] });
  assert.deepEqual(splitId("loose-name", MINE), { ns: "alice", name: "loose-name", choices: MINE });
});

test("someone else's namespace is kept as a choice, not swapped for the user's", () => {
  assert.deepEqual(splitId("hydrowf/ngiab-run", MINE), { ns: "hydrowf", name: "ngiab-run", choices: ["hydrowf", ...MINE] });
});

test("the stored id joins namespace and name; a typed namespace wins; no namespace keeps what was typed", () => {
  assert.equal(composeId("alice", " sixmile "), "alice/sixmile");
  assert.equal(composeId("alice", "studio-a/sixmile"), "studio-a/sixmile");
  assert.equal(composeId("", "studio-a/sixmile"), "studio-a/sixmile");
  assert.equal(composeId("", "sixmile"), "sixmile");                                     // the registry refuses it
  assert.equal(composeId("alice", "  "), "");
});

test("an id is cut in its middle: the namespace's start and the @version always show", () => {
  const id = "hydrowf/gage-01031510-mixed-chain@0.4.0";
  assert.equal(cutMiddle(id, 0), id);
  assert.equal(cutMiddle(id, 10), "hydrowf/gage…mixed-chain@0.4.0");
  assert.ok(cutMiddle(id, 10).endsWith("@0.4.0") && cutMiddle(id, 10).startsWith("hydrowf/"));
  assert.equal(cutMiddle(id, 999), "…@0.4.0");               // all of the id cut, the version still there
  assert.equal(cutMiddle("no-version-here", 4), "no-ver…-here");
});
