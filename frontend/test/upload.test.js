import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_OBJECTS, PART_SIZE, StorageRefused, StorageUnreachable, nextStep, objectNameProblem, objectUrl, partRanges,
  selection, selectionKey, uploadFailure, uploadPlan, uploadPublishBody, uploadTypes, writeAll } from "../src/upload.js";

/** An S3 bucket in memory behind the AwsClient interface (fetch(url, init) -> Response), recording each request. */
function fakeS3({ failPart = null, completeError = false, unreachable = false } = {}) {
  const objects = new Map();
  const multipart = new Map();
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    const key = decodeURIComponent(u.pathname);
    calls.push(`${init.method} ${u.pathname}${u.search}`);
    if (unreachable) throw new TypeError("Failed to fetch");
    const id = u.searchParams.get("uploadId");
    if (init.method === "POST" && u.searchParams.has("uploads")) {
      multipart.set("up-1", []);
      return new Response("<InitiateMultipartUploadResult><UploadId>up-1</UploadId></InitiateMultipartUploadResult>");
    }
    if (init.method === "PUT" && id) {
      const number = Number(u.searchParams.get("partNumber"));
      if (number === failPart) return new Response("<Error><Code>InternalError</Code></Error>", { status: 500 });
      multipart.get(id)[number - 1] = await init.body.text();
      return new Response("", { headers: { ETag: `"etag-${number}"` } });
    }
    if (init.method === "POST" && id && completeError) {
      return new Response("<Error><Code>InternalError</Code><Message>try again</Message></Error>");      // 200 all the same
    }
    if (init.method === "POST" && id) {
      const parts = [...init.body.matchAll(/<PartNumber>(\d+)<\/PartNumber><ETag>([^<]*)<\/ETag>/g)];
      objects.set(key, multipart.get(id).join(""));
      multipart.delete(id);
      return new Response(`<CompleteMultipartUploadResult><Parts>${parts.length}</Parts></CompleteMultipartUploadResult>`);
    }
    if (init.method === "DELETE" && id) { multipart.delete(id); return new Response("", { status: 204 }); }
    if (init.method === "PUT") { objects.set(key, await init.body.text()); return new Response(""); }
    return new Response("", { status: 400 });
  };
  return { client: { fetch }, objects, multipart, calls };
}

test("object names are what /ogc publishes: plain keys, no empty, . or .. part", () => {
  for (const ok of ["region.gpkg", "flows.zarr/.zattrs", "a/b/c-1_2.nc"]) assert.equal(objectNameProblem(ok), null, ok);
  for (const bad of ["", "a b.tif", "a//b", "./a", "a/../b", "a/", "{{x}}", "é.tif"]) assert.ok(objectNameProblem(bad), bad);
});

test("a plan writes each file once, in parts above the part size, or says why not", () => {
  assert.deepEqual(uploadPlan([{ name: "a.gpkg", size: 10 }, { name: "big.nc", size: PART_SIZE + 1 }]).items,
                   [{ name: "a.gpkg", size: 10, multipart: false }, { name: "big.nc", size: PART_SIZE + 1, multipart: true }]);
  assert.match(uploadPlan([]).problem, /choose a file/);
  assert.match(uploadPlan([{ name: "a b", size: 1 }]).problem, /letters, digits/);
  assert.match(uploadPlan([{ name: "a", size: 1 }, { name: "a", size: 2 }]).problem, /chosen twice/);
  assert.match(uploadPlan(Array.from({ length: MAX_OBJECTS + 1 }, (_, i) => ({ name: `f${i}`, size: 1 }))).problem, /at most/);
});

test("parts cover the file exactly, numbered from 1", () => {
  assert.deepEqual(partRanges(10, 4), [{ number: 1, start: 0, end: 4 }, { number: 2, start: 4, end: 8 }, { number: 3, start: 8, end: 10 }]);
  assert.deepEqual(partRanges(8, 4).map((p) => p.end), [4, 8]);
  assert.deepEqual(partRanges(0, 4), []);
});

test("an object's address is path-style, each key part escaped", () => {
  assert.equal(objectUrl("http://s3.test:9000/", "my-bucket", "uploads/u1/x/a.tif"), "http://s3.test:9000/my-bucket/uploads/u1/x/a.tif");
  assert.equal(objectUrl("http://s3.test", "b", "p/a+b#c.tif"), "http://s3.test/b/p/a%2Bb%23c.tif");
});

test("small files are one PUT each; a large one is a multipart upload completed with its parts' ETags", async () => {
  const s3 = fakeS3();
  const big = "x".repeat(PART_SIZE + 5);
  const blobs = { "a.gpkg": new Blob(["gpkg"]), "store/big.bin": new Blob([big]) };
  const { items } = uploadPlan([{ name: "a.gpkg", size: 4 }, { name: "store/big.bin", size: big.length }]);
  const progress = [];
  await writeAll({ client: s3.client, endpoint: "http://s3.test", bucket: "b", prefix: "uploads/u1/x/", items,
                   blobOf: (name) => blobs[name], onProgress: (sent, total) => progress.push([sent, total]) });
  assert.equal(s3.objects.get("/b/uploads/u1/x/a.gpkg"), "gpkg");
  assert.equal(s3.objects.get("/b/uploads/u1/x/store/big.bin"), big);
  assert.deepEqual(s3.calls, ["PUT /b/uploads/u1/x/a.gpkg", "POST /b/uploads/u1/x/store/big.bin?uploads",
                              "PUT /b/uploads/u1/x/store/big.bin?partNumber=1&uploadId=up-1",
                              "PUT /b/uploads/u1/x/store/big.bin?partNumber=2&uploadId=up-1",
                              "POST /b/uploads/u1/x/store/big.bin?uploadId=up-1"]);
  assert.deepEqual(progress.at(-1), [4 + big.length, 4 + big.length]);
});

test("a failed part aborts its multipart upload and says what failed", async () => {
  const s3 = fakeS3({ failPart: 2 });
  const big = "y".repeat(PART_SIZE + 1);
  const { items } = uploadPlan([{ name: "big.bin", size: big.length }]);
  await assert.rejects(writeAll({ client: s3.client, endpoint: "http://s3.test", bucket: "b", prefix: "p/", items,
                                  blobOf: () => new Blob([big]) }), /writing big.bin, part 2: S3 answered 500 \(InternalError\)/);
  assert.equal(s3.calls.at(-1), "DELETE /b/p/big.bin?uploadId=up-1");
  assert.equal(s3.multipart.size, 0);
});

test("a multipart upload S3 answers 200 with an <Error> is no upload: it is aborted and said", async () => {
  const s3 = fakeS3({ completeError: true });
  const big = "z".repeat(PART_SIZE + 1);
  const { items } = uploadPlan([{ name: "big.bin", size: big.length }]);
  await assert.rejects(writeAll({ client: s3.client, endpoint: "http://s3.test", bucket: "b", prefix: "p/", items,
                                  blobOf: () => new Blob([big]) }), /finishing big.bin: S3 answered InternalError/);
  assert.equal(s3.calls.at(-1), "DELETE /b/p/big.bin?uploadId=up-1");
  assert.equal(s3.objects.size, 0);
});

test("no answer from S3 is StorageUnreachable, not a bug in the page", async () => {
  const s3 = fakeS3({ unreachable: true });
  const { items } = uploadPlan([{ name: "a.gpkg", size: 1 }]);
  await assert.rejects(writeAll({ client: s3.client, endpoint: "http://s3.test", bucket: "b", prefix: "p/", items,
                                  blobOf: () => new Blob(["x"]) }),
                       (err) => err instanceof StorageUnreachable && /writing a.gpkg: storage can't be reached/.test(err.message));
});

test("a selection is the same while its files, sizes and dates are", () => {
  const files = [{ name: "a", size: 1, file: { lastModified: 5 } }];
  assert.equal(selectionKey(files, false), selectionKey([{ name: "a", size: 1, file: { lastModified: 5 } }], false));
  assert.notEqual(selectionKey(files, false), selectionKey(files, true));
  assert.notEqual(selectionKey(files, false), selectionKey([{ name: "a", size: 1, file: { lastModified: 6 } }], false));
});

test("the publish body names the datatype, and the file when the upload is one file", () => {
  const body = { id: "alice/region", version: "1.0.0", title: "Region", visibility: "owner" };
  const type = { id: "hydrowf/hydrofabric-gpkg", version: "1.0.0", storage: {} };
  const typed = { ...body, type: { id: "hydrowf/hydrofabric-gpkg", version: "1.0.0" } };
  assert.deepEqual(uploadPublishBody(body, type, [{ name: "region.gpkg" }], false), { ...typed, file: "region.gpkg" });
  assert.deepEqual(uploadPublishBody(body, type, [{ name: "a" }, { name: "b" }], false), typed);
  assert.deepEqual(uploadPublishBody(body, type, [{ name: ".zattrs" }], true), typed);           // a folder stays whole
});

test("an upload's datatype is a stac one, its newest version, by id", () => {
  const entries = [{ kind: "datatype", id: "hydrowf/ngen-cng", version: "1.0.0", storage: { driver: "stac" } },
                 { kind: "datatype", id: "hydrowf/ngen-cng", version: "2.0.0", storage: { driver: "stac" } },
                 { kind: "datatype", id: "hydrowf/forcing", version: "1.0.0", storage: { driver: "external" } },
                 { kind: "datatype", id: "hydrowf/fabric", version: "1.0.0", storage: { driver: "iceberg" } },
                 { kind: "data", id: "alice/x", version: "1.0.0", storage: { driver: "stac" } },
                 { kind: "datatype", id: "hydrowf/a-gpkg", version: "1.10.0", storage: { driver: "stac" } },
                 { kind: "datatype", id: "hydrowf/a-gpkg", version: "1.9.0", storage: { driver: "stac" } }];
  assert.deepEqual(uploadTypes(entries).map((t) => `${t.id}@${t.version}`), ["hydrowf/a-gpkg@1.10.0", "hydrowf/ngen-cng@2.0.0"]);
});

test("a selection names a folder's files by their path below it, and a file by its name, keeping the File", () => {
  const zattrs = { webkitRelativePath: "flows.zarr/.zattrs", name: ".zattrs", size: 3, lastModified: 1 };
  const chunk = { webkitRelativePath: "flows.zarr/q/0.0", name: "0.0", size: 9, lastModified: 1 };
  const folder = selection([zattrs, chunk], true);
  assert.deepEqual(folder.files.map((f) => [f.name, f.size]), [[".zattrs", 3], ["q/0.0", 9]]);
  assert.equal(folder.files[1].file, chunk);
  assert.deepEqual(selection([chunk], false).files.map((f) => f.name), ["0.0"]);
});

test("after a refused publish the same selection only publishes; new files write a new upload", () => {
  const a = { name: "a.gpkg", webkitRelativePath: "data/a.gpkg", size: 4, lastModified: 9 };   // as a browser gives it
  const first = selection([a], false);
  const step = nextStep(first, null);
  assert.equal(step.write, true);
  const written = { key: step.key, uploadId: "up1", items: first.files, folder: false };
  assert.deepEqual(nextStep(first, written), { write: false, key: step.key });            // the same selection, again
  assert.equal(nextStep(selection([a], false), written).write, false);                  // the same Files chosen anew
  assert.equal(nextStep(selection([{ ...a, lastModified: 10 }], false), written).write, true);
  assert.equal(nextStep(selection([a], true), written).write, true);                    // as a folder: another upload
});

test("what a failure means for the upload written: a publish 404 drops it, a lost answer keeps it", () => {
  assert.equal(uploadFailure("start", 503, "unknown").keep, false);
  assert.deepEqual(uploadFailure("publish", 404, null).keep, false);
  assert.match(uploadFailure("publish", 404, null).hint, /may have been published/);
  assert.equal(uploadFailure("publish", 502, "unknown").keep, true);
  assert.equal(uploadFailure("publish", 422, null).keep, true);                         // a field to fix: same files
  assert.equal(uploadFailure("publish", 409, null).keep, true);
});

test("S3's refusals and a missing storage address are StorageRefused, which the page shows as they are", async () => {
  const { items } = uploadPlan([{ name: "a.gpkg", size: 1 }]);
  await assert.rejects(writeAll({ client: fakeS3().client, endpoint: null, bucket: "b", prefix: "p/", items, blobOf: () => new Blob(["x"]) }),
                       (err) => err instanceof StorageRefused && /no storage address/.test(err.message));
  const s3 = fakeS3({ failPart: 1 });
  const big = { items: uploadPlan([{ name: "big", size: PART_SIZE + 1 }]).items };
  await assert.rejects(writeAll({ client: s3.client, endpoint: "http://s3.test", bucket: "b", prefix: "p/", ...big,
                                  blobOf: () => new Blob(["q".repeat(PART_SIZE + 1)]) }), StorageRefused);
});
