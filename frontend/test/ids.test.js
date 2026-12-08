import { test } from "node:test";
import assert from "node:assert/strict";
import { composeId, splitId } from "../src/ids.js";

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
