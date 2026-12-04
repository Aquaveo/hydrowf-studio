import { test } from "node:test";
import assert from "node:assert/strict";
import { atQuota, catalogLinks, deletedText, fileLinks, idParts, sharedOrPublic, size, usageText } from "../src/data.js";

test("sizes read as people read them", () => {
  for (const [bytes, text] of [[0, "0 B"], [999, "999 B"], [1500, "1.5 KB"], [340e6, "340 MB"], [1.25e9, "1.3 GB"],
                               [50e9, "50 GB"], [undefined, "0 B"]]) assert.equal(size(bytes), text, String(bytes));
});

test("usage: the total against the quota, then the parts that hold anything", () => {
  const usage = { runs: 1.2e9, data: 3e8, uploads: 0, other: 0, total: 1.5e9, quota: 50e9 };
  assert.equal(usageText(usage), "1.5 GB of 50 GB used (runs 1.2 GB, data 300 MB)");
  assert.equal(usageText({ ...usage, quota: null }), "1.5 GB used (runs 1.2 GB, data 300 MB)");
  assert.equal(usageText({ runs: 0, data: 0, uploads: 0, other: 0, total: 0, quota: 50e9 }), "0 B of 50 GB used");
  assert.equal(atQuota(usage), false);
  assert.equal(atQuota({ ...usage, total: 50e9 }), true);
  assert.equal(atQuota({ ...usage, quota: null }), false);
});

test("catalog links: the Item /ogc gives public data, and the STAC Browser when one is set", () => {
  const item = "http://localhost:8010/ogc/stac/collections/hydrowf:ngen-cng/items/alice:my-run@1.0.0";
  const entry = { links: [{ rel: "self", href: "http://x/ogc/data/alice/my-run/1.0.0" }, { rel: "item", href: item }] };
  assert.deepEqual(catalogLinks(entry, "http://localhost:8081/"),
                   [{ label: "STAC Item", href: item }, { label: "Browse the catalog", href: "http://localhost:8081/" }]);
  assert.deepEqual(catalogLinks(entry), [{ label: "STAC Item", href: item }]);
  assert.deepEqual(catalogLinks({ links: [{ rel: "self", href: "http://x" }] }, "http://localhost:8081/"), []);   // not public
  assert.deepEqual(catalogLinks({ links: [{ rel: "item", href: "javascript:alert(1)" }] }), []);
  assert.deepEqual(catalogLinks(entry, "javascript:alert(1)"), [{ label: "STAC Item", href: item }]);
});

test("file links go through the studio (as the user), never /ogc's own hrefs", () => {
  const hrefFor = (path) => `/api/data/a/b/1.0.0/file/?path=${encodeURIComponent(path)}`;
  const detail = { hosted: true, truncated: true,
                   files: [{ path: "gridded/a.tif", size: 3, href: "http://x/ogc/data/a/b/1.0.0/files/gridded/a.tif" },
                           { path: "b.tif", size: 4, href: "javascript:x" }, { size: 1 }] };
  assert.deepEqual(fileLinks(detail, hrefFor), {
    files: [{ path: "gridded/a.tif", size: 3, href: "/api/data/a/b/1.0.0/file/?path=gridded%2Fa.tif" },
            { path: "b.tif", size: 4, href: "/api/data/a/b/1.0.0/file/?path=b.tif" }],
    truncated: true, unreadable: false });
  assert.deepEqual(fileLinks({ hosted: true, files: null }, hrefFor), { files: [], truncated: false, unreadable: true });
  assert.deepEqual(fileLinks({ hosted: false }, hrefFor), { files: [], truncated: false, unreadable: false });
});

test("the shared tab shows what others share with a group or publish", () => {
  const entries = [{ id: "a/x", visibility: "owner" }, { id: "b/y", visibility: "group" }, { id: "c/z", visibility: "public" }];
  assert.deepEqual(sharedOrPublic(entries).map((l) => l.id), ["b/y", "c/z"]);
});

test("a delete says when the files stay because other data still uses them", () => {
  assert.equal(deletedText("alice/run", "1.0.0", { deleted: 143, kept_for: [] }), "deleted alice/run@1.0.0 (143 files)");
  assert.equal(deletedText("alice/run", "1.0.0", { deleted: 0, kept_for: ["alice/run@2.0.0"] }),
               "withdrew alice/run@1.0.0; its files stay, since alice/run@2.0.0 still use them");
});

test("an entry id splits into its two path parts", () => {
  assert.deepEqual(idParts("alice/my-run"), ["alice", "my-run"]);
  for (const bad of ["my-run", "a/b/c", "/b", "a/", "../b", "a/.."]) assert.equal(idParts(bad), null, bad);
});
