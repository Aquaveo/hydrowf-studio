import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_TAGS, composeId, cutMiddle, nameFrom, readTags, splitId, titled } from "../src/ids.js";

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

test("a title gives an id with no name one, in the namespace given; an id with a name keeps it", () => {
  assert.deepEqual(titled({ id: "", title: "" }, "Débit à Montréal", "studio-a"), { id: "studio-a/debit-a-montreal", title: "Débit à Montréal" });
  assert.deepEqual(titled({ id: "team/mine", title: "Old" }, "New name", "studio-a"), { id: "team/mine", title: "New name" });
  assert.deepEqual(titled({ id: "", title: "x" }, "", "studio-a"), { id: "", title: "" });            // nothing to name it from
  assert.equal(titled({ id: "" }, "Run it", undefined).id, "run-it");                                 // no namespace known
});

test("a name is suggested from a title or an image as an entry id's name can be", () => {
  assert.equal(nameFrom("Compare NGIAB and OWP runs"), "compare-ngiab-and-owp-runs");
  assert.equal(nameFrom("  --Sixmile (2024)!  "), "sixmile-2024");
  assert.equal(nameFrom("ngen_run.owp"), "ngen-run-owp");             // a name may hold dots, but not ".-" or "-."
  assert.equal(nameFrom(`${"a".repeat(62)} b`), "a".repeat(62));       // cut at 63, never ending with a dash
  assert.equal(nameFrom("Débit à Montréal"), "debit-a-montreal");      // accents dropped, the letters kept
  assert.equal(nameFrom("¡!"), "");
  assert.equal(nameFrom(undefined), "");
});

test("an id is cut in its middle: the namespace's start and the @version always show", () => {
  const id = "hydrowf/gage-01031510-mixed-chain@0.4.0";
  assert.equal(cutMiddle(id, 0), id);
  assert.equal(cutMiddle(id, 10), "hydrowf/gage…mixed-chain@0.4.0");
  assert.ok(cutMiddle(id, 10).endsWith("@0.4.0") && cutMiddle(id, 10).startsWith("hydrowf/"));
  assert.equal(cutMiddle(id, 999), "…@0.4.0");               // all of the id cut, the version still there
  assert.equal(cutMiddle("no-version-here", 4), "no-ver…-here");
});

test("tags are read as hydrowf-core takes them: lower case, each once, in order; what it refuses is said", () => {
  assert.deepEqual(readTags(" NextGen, my-basin  nextgen,,calibration "), { tags: ["nextgen", "my-basin", "calibration"], problem: null });
  assert.deepEqual(readTags(""), { tags: [], problem: null });
  assert.match(readTags("ok, -bad").problem, /the tag -bad isn't one/);
  assert.match(readTags("a--b").problem, /a--b/);
  assert.match(readTags("x".repeat(41)).problem, /at most 40/);
  assert.equal(readTags("x".repeat(40)).problem, null);
  const many = Array.from({ length: MAX_TAGS + 1 }, (_, i) => `t${i}`).join(" ");
  assert.equal(readTags(many).problem, `at most ${MAX_TAGS} tags`);
});
